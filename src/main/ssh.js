// Gestor de conexiones SSH: una conexión persistente por servidor, reutilizada
// por las estadísticas, las terminales y los túneles a Postgres/Redis.
const { _t, tn } = require('../i18n/i18n');
const { Client, utils } = require('ssh2');
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const { EventEmitter } = require('events');
const store = require('./store');

const events = new EventEmitter(); // 'status' (id, estado, mensaje)
const conns = new Map(); // id -> { client, ready: Promise }
const tunnels = new Map(); // `${id}:${host}:${port}` -> { server, port }

function expandHome(p) {
  return p && p.startsWith('~') ? path.join(os.homedir(), p.slice(1)) : p;
}

// App Store: sandbox sin acceso a ~/.ssh ni al agente SSH.
const SANDBOXED = !!(process.mas || process.env.APP_SANDBOX_CONTAINER_ID);

function readKeyFile(p) {
  try {
    return fs.readFileSync(p);
  } catch (err) {
    if (err.code === 'ENOENT') throw new Error(_t('No se encontró la clave {0}. Vuelve a elegirla en Configurar.', p));
    if (err.code === 'EPERM' || err.code === 'EACCES') throw new Error(_t('RaxoShell no tiene permiso para leer la clave. Vuelve a elegirla en Configurar para importarla.'));
    throw err;
  }
}

function buildConfig(id, s) {
  const ssh = s.ssh;
  const cfg = {
    host: ssh.host,
    port: Number(ssh.port) || 22,
    username: ssh.username,
    readyTimeout: 15000,
    keepaliveInterval: 15000,
    keepaliveCountMax: 3,
    hostHash: 'sha256',
    hostVerifier: (fingerprint) => {
      const known = store.getHostKey(id);
      if (!known) {
        store.setHostKey(id, fingerprint); // confiar en el primer uso
        return true;
      }
      if (known !== fingerprint) {
        events.emit('status', id, 'error',
          _t('La huella del servidor cambió. Si reinstalaste el servidor, usa "Olvidar huella SSH" en Configurar.'));
        return false;
      }
      return true;
    },
  };

  const auth = ssh.auth || 'auto';
  if (auth === 'password') {
    cfg.password = ssh.password;
  } else if (auth === 'key') {
    // Clave del llavero; en configuraciones antiguas, importada en el servidor o leída del archivo.
    if (ssh.keyId) {
      const k = store.getKey(ssh.keyId, s.profileId);
      cfg.privateKey = k.privateKey;
      if (k.passphrase) cfg.passphrase = k.passphrase;
    } else {
      cfg.privateKey = ssh.privateKey || readKeyFile(expandHome(ssh.keyPath));
      if (ssh.passphrase) cfg.passphrase = ssh.passphrase;
    }
  } else {
    // auto: agente SSH + claves por defecto sin passphrase
    if (process.env.SSH_AUTH_SOCK && !SANDBOXED) cfg.agent = process.env.SSH_AUTH_SOCK;
    // Windows: el agente de OpenSSH de Windows (servicio «ssh-agent») escucha en esta tubería
    else if (process.platform === 'win32' && fs.existsSync('\\\\.\\pipe\\openssh-ssh-agent')) cfg.agent = '\\\\.\\pipe\\openssh-ssh-agent';
    for (const name of ['id_ed25519', 'id_ecdsa', 'id_rsa']) {
      const p = path.join(os.homedir(), '.ssh', name);
      if (!fs.existsSync(p)) continue;
      const buf = fs.readFileSync(p);
      const parsed = utils.parseKey(buf, ssh.passphrase || undefined);
      if (parsed instanceof Error) continue; // cifrada sin passphrase: la dejamos al agente
      cfg.privateKey = buf;
      if (ssh.passphrase) cfg.passphrase = ssh.passphrase;
      break;
    }
    if (ssh.password) cfg.password = ssh.password;
  }
  return cfg;
}

