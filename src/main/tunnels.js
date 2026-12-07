// Túneles guardados (redirección de puertos, como `ssh -L`): un puerto de este Mac (127.0.0.1) que lleva a
// host:puerto visto desde el servidor. Cada conexión entrante abre un canal en la conexión SSH del servidor
// (si se cayó, se reconecta sola). Solo escuchan en 127.0.0.1: nadie más en tu red puede usarlos.
const net = require('net');
const { EventEmitter } = require('events');
const { _t } = require('../i18n/i18n');
const ssh = require('./ssh');
const store = require('./store');

const events = new EventEmitter();
const live = new Map(); // tunnelId -> { server, conns:Set, state, error, bytes }
const manualOff = new Set(); // apagados a mano: no se vuelven a encender solos en esta sesión

function state(id) {
  const t = live.get(id);
  return t ? { state: t.state, error: t.error || null, conns: t.conns.size, bytes: t.bytes } : { state: 'off', error: null, conns: 0, bytes: 0 };
}
const changed = () => events.emit('change');

async function start(t) {
  if (live.get(t.id)?.state === 'on') return;
  stop(t.id, false);
  const entry = { server: null, conns: new Set(), state: 'starting', error: null, bytes: 0 };
  live.set(t.id, entry);
  manualOff.delete(t.id);
  changed();
  const server = net.createServer((sock) => {
    entry.conns.add(sock);
    sock.on('close', () => { entry.conns.delete(sock); changed(); });
    sock.on('error', () => sock.destroy());
    changed();
    ssh.connect(t.serverId).then((client) => {
      client.forwardOut('127.0.0.1', 0, t.remoteHost, Number(t.remotePort), (err, stream) => {
        if (err) {
          entry.error = _t('El servidor no pudo conectar con {0}:{1} ({2})', t.remoteHost, t.remotePort, err.message);
          changed();
          return sock.destroy();
        }
        entry.error = null;
        stream.on('data', (d) => { entry.bytes += d.length; });
        sock.on('data', (d) => { entry.bytes += d.length; });
        sock.pipe(stream).pipe(sock);
        stream.on('error', () => sock.destroy());
        sock.on('close', () => stream.close());
      });
    }).catch((err) => {
      entry.error = ssh.friendlyError(err);
      changed();
      sock.destroy();
    });
  });
  entry.server = server;
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(Number(t.localPort), '127.0.0.1', resolve);
    });
    server.on('error', (e) => { entry.error = e.message; changed(); });
    entry.state = 'on';
  } catch (e) {
    entry.state = 'error';
    entry.error = e.code === 'EADDRINUSE' ? _t('El puerto {0} ya está en uso en este Mac', t.localPort)
      : e.code === 'EACCES' ? _t('macOS no deja usar el puerto {0}: elige uno a partir de 1024', t.localPort) : e.message;
    try { server.close(); } catch { /* no llegó a abrirse */ }
  }
  changed();
}

function stop(id, manual = true) {
  const t = live.get(id);
  if (manual) manualOff.add(id);
  if (!t) return;
  for (const s of t.conns) s.destroy();
  try { t.server?.close(); } catch { /* ya cerrado */ }
  live.delete(id);
  changed();
}

// Al cambiar de perfil, bloquearlo o borrar el servidor
function stopServer(serverId) {
  for (const t of store.listTunnels()) if (t.serverId === serverId) stop(t.id, false);
}

// Cuando el servidor se conecta: encender los marcados «al conectar» (salvo los apagados a mano)
function autostart(serverId) {
  for (const t of store.listTunnels()) {
    const cur = live.get(t.id);
    if (t.serverId === serverId && t.autoStart && !manualOff.has(t.id) && (!cur || cur.state === 'error')) start(t).catch(() => {});
  }
}

// Primer puerto libre en este Mac a partir de «from» (sin contar los de túneles ya guardados)
async function freePort(from, taken = []) {
  const isFree = (p) => new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', () => resolve(false));
    s.listen(p, '127.0.0.1', () => s.close(() => resolve(true)));
  });
  for (let p = Math.max(1024, Number(from) || 10000); p < 65535; p++) {
    if (!taken.includes(p) && (await isFree(p))) return p;
  }
  return null;
}

function stopAll() { for (const id of [...live.keys()]) stop(id, false); }

module.exports = { events, start, stop, stopServer, autostart, stopAll, state, freePort };
