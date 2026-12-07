// Archivos en servidores Windows: por SFTP, que ya trae OpenSSH Server de Windows (no se instala nada).
// Las rutas son las de SFTP de Windows: /C:/Users/ana/Documentos (la raíz «/» muestra las unidades).
// Misma interfaz que files.js; sudo, permisos y dueño no aplican en Windows.
const fs = require('fs');
const path = require('path');
const { _t } = require('../i18n/i18n');
const ssh = require('./ssh');

const sftps = new Map(); // id -> { client, sftp }
function codeErr(message, code) { return Object.assign(new Error(message), { code }); }

async function sftp(id) {
  const client = await ssh.connect(id);
  const c = sftps.get(id);
  if (c && c.client === client) return c.sftp;
  const s = await new Promise((res, rej) => client.sftp((err, x) => (err ? rej(err) : res(x))));
  s.on('close', () => { if (sftps.get(id)?.sftp === s) sftps.delete(id); });
  sftps.set(id, { client, sftp: s });
  return s;
}
const call = (s, fn, ...args) => new Promise((res, rej) => s[fn](...args, (err, v) => (err ? rej(err) : res(v))));
function friendly(err, fallback) {
  const m = String(err?.message || '');
  if (err?.code === 2 || /no such file/i.test(m)) return codeErr(_t('No existe ese archivo o carpeta'), 'ENOENT');
  if (err?.code === 3 || /permission denied/i.test(m)) return codeErr(_t('Sin permiso'), 'EACCES');
  return new Error(m || fallback);
}

// «~» o vacío = carpeta del usuario; «~/x» relativo a ella.
async function resolve(s, p) {
  if (!p || p === '~') return call(s, 'realpath', '.');
  if (p.startsWith('~/')) return path.posix.join(await call(s, 'realpath', '.'), p.slice(2));
  return p;
}
const exists = async (s, p) => { try { await call(s, 'stat', p); return true; } catch { return false; } };

async function list(id, dir) {
  const s = await sftp(id);
  let p;
  try {
    p = await resolve(s, dir);
    p = p === '/' ? '/' : await call(s, 'realpath', p);
  } catch (e) { throw codeErr(_t('La carpeta no existe: {0}', dir), 'ENOENT'); }
  let items;
  try { items = await call(s, 'readdir', p); } catch (e) { throw friendly(e, _t('No se pudo abrir la carpeta')); }
  const entries = items.filter((x) => x.filename !== '.' && x.filename !== '..').map((x) => {
    const a = x.attrs;
    const dirLike = a.isDirectory() || (p === '/' && /^[A-Za-z]:$/.test(x.filename));
    return {
      name: x.filename, type: dirLike ? 'dir' : a.isSymbolicLink() ? 'link' : a.isFile() ? 'file' : 'other', target: null,
      size: a.size || 0, mode: ((a.mode || 0) & 0o777).toString(8), mtime: (a.mtime || 0) * 1000, user: '', group: '', link: null,
    };
  });
  return { path: p, entries, partial: false };
}

async function existsMany(id, paths) {
  const s = await sftp(id);
  const out = [];
  for (const p of paths) {
    try { const st = await call(s, 'stat', await resolve(s, p)); if (st.isDirectory()) out.push(p); } catch { /* no existe */ }
  }
  return out;
}

// Búsqueda por nombre (recorre carpetas por SFTP, con límite de tiempo y resultados)
async function search(id, base, query) {
  if (!query || query.length < 2) return { items: [], truncated: false };
  const s = await sftp(id);
  const root = await call(s, 'realpath', await resolve(s, base));
  const needle = query.toLowerCase();
  const items = [];
  const t0 = Date.now();
  const queue = [root];
  let truncated = false;
  while (queue.length) {
    if (items.length >= 300 || Date.now() - t0 > 20000) { truncated = true; break; }
    const dir = queue.shift();
    let list;
    try { list = await call(s, 'readdir', dir); } catch { continue; }
    for (const x of list) {
      if (x.filename === '.' || x.filename === '..') continue;
      const full = path.posix.join(dir, x.filename);
      const isDir = x.attrs.isDirectory();
      if (x.filename.toLowerCase().includes(needle)) items.push({ path: full, name: x.filename, type: isDir ? 'dir' : 'file', size: x.attrs.size || 0 });
      if (isDir && !/^(node_modules|\.git|AppData|\$Recycle\.Bin|Windows)$/i.test(x.filename)) queue.push(full);
    }
  }
  return { items, truncated };
}