// Servidor de salto (bastion, como ProxyJump): la conexión SSH va dentro de un canal abierto en otro servidor.
// Devuelve el canal para usarlo como socket, o null si el servidor se conecta directo.
async function jumpSock(s, chain = []) {
  const jid = s.ssh?.jumpId;
  if (!jid) return null;
  if (jid === s.id || chain.includes(jid) || chain.length > 4) throw new Error(_t('La cadena de servidores de salto forma un bucle'));
  let j;
  try { j = store.getServer(jid); } catch { throw new Error(_t('El servidor de salto ya no existe. Elige otro en Configurar.')); }
  const client = await connect(jid, [...chain, s.id]);
  return new Promise((resolve, reject) => {
    client.forwardOut('127.0.0.1', 0, s.ssh.host, Number(s.ssh.port) || 22, (err, stream) => {
      if (err) reject(new Error(_t('{0} no pudo llegar a {1}:{2} ({3})', j.name, s.ssh.host, s.ssh.port || 22, String(err.message).replace(/^\(SSH\)\s*/, ''))));
      else resolve(stream);
    });
  });
}

// Comprobación antes de conectar (p. ej. perfil bloqueado con PIN); la pone main.js.
let guard = null;
function setGuard(fn) { guard = fn; }

function connect(id, chain = []) {
  const existing = conns.get(id);
  if (existing) return existing.ready;

  const s = store.getServer(id);
  if (guard) { try { guard(s); } catch (e) { return Promise.reject(e); } }
  const client = new Client();
  const entry = { client };
  entry.ready = new Promise((resolve, reject) => {
    let settled = false;
    let wasReady = false;
    client.on('ready', () => {
      // Desactiva Nagle: sin esto cada tecla espera el ACK anterior (+100–200 ms en enlaces lentos).
      client.setNoDelay(true);
      settled = true;
      wasReady = true;
      events.emit('status', id, 'online');
      resolve(client);
    });
    client.on('error', (err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
      events.emit('status', id, 'error', friendlyError(err));
    });
    client.on('close', () => {
      conns.delete(id);
      pools.delete(id);
      closeTunnels(id);
      if (wasReady) events.emit('status', id, 'offline');
      if (!settled) {
        settled = true;
        reject(new Error(_t('Conexión cerrada')));
      }
    });
  });
  entry.ready.catch(() => conns.delete(id));
  conns.set(id, entry);

  events.emit('status', id, 'connecting');
  (async () => {
    const cfg = buildConfig(id, s);
    const sock = await jumpSock(s, chain);
    if (sock) cfg.sock = sock;
    client.connect(cfg);
  })().catch((err) => {
    // sin llegar a conectar: el error sale por el mismo camino que uno de red
    client.emit('error', err);
    client.emit('close');
  });
  return entry.ready;
}

function friendlyError(err) {
  const m = err && err.message ? err.message : String(err);
  if (/Host denied/i.test(m)) return _t('La huella del servidor cambió. Si reinstalaste el servidor, usa "Olvidar huella SSH" en Configurar.');
  if (/authentication methods failed/i.test(m)) return _t('Autenticación fallida: revisa usuario, clave o contraseña.');
  if (/EHOSTUNREACH|ENETUNREACH/.test(m)) {
    return _t('No se puede llegar al host. Si responde desde la Terminal, macOS está bloqueando la app: ') +
      _t('Ajustes del Sistema → Privacidad y seguridad → Red local → activa RaxoShell (o Electron si usas npm start).');
  }
  if (/ECONNREFUSED/.test(m)) return _t('Conexión rechazada (¿SSH escucha en ese puerto?).');
  if (/ETIMEDOUT|Timed out/i.test(m)) return _t('Tiempo de espera agotado.');
  if (/ENOTFOUND|EAI_AGAIN/.test(m)) return _t('No se encontró el host.');
  return m;
}

function disconnect(id) {
  const entry = conns.get(id);
  if (entry) entry.client.end();
  conns.delete(id);
  closeTunnels(id);
}

