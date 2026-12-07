// Explorador de archivos remoto. No instala nada en el servidor: usa comandos estándar de Ubuntu
// (find, stat, head, cat, tar) por la conexión SSH ya abierta. Con la latencia de ZeroTier esto es
// más rápido que SFTP (un viaje por operación en lugar de 3–4) y permite usar sudo igual en todo.
const { _t, tn } = require('../i18n/i18n');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { EventEmitter } = require('events');
const ssh = require('./ssh');
const remote = require('./remote');

const events = new EventEmitter(); // 'progress' (xferId, { done, total, state, error })
const MAX_READ = 5 * 1024 * 1024; // archivos más grandes no se abren en el editor
const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
const xfers = new Map(); // xferId -> { cancel }
let xferSeq = 0;

const IMAGE = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', ico: 'image/x-icon', bmp: 'image/bmp' };

function codeErr(message, code) {
  return Object.assign(new Error(message), { code });
}

// `~` y `~/x` se expanden en el servidor.
const HOME_FIX = `case $1 in "~") shift; set -- "$HOME" "$@";; "~/"*) p="$HOME/\${1#\\~/}"; shift; set -- "$p" "$@";; esac; `;

// Construye el comando (con o sin sudo) y lo que hay que mandar por stdin antes de los datos.
async function build(id, script, args, sudo, withStdin) {
  const cmd = `sh -c ${q(script)} sh ${args.map(q).join(' ')}`;
  if (!sudo) return { cmd, pre: null };
  const p = await remote.privParts(id); // lanza NEED_SUDO si falta la contraseña
  if (!p.stdin) return { cmd: p.prefix + cmd, pre: null };
  // -k: sudo pide siempre la contraseña, así nunca toma la primera línea de los datos por contraseña.
  return { cmd: (withStdin ? "sudo -k -S -p '' " : p.prefix) + cmd, pre: p.stdin };
}

function checkErrors(id, r, sudo) {
  const err = r.stderr || '';
  if (sudo && /incorrect password|Sorry, try again|no password was provided/i.test(err)) {
    remote.clearSudo(id);
    throw codeErr(_t('Contraseña de sudo incorrecta'), 'NEED_SUDO');
  }
  if (!sudo && /Permission denied|Operation not permitted/i.test(err)) throw codeErr(_t('Permiso denegado'), 'EACCES');
  if (/No such file or directory/.test(err)) throw codeErr(_t('No existe: ') + cleanErr(err), 'ENOENT');
}

function cleanErr(s) {
  return String(s).trim().split('\n').pop().replace(/^(?:sh: )?(?:\d+: )?(?:[a-z]+: )?/, '');
}

// Comando corto con salida de texto.
async function sh(id, script, args, { sudo = false, stdin = null, timeout = 30000 } = {}) {
  const { cmd, pre } = await build(id, script, args, sudo, stdin !== null);
  const input = pre !== null || stdin !== null ? (pre || '') + (stdin || '') : null;
  const r = input !== null ? await ssh.exec(id, cmd, timeout, input) : await ssh.run(id, cmd, timeout);
  checkErrors(id, r, sudo);
  return r;
}

// Canal SSH en bruto (datos binarios, flujos).
async function channel(id, cmd) {
  const client = await ssh.connect(id);
  return new Promise((resolve, reject) => client.exec(cmd, (err, ch) => (err ? reject(err) : resolve(ch))));
}

function finish(ch) {
  return new Promise((resolve) => {
    let code = null;
    let stderr = '';
    ch.stderr.on('data', (d) => (stderr += d));
    ch.on('exit', (c) => (code = c));
    ch.on('close', () => resolve({ code, stderr }));
  });
}

// ---------- Listado ----------

const TYPE = { d: 'dir', f: 'file', l: 'link' };