async function read(id, file, _sudo, { MAX_READ, classify }) {
  const s = await sftp(id);
  const p = await resolve(s, file);
  let st;
  try { st = await call(s, 'stat', p); } catch (e) { throw friendly(e, _t('No se pudo leer el archivo')); }
  if (!st.isFile()) throw new Error(_t('No es un archivo'));
  const len = Math.min(st.size, MAX_READ + 1);
  const buf = Buffer.alloc(len);
  if (len) {
    const h = await call(s, 'open', p, 'r');
    try {
      let off = 0;
      while (off < len) {
        const n = await new Promise((res, rej) => s.read(h, buf, off, len - off, off, (err, bytes) => (err ? rej(err) : res(bytes))));
        if (!n) break;
        off += n;
      }
    } finally { await call(s, 'close', h).catch(() => {}); }
  }
  return classify(file, st.size, st.mtime, buf);
}

async function write(id, file, text, { expectMtime = null, crlf = false } = {}) {
  const s = await sftp(id);
  const p = await resolve(s, file);
  if (expectMtime) {
    try { const st = await call(s, 'stat', p); if (Math.round(st.mtime) !== Math.round(expectMtime)) throw codeErr(_t('El archivo cambió en el servidor desde que lo abriste'), 'CHANGED'); }
    catch (e) { if (e.code === 'CHANGED') throw e; }
  }
  const body = crlf ? text.replace(/\n/g, '\r\n') : text;
  try { await call(s, 'writeFile', p, body); } catch (e) { throw friendly(e, _t('No se pudo guardar')); }
  const st = await call(s, 'stat', p);
  return { size: st.size, mtime: st.mtime };
}

async function mkdir(id, p) {
  const s = await sftp(id);
  const full = await resolve(s, p);
  if (await exists(s, full)) throw codeErr(_t('Ya existe un archivo o carpeta con ese nombre'), 'EEXIST');
  try { await call(s, 'mkdir', full); } catch (e) { throw friendly(e, _t('No se pudo crear la carpeta')); }
}
async function touch(id, p) {
  const s = await sftp(id);
  const full = await resolve(s, p);
  if (await exists(s, full)) throw codeErr(_t('Ya existe un archivo o carpeta con ese nombre'), 'EEXIST');
  try { await call(s, 'writeFile', full, ''); } catch (e) { throw friendly(e, _t('No se pudo crear el archivo')); }
}
async function rename(id, from, to) {
  const s = await sftp(id);
  const [a, b] = [await resolve(s, from), await resolve(s, to)];
  if (await exists(s, b)) throw codeErr(_t('Ya existe un archivo o carpeta con ese nombre'), 'EEXIST');
  try { await call(s, 'rename', a, b); } catch (e) { throw friendly(e, _t('No se pudo renombrar')); }
}

// Carpetas del sistema de Windows que nunca se borran
const PROTECTED = /^\/[A-Za-z]:(\/?|\/(Windows(\/.*)?|Program Files|Program Files \(x86\)|ProgramData|Users|Users\/[^/]+)\/?)$/i;
async function rmrf(s, p) {
  const st = await call(s, 'lstat', p);
  if (st.isDirectory()) {
    for (const x of await call(s, 'readdir', p)) {
      if (x.filename === '.' || x.filename === '..') continue;
      await rmrf(s, path.posix.join(p, x.filename));
    }
    await call(s, 'rmdir', p);
  } else await call(s, 'unlink', p);
}
async function remove(id, p) {
  const s = await sftp(id);
  const full = (await resolve(s, p)).replace(/\/+$/, '') || '/';
  if (full === '/' || PROTECTED.test(full)) throw new Error(_t('Por seguridad, RaxoShell no borra carpetas del sistema'));
  try { await rmrf(s, full); } catch (e) { throw friendly(e, _t('No se pudo borrar')); }
}