async function exec(id, command, timeoutMs = 15000, stdin = null) {
  const client = await connect(id);
  return new Promise((resolve, reject) => {
    client.exec(command, (err, stream) => {
      if (err) return reject(err);
      if (stdin !== null) stream.end(stdin);
      let out = '';
      let errOut = '';
      // Decodificar como flujo: un carácter UTF-8 partido entre dos paquetes no se corrompe.
      stream.setEncoding('utf8');
      stream.stderr.setEncoding('utf8');
      const timer = setTimeout(() => {
        stream.close();
        reject(new Error(_t('El comando tardó demasiado')));
      }, timeoutMs);
      stream.on('data', (d) => (out += d));
      stream.stderr.on('data', (d) => (errOut += d));
      stream.on('close', (code) => {
        clearTimeout(timer);
        resolve({ code, stdout: out, stderr: errOut });
      });
    });
  });
}

// ---------- Canal rápido ----------
// Abrir un canal SSH por comando cuesta un viaje de ida y vuelta extra (~220 ms en enlaces lentos).
// Mantenemos unas pocas shells `sh` abiertas por servidor y les enviamos los comandos por stdin,
// delimitando la salida con marcadores. Es ~2x más rápido para comandos cortos.
const POOL_SIZE = 3;
const pools = new Map(); // id -> { workers: [], queue: [] }

function newWorker(id, client) {
  return new Promise((resolve, reject) => {
    client.exec('sh', (err, ch) => {
      if (err) return reject(err);
      const w = { ch, busy: null, out: '', errOut: '', dead: false };
      ch.setEncoding('utf8');
      ch.stderr.setEncoding('utf8');
      ch.on('data', (d) => { w.out += d; settle(w); });
      ch.stderr.on('data', (d) => { w.errOut += d; settle(w); });
      ch.on('close', () => {
        w.dead = true;
        if (w.busy) w.busy.reject(new Error(_t('Canal cerrado')));
        w.busy = null;
        const p = pools.get(id);
        if (p) p.workers = p.workers.filter((x) => x !== w);
      });
      resolve(w);
    });
  });
}

function settle(w) {
  const job = w.busy;
  if (!job) return;
  const m = w.out.indexOf(job.outMark);
  const e = w.errOut.indexOf(job.errMark);
  if (m < 0 || e < 0) return;
  const tail = w.out.slice(m + job.outMark.length);
  const nl = tail.indexOf('\n');
  if (nl < 0) return; // falta el código de salida
  clearTimeout(job.timer);
  const code = Number(tail.slice(0, nl));
  const stdout = w.out.slice(0, m).replace(/\n$/, ''); // quitar solo el \n que añadimos antes del marcador
  const stderr = w.errOut.slice(0, e);
  w.out = tail.slice(nl + 1);
  w.errOut = w.errOut.slice(e + job.errMark.length + 1);
  w.busy = null;
  job.resolve({ code, stdout, stderr });
}

// Servidores Windows: no hay `sh` para la shell persistente, cada comando va por su propio canal.
const platforms = new Map(); // id -> 'windows' | 'unix'
function setPlatform(id, k) { platforms.set(id, k); }

async function run(id, command, timeoutMs = 15000) {
  if (platforms.get(id) === 'windows') return exec(id, command, timeoutMs);
  try {
    return await runPooled(id, command, timeoutMs);
  } catch (err) {
    if (err.message !== 'Canal cerrado') throw err;
    return exec(id, command, timeoutMs); // la shell se cerró a mitad: ruta clásica
  }
}

async function runPooled(id, command, timeoutMs) {
  const client = await connect(id);
  if (!pools.has(id)) pools.set(id, { workers: [], queue: [], client });
  const pool = pools.get(id);
  if (pool.client !== client) { // reconectó: empezar de cero
    pool.workers.forEach((w) => w.ch.close());
    pools.set(id, { workers: [], queue: [], client });
    return runPooled(id, command, timeoutMs);
  }
  let w = pool.workers.find((x) => !x.busy && !x.dead);
  if (!w && pool.workers.length < POOL_SIZE) {
    try {
      w = await newWorker(id, client);
      pool.workers.push(w);
    } catch {
      return exec(id, command, timeoutMs); // el servidor no admite más canales: ruta clásica
    }
  }
  if (!w) {
    await new Promise((r) => pool.queue.push(r));
    return runPooled(id, command, timeoutMs);
  }
  const tok = Math.random().toString(36).slice(2, 10);
  return new Promise((resolve, reject) => {
    const done = (fn) => (v) => {
      const next = pool.queue.shift();
      if (next) next();
      fn(v);
    };
    w.busy = {
      outMark: `__PANEL_O_${tok}__`,
      errMark: `__PANEL_E_${tok}__`,
      resolve: done(resolve),
      reject: done(reject),
      timer: setTimeout(() => {
        w.busy = null;
        w.dead = true; // shell en estado desconocido: descartarla ya
        pool.workers = pool.workers.filter((x) => x !== w);
        w.ch.close();
        done(reject)(new Error(_t('El comando tardó demasiado')));
      }, timeoutMs),
    };
    // Subshell ( … ): un `exit`, `cd` o variable del comando no afecta a la shell persistente.
    w.ch.write(`( ${command}\n) </dev/null; printf '\\n__PANEL_O_${tok}__%s\\n' $?; printf '__PANEL_E_${tok}__\\n' >&2\n`);
  });
}