async function list(id, dir, sudo = false) {
  const script = HOME_FIX +
    `[ -d "$1" ] || { echo "La carpeta no existe: $1" >&2; exit 5; }; ` +
    `{ [ -r "$1" ] && [ -x "$1" ]; } || { echo "Permission denied" >&2; exit 2; }; cd -- "$1" || exit 2; pwd; find . -mindepth 1 -maxdepth 1 -printf '%y\\t%Y\\t%s\\t%m\\t%T@\\t%u\\t%g\\t%l\\t%f\\0'`;
  const r = await sh(id, script, [dir || '~'], { sudo });
  if (r.code === 5) throw codeErr(r.stderr.trim(), 'ENOENT');
  if (r.code === 2) throw new Error(cleanErr(r.stderr) || _t('No se pudo abrir la carpeta'));
  const nl = r.stdout.indexOf('\n');
  const cwd = r.stdout.slice(0, nl);
  const entries = [];
  for (const rec of r.stdout.slice(nl + 1).split('\0')) {
    if (!rec) continue;
    const f = rec.split('\t');
    if (f.length < 9) continue;
    const name = f.slice(8).join('\t');
    const type = TYPE[f[0]] || 'other';
    entries.push({
      name,
      type,
      target: type === 'link' ? (f[1] === 'd' ? 'dir' : f[1] === 'f' ? 'file' : f[1] === 'N' ? 'broken' : 'other') : null,
      size: Number(f[2]),
      mode: f[3],
      mtime: Math.round(Number(f[4]) * 1000),
      user: f[5],
      group: f[6],
      link: f[7] || null,
    });
  }
  return { path: cwd, entries, partial: !!r.stderr.trim() };
}

// Cuáles de estas carpetas existen (para no mostrar accesos rotos).
async function exists(id, paths) {
  const r = await ssh.run(id, `for p in ${paths.map(q).join(' ')}; do [ -d "$p" ] && printf '%s\\n' "$p"; done; true`);
  return r.stdout.split('\n').filter(Boolean);
}

// ---------- Búsqueda ----------
// Por nombre (find) o por contenido (grep). Se saltan carpetas pesadas y hay límite de tiempo y resultados.
const SKIP_DIRS = ['.git', 'node_modules', '.cache', '__pycache__', '.venv', 'venv', '.next', '.npm', '.yarn', 'vendor'];
const SEARCH_MAX = 300;