// ---------- Transferencias (con el progreso y la cancelación de files.js) ----------
async function walkRemote(s, dir, rel = '') {
  const out = [];
  for (const x of await call(s, 'readdir', dir)) {
    if (x.filename === '.' || x.filename === '..') continue;
    const r = rel ? `${rel}/${x.filename}` : x.filename;
    if (x.attrs.isDirectory()) out.push({ rel: r, dir: true }, ...(await walkRemote(s, path.posix.join(dir, x.filename), r)));
    else out.push({ rel: r, dir: false, size: x.attrs.size || 0 });
  }
  return out;
}

function getFile(s, from, to, x, onChunk) {
  return new Promise((res, rej) => {
    const rs = s.createReadStream(from);
    const ws = fs.createWriteStream(to);
    x.cancel = () => { rs.destroy(new Error('cancel')); ws.destroy(); };
    rs.on('data', (d) => onChunk(d.length));
    rs.on('error', rej);
    ws.on('error', rej);
    ws.on('finish', res);
    rs.pipe(ws);
  });
}
function putFile(s, from, to, x, onChunk) {
  return new Promise((res, rej) => {
    const rs = fs.createReadStream(from);
    const ws = s.createWriteStream(to);
    x.cancel = () => { rs.destroy(); ws.destroy(new Error('cancel')); };
    rs.on('data', (d) => onChunk(d.length));
    rs.on('error', rej);
    ws.on('error', rej);
    ws.on('close', res);
    rs.pipe(ws);
  });
}

async function download(id, remotePath, localPath, { isDir = false }, x, onBytes) {
  const s = await sftp(id);
  const src = await resolve(s, remotePath);
  let done = 0;
  const tick = (n) => { done += n; onBytes(done); };
  if (!isDir) { await getFile(s, src, localPath, x, tick); return localPath; }
  const root = path.join(localPath, path.posix.basename(src));
  fs.mkdirSync(root, { recursive: true });
  for (const e of await walkRemote(s, src)) {
    if (x.cancelled) break;
    const dest = path.join(root, ...e.rel.split('/'));
    if (e.dir) fs.mkdirSync(dest, { recursive: true });
    else await getFile(s, path.posix.join(src, e.rel), dest, x, tick);
  }
  return root;
}

async function upload(id, localPath, destDir, x, onBytes) {
  const s = await sftp(id);
  const dir = await resolve(s, destDir);
  const name = path.basename(localPath);
  const dest = path.posix.join(dir, name);
  let done = 0;
  const tick = (n) => { done += n; onBytes(done); };
  if (!fs.statSync(localPath).isDirectory()) { await putFile(s, localPath, dest, x, tick); return dest; }
  const walk = async (local, remote) => {
    if (!(await exists(s, remote))) await call(s, 'mkdir', remote);
    for (const e of fs.readdirSync(local, { withFileTypes: true })) {
      if (x.cancelled) return;
      if (e.name === '.DS_Store') continue;
      const l = path.join(local, e.name);
      const r = path.posix.join(remote, e.name);
      if (e.isDirectory()) await walk(l, r);
      else if (e.isFile()) await putFile(s, l, r, x, tick);
    }
  };
  await walk(localPath, dest);
  return dest;
}

function close(id) {
  const c = sftps.get(id);
  if (c) { try { c.sftp.end(); } catch { /* cerrado */ } sftps.delete(id); }
}

module.exports = { list, existsMany, search, read, write, mkdir, touch, rename, remove, download, upload, close };