function closePool(id) {
  const p = pools.get(id);
  if (p) p.workers.forEach((w) => w.ch.close());
  pools.delete(id);
}

// Comando de larga duración (p. ej. journalctl -f). Devuelve el canal para leer/cerrar.
async function execStream(id, command, stdin = null) {
  const client = await connect(id);
  return new Promise((resolve, reject) => {
    client.exec(command, (err, stream) => {
      if (err) return reject(err);
      if (stdin !== null) stream.write(stdin);
      resolve(stream);
    });
  });
}

async function shell(id, cols, rows) {
  const client = await connect(id);
  return new Promise((resolve, reject) => {
    client.shell({ term: 'xterm-256color', cols, rows }, (err, stream) => {
      if (err) reject(err);
      else resolve(stream);
    });
  });
}

// Terminal con su propia conexión SSH, como un `ssh` normal: el servidor la trata como una sesión nueva
// y muestra el mensaje de bienvenida (MOTD: «Welcome to Ubuntu…», actualizaciones, último acceso).
// En la conexión compartida ese mensaje solo sale una vez por conexión, no por terminal.
function shellSession(id, cols, rows) {
  const s = store.getServer(id);
  if (guard) { try { guard(s); } catch (e) { return Promise.reject(e); } }
  const client = new Client();
  return new Promise((resolve, reject) => {
    let settled = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      try { client.end(); } catch { /* ya cerrada */ }
      reject(new Error(friendlyError(err)));
    };
    client.on('ready', () => {
      client.setNoDelay(true);
      client.shell({ term: 'xterm-256color', cols, rows }, (err, stream) => {
        if (err) return fail(err);
        settled = true;
        stream.on('close', () => client.end());
        resolve(stream);
      });
    });
    client.on('error', fail);
    client.on('close', () => fail(new Error(_t('Conexión cerrada'))));
    (async () => {
      const cfg = buildConfig(id, s);
      const sock = await jumpSock(s);
      if (sock) cfg.sock = sock;
      client.connect(cfg);
    })().catch(fail);
  });
}

// Abre un puerto local (127.0.0.1) que reenvía por SSH a host:port del servidor.
async function tunnel(id, remoteHost, remotePort) {
  const key = `${id}:${remoteHost}:${remotePort}`;
  if (tunnels.has(key)) return tunnels.get(key).port;
  const client = await connect(id);
  const server = net.createServer((sock) => {
    client.forwardOut('127.0.0.1', 0, remoteHost, Number(remotePort), (err, stream) => {
      if (err) {
        sock.destroy();
        return;
      }
      sock.pipe(stream).pipe(sock);
      sock.on('error', () => stream.close());
      stream.on('error', () => sock.destroy());
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const port = server.address().port;
  tunnels.set(key, { server, port });
  return port;
}

function closeTunnels(id) {
  for (const [key, t] of tunnels) {
    if (key.startsWith(id + ':')) {
      t.server.close();
      tunnels.delete(key);
    }
  }
}

function closeAll() {
  for (const id of [...conns.keys()]) disconnect(id);
}

module.exports = {
  setGuard, setPlatform,
  SANDBOXED, events, connect, disconnect, exec, run, execStream, shell, shellSession, tunnel, closeAll, friendlyError };