async function search(id, base, query, { content = false, sudo = false } = {}) {
  if (!query || query.length < 2) return { items: [], truncated: false };
  let script;
  if (content) {
    const ex = SKIP_DIRS.map((d) => `--exclude-dir=${q(d)}`).join(' ');
    // -Z: NUL tras el nombre del archivo, así los nombres con «:» no confunden el análisis.
    script = `cd -- "$1" || exit 2; timeout 15 grep -rIinZ -F -m 5 ${ex} -- "$2" . 2>/dev/null | head -n ${SEARCH_MAX + 1}`;
  } else {
    const prune = SKIP_DIRS.map((d) => `-name ${q(d)}`).join(' -o ');
    script = `cd -- "$1" || exit 2; timeout 15 find . -mindepth 1 \\( ${prune} \\) -prune -o -iname "*$3*" -printf '%y\\t%P\\0' 2>/dev/null | head -z -n ${SEARCH_MAX + 1}`;
  }
  const glob = query.replace(/[[\]*?\\]/g, '\\$&'); // el texto se busca literal, sin comodines
  const r = await sh(id, script, [base, query, glob], { sudo, timeout: 25000 });
  if (r.code === 2 && !r.stdout) throw new Error(cleanErr(r.stderr) || _t('No se pudo buscar'));
  const items = [];
  if (content) {
    for (const line of r.stdout.split('\n')) {
      const z = line.indexOf('\0');
      if (z < 0) continue;
      const rest = line.slice(z + 1);
      const c = rest.indexOf(':');
      items.push({ path: line.slice(0, z).replace(/^\.\//, ''), line: Number(rest.slice(0, c)), text: rest.slice(c + 1).slice(0, 240) });
    }
  } else {
    for (const rec of r.stdout.split('\0')) {
      if (!rec) continue;
      const [t, ...rest] = rec.split('\t');
      items.push({ path: rest.join('\t'), dir: t === 'd' });
    }
  }
  const truncated = items.length > SEARCH_MAX;
  return { items: items.slice(0, SEARCH_MAX), truncated };
}

// ---------- Leer / guardar ----------

async function read(id, file, sudo = false) {
  const script = HOME_FIX + `[ -f "$1" ] || { echo "No es un archivo" >&2; exit 3; }; stat -L -c '%s %Y' -- "$1" || exit 1; head -c ${MAX_READ + 1} -- "$1"`;
  const { cmd, pre } = await build(id, script, [file], sudo, false);
  const ch = await channel(id, cmd);
  if (pre) ch.write(pre);
  ch.end();
  const chunks = [];
  ch.on('data', (d) => chunks.push(d));
  const timer = setTimeout(() => ch.close(), 120000);
  const r = await finish(ch);
  clearTimeout(timer);
  checkErrors(id, r, sudo);
  if (r.code !== 0) throw new Error(cleanErr(r.stderr) || _t('No se pudo leer el archivo'));
  const buf = Buffer.concat(chunks);
  const nl = buf.indexOf(10);
  const [size, mtime] = buf.slice(0, nl).toString().split(' ').map(Number);
  return classify(file, size, mtime, buf.slice(nl + 1));
}

// Texto, imagen, binario o demasiado grande (común a Linux y Windows)
function classify(file, size, mtime, data) {
  const out = { path: file, size, mtime };
  const ext = path.extname(file).slice(1).toLowerCase();
  if (IMAGE[ext] && size <= MAX_READ) return { ...out, kind: 'image', dataUrl: `data:${IMAGE[ext]};base64,${data.toString('base64')}` };
  if (size > MAX_READ) return { ...out, kind: 'large' };
  if (data.subarray(0, 8000).includes(0)) return { ...out, kind: 'binary' };
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(data);
  } catch {
    return { ...out, kind: 'binary' };
  }
  const crlf = /\r\n/.test(text.slice(0, 100000));
  return { ...out, kind: 'text', text: crlf ? text.replace(/\r\n/g, '\n') : text, crlf };
}

// expectMtime: si el archivo cambió en el servidor desde que se abrió, no se sobrescribe (salvo force).
async function write(id, file, text, { expectMtime = null, crlf = false, sudo = false } = {}) {
  const script = HOME_FIX +
    `if [ -n "$2" ] && [ -e "$1" ] && [ "$(stat -L -c %Y -- "$1")" != "$2" ]; then echo __CHANGED__ >&2; exit 99; fi; ` +
    `cat > "$1" || exit 1; stat -L -c '%s %Y' -- "$1"`;
  const body = crlf ? text.replace(/\n/g, '\r\n') : text;
  const r = await sh(id, script, [file, expectMtime ? String(Math.round(expectMtime)) : ''], { sudo, stdin: body, timeout: 120000 });
  if (r.code === 99) throw codeErr(_t('El archivo cambió en el servidor desde que lo abriste'), 'CHANGED');
  if (r.code !== 0) throw new Error(cleanErr(r.stderr) || _t('No se pudo guardar'));
  const [size, mtime] = r.stdout.trim().split(' ').map(Number);
  return { size, mtime };
}

// ---------- Operaciones ----------

async function simple(id, script, args, sudo, fallback) {
  const r = await sh(id, HOME_FIX + script, args, { sudo });
  if (r.code === 4) throw codeErr(_t('Ya existe un archivo o carpeta con ese nombre'), 'EEXIST');
  if (r.code !== 0) throw new Error(cleanErr(r.stderr) || fallback);
}

const mkdir = (id, p, sudo) => simple(id, '[ -e "$1" ] && exit 4; mkdir -- "$1"', [p], sudo, _t('No se pudo crear la carpeta'));
const touch = (id, p, sudo) => simple(id, '[ -e "$1" ] && exit 4; : > "$1"', [p], sudo, _t('No se pudo crear el archivo'));
const rename = (id, from, to, sudo) => simple(id, '[ -e "$2" ] && exit 4; mv -- "$1" "$2"', [from, to], sudo, _t('No se pudo renombrar'));

async function remove(id, p, sudo) {
  const norm = path.posix.normalize(p).replace(/\/+$/, '');
  if (!norm || norm === '/' || norm === '.' || /^\/[^/]*$/.test(norm) && ['/bin', '/boot', '/dev', '/etc', '/home', '/lib', '/proc', '/root', '/sbin', '/sys', '/usr', '/var'].includes(norm)) {
    throw new Error(_t('Por seguridad, RaxoShell no borra carpetas del sistema'));
  }
  return simple(id, 'rm -rf -- "$1"', [p], sudo, _t('No se pudo borrar'));
}

// Uso del disco de una carpeta (como ncdu): tamaño de cada elemento de primer nivel, del mismo disco (-x).
const DU_SCRIPT = HOME_FIX + `cd -- "$1" 2>/dev/null || { echo "No existe: $1" >&2; exit 3; }
O=$(mktemp); E=$(mktemp)
timeout 170 du -x -a -d 1 -k -- . 2>"$E" >"$O"; rc=$?
echo @@du; sort -rn "$O" | head -n 400
echo @@dirs; find . -mindepth 1 -maxdepth 1 -type d 2>/dev/null | head -n 5000
echo @@rc; echo $rc
echo @@err; grep -c . "$E"; grep -m 3 . "$E" | sed 's/^du: //'
echo @@df; df -kP . | tail -n 1
echo @@pwd; pwd
rm -f "$O" "$E"`;

async function diskUsage(id, dir, sudo) {
  const r = await sh(id, DU_SCRIPT, [dir || '/'], { sudo, timeout: 190000 });
  if (r.code === 3) throw codeErr(cleanErr(r.stderr) || _t('No existe'), 'ENOENT');
  const sec = {};
  let cur = null;
  for (const line of r.stdout.split('\n')) {
    const m = /^@@(\w+)$/.exec(line);
    if (m) { cur = m[1]; sec[cur] = []; continue; }
    if (cur && line !== '') sec[cur].push(line);
  }
  const base = (sec.pwd || [])[0] || dir;
  const dirs = new Set((sec.dirs || []).map((d) => d.replace(/^\.\//, '')));
  let total = 0;
  const items = [];
  for (const line of sec.du || []) {
    const m = /^(\d+)\t(.*)$/.exec(line);
    if (!m) continue;
    const kb = Number(m[1]);
    if (m[2] === '.') { total = kb; continue; }
    const name = m[2].replace(/^\.\//, '');
    items.push({ name, path: path.posix.join(base, name), bytes: kb * 1024, dir: dirs.has(name) });
  }
  const df = (sec.df || [])[0]?.trim().split(/\s+/) || [];
  const errs = sec.err || [];
  return {
    dir: base, total: total * 1024, items,
    partial: (sec.rc || [])[0] === '124', errors: Number(errs[0]) || 0, errorSample: errs.slice(1),
    disk: df.length >= 6 ? { size: Number(df[1]) * 1024, used: Number(df[2]) * 1024, avail: Number(df[3]) * 1024, mount: df[5] } : null,
  };
}

async function chmod(id, p, mode, recursive, sudo) {
  if (!/^[0-7]{3,4}$/.test(mode)) throw new Error(_t('Permisos no válidos'));
  return simple(id, `chmod ${recursive ? '-R ' : ''}-- "$2" "$1"`, [p, mode], sudo, _t('No se pudieron cambiar los permisos'));
}

async function chown(id, p, owner, recursive, sudo) {
  if (!/^[a-z_][a-z0-9_.-]*\$?(:[a-z_][a-z0-9_.-]*\$?)?$/i.test(owner)) throw new Error(_t('Dueño no válido (usa usuario o usuario:grupo)'));
  return simple(id, `chown ${recursive ? '-R ' : ''}-- "$2" "$1"`, [p, owner], sudo, _t('No se pudo cambiar el dueño'));
}

// ---------- Transferencias ----------

function newXfer(server) {
  const xid = `x${++xferSeq}`;
  const x = { id: xid, server, cancelled: false, cancel: () => {} };
  xfers.set(xid, x);
  return x;
}

function progress(x, data) {
  events.emit('progress', x.id, { server: x.server, ...data });
}

function throttle(fn, ms = 200) {
  let last = 0;
  return (...a) => {
    const now = Date.now();
    if (now - last >= ms) {
      last = now;
      fn(...a);
    }
  };
}

// Ejecuta una transferencia y emite el estado final. Devuelve el resultado o lanza el error.
async function runXfer(x, label, total, fn, isDown = false) {
  progress(x, { label, done: 0, total, state: 'running' });
  try {
    const res = await fn((done) => progress(x, { label, done, total, state: 'running' }));
    progress(x, { label, done: total || 0, total, state: 'done', local: isDown ? res : null });
    return res;
  } catch (err) {
    progress(x, { label, state: x.cancelled ? 'cancelled' : 'error', error: x.cancelled ? _t('Cancelado') : ssh.friendlyError(err) });
    if (x.cancelled) throw codeErr(_t('Cancelado'), 'CANCELLED');
    throw err;
  } finally {
    xfers.delete(x.id);
  }
}

async function remoteToLocal(id, x, cmd, pre, sink, onBytes) {
  const ch = await channel(id, cmd);
  x.cancel = () => ch.close();
  if (pre) ch.write(pre);
  ch.end();
  let done = 0;
  const tick = throttle(onBytes);
  ch.on('data', (d) => { done += d.length; tick(done); });
  ch.pipe(sink.stream);
  const [r] = await Promise.all([finish(ch), sink.done]);
  return r;
}

// Descarga un archivo (cat) o una carpeta (tar) a localPath.
async function download(id, remotePath, localPath, { isDir = false, size = 0, sudo = false } = {}) {
  const x = newXfer(id);
  const name = path.posix.basename(remotePath);
  return runXfer(x, `↓ ${name}`, isDir ? 0 : size, async (onBytes) => {
    const script = isDir ? 'cd -- "$(dirname -- "$1")" && tar czf - -- "$(basename -- "$1")"' : 'cat -- "$1"';
    const { cmd, pre } = await build(id, script, [remotePath], sudo, false);
    let sink;
    if (isDir) {
      fs.mkdirSync(localPath, { recursive: true });
      const tar = spawn('tar', ['-xzf', '-', '-C', localPath]);
      let terr = '';
      tar.stderr.on('data', (d) => (terr += d));
      sink = { stream: tar.stdin, done: new Promise((res, rej) => tar.on('close', (c) => (c === 0 || x.cancelled ? res() : rej(new Error('tar local: ' + terr.trim()))))) };
      tar.stdin.on('error', () => {});
    } else {
      const ws = fs.createWriteStream(localPath);
      sink = { stream: ws, done: new Promise((res, rej) => { ws.on('finish', res); ws.on('error', rej); }) };
    }
    const r = await remoteToLocal(id, x, cmd, pre, sink, onBytes);
    if (x.cancelled) {
      if (!isDir) fs.rmSync(localPath, { force: true });
      throw new Error(_t('Cancelado'));
    }
    checkErrors(id, r, sudo);
    if (r.code !== 0) throw new Error(cleanErr(r.stderr) || _t('Falló la descarga'));
    return isDir ? path.join(localPath, name) : localPath;
  }, true);
}

function dirSize(p) {
  let total = 0;
  for (const e of fs.readdirSync(p, { withFileTypes: true })) {
    const full = path.join(p, e.name);
    if (e.isDirectory()) total += dirSize(full);
    else if (e.isFile()) total += fs.statSync(full).size;
  }
  return total;
}

// Sube un archivo o carpeta local a destDir (carpeta remota).
async function upload(id, localPath, destDir, sudo = false) {
  const x = newXfer(id);
  const st = fs.statSync(localPath);
  const isDir = st.isDirectory();
  const name = path.basename(localPath);
  const total = isDir ? dirSize(localPath) : st.size;
  return runXfer(x, `↑ ${name}`, total, async (onBytes) => {
    const dest = path.posix.join(destDir, name);
    const script = isDir ? 'mkdir -p -- "$1" && tar xzf - --no-same-owner -C "$1"' : 'cat > "$1"';
    const { cmd, pre } = await build(id, script, [isDir ? destDir : dest], sudo, true);
    const ch = await channel(id, cmd);
    const result = finish(ch);
    ch.resume(); // sin consumir la salida, el canal nunca emite 'close'
    if (pre) ch.write(pre);
    let src;
    let local = null;
    if (isDir) {
      // COPYFILE_DISABLE y --no-mac-metadata: sin archivos ._ ni atributos de macOS en el servidor.
      local = spawn('tar', ['-czf', '-', '--no-xattrs', '--no-mac-metadata', '-C', path.dirname(localPath), name], {
        env: { ...process.env, COPYFILE_DISABLE: '1' },
      });
      src = local.stdout; // progreso aproximado: se cuentan bytes comprimidos frente al tamaño sin comprimir
    } else {
      src = fs.createReadStream(localPath);
    }
    x.cancel = () => { src.destroy(); local?.kill(); ch.close(); };
    let done = 0;
    const tick = throttle(onBytes);
    if (!isDir) src.on('data', (d) => { done += d.length; tick(done); });
    else src.on('data', (d) => { done += d.length; tick(Math.min(done, total)); });
    src.pipe(ch);
    const r = await result;
    if (x.cancelled) throw new Error(_t('Cancelado'));
    checkErrors(id, r, sudo);
    if (r.code !== 0) throw new Error(cleanErr(r.stderr) || _t('Falló la subida'));
    return dest;
  });
}

function cancel(xid) {
  const x = xfers.get(xid);
  if (!x) return;
  x.cancelled = true;
  x.cancel();
}

// ---------- Servidores Windows: por SFTP (winfiles.js) ----------
const winhost = require('./winhost');
const win = require('./winfiles');
const onWin = (unix, windows) => async (id, ...args) => ((await winhost.isWin(id)) ? windows(id, ...args) : unix(id, ...args));
const winOnly = (msg) => async () => { throw new Error(msg); };

const dlWin = async (id, remotePath, localPath, opts = {}) => {
  const x = newXfer(id);
  return runXfer(x, `↓ ${path.posix.basename(remotePath)}`, opts.isDir ? 0 : opts.size || 0, (onBytes) => win.download(id, remotePath, localPath, opts, x, throttle(onBytes)), true);
};
const upWin = async (id, localPath, destDir) => {
  const x = newXfer(id);
  const st = fs.statSync(localPath);
  return runXfer(x, `↑ ${path.basename(localPath)}`, st.isDirectory() ? dirSize(localPath) : st.size, (onBytes) => win.upload(id, localPath, destDir, x, throttle(onBytes)));
};

module.exports = {
  events, cancel, MAX_READ,
  list: onWin(list, (id, dir) => win.list(id, dir)),
  exists: onWin(exists, (id, paths) => win.existsMany(id, paths)),
  search: onWin(search, (id, base, query) => win.search(id, base, query)),
  read: onWin(read, (id, file) => win.read(id, file, false, { MAX_READ, classify })),
  write: onWin(write, (id, file, text, opts) => win.write(id, file, text, opts)),
  mkdir: onWin(mkdir, (id, p) => win.mkdir(id, p)),
  touch: onWin(touch, (id, p) => win.touch(id, p)),
  rename: onWin(rename, (id, from, to) => win.rename(id, from, to)),
  remove: onWin(remove, (id, p) => win.remove(id, p)),
  chmod: onWin(chmod, winOnly(_t('En Windows los permisos se cambian desde el propio Windows'))),
  chown: onWin(chown, winOnly(_t('En Windows los permisos se cambian desde el propio Windows'))),
  diskUsage: onWin(diskUsage, winOnly(_t('El uso de disco por carpetas es para servidores Linux'))),
  download: onWin(download, dlWin),
  upload: onWin(upload, upWin),
};
