// Restaurar copias: archivos (al Mac o al servidor), bases de datos y la imagen completa en otro servidor.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { spawn } = require('child_process');
const { EventEmitter } = require('events');
const { _t } = require('../../i18n/i18n');
const ssh = require('../ssh');
const store = require('../store');
const bk = require('./engine');

const events = new EventEmitter();
const q = bk.q;
let opSeq = 0;
const ops = new Map(); // opId -> { cancelled, streams }

// Lo propio de cada máquina, que no se pisa al restaurar una imagen en otro servidor
const MACHINE_SPECIFIC = ['./etc/fstab', './etc/hostname', './etc/hosts', './etc/machine-id', './var/lib/dbus/machine-id', './etc/netplan',
  './etc/network', './etc/cloud', './var/lib/cloud', './boot', './etc/resolv.conf', './etc/default/grub', './etc/mtab'];

function op(onLog) {
  const id = `r${++opSeq}`;
  const o = { id, cancelled: false, streams: new Set(), bytes: 0 };
  ops.set(id, o);
  o.log = (phase, line) => events.emit('progress', id, { phase, line: line || null, bytes: o.bytes });
  void onLog;
  return o;
}
function cancel(id) { const o = ops.get(id); if (!o) return; o.cancelled = true; for (const s of o.streams) { try { s.close?.(); s.destroy?.(); } catch { /* */ } } }

// Canal con privilegios que recibe datos por stdin (sudo -k -S: la contraseña siempre es la primera línea)
async function privSink(serverId, cmd) {
  const p = await bk.privileges(serverId, true);
  const st = await ssh.execStream(serverId, (p.stdin ? "sudo -k -S -p '' " : p.prefix) + `sh -c ${q(cmd)}`);
  if (p.stdin) st.write(p.stdin);
  return st;
}

// Pasa una pieza de la copia (descifrada) a un comando del servidor
async function feed(o, jobId, runId, file, password, serverId, cmd, ignore = null) {
  const src = await bk.openItem(jobId, runId, file, password);
  const st = await privSink(serverId, cmd);
  o.streams.add(st); o.streams.add(src);
  let err = '';
  st.stderr.on('data', (d) => { err += d; });
  st.on('data', (d) => { const t = String(d).trim(); if (t) o.log(null, t.slice(0, 300)); });
  src.on('data', (c) => { o.bytes += c.length; });
  const code = await new Promise((resolve, reject) => {
    src.on('error', (e) => { try { st.close(); } catch { /* */ } reject(bk.friendlyRead(e, file)); });
    st.on('close', resolve);
    src.pipe(st);
  });
  o.streams.delete(st); o.streams.delete(src);
  if (o.cancelled) throw Object.assign(new Error(_t('Cancelado')), { code: 'CANCELLED' });
  const lines = err.split('\n').map((x) => x.trim()).filter((x) => x && !(ignore && ignore.test(x)));
  if (code !== 0 && lines.length) throw new Error(lines.slice(-3).join(' · '));
  return lines;
}

const toMember = (p) => '.' + (p.startsWith('/') ? p : '/' + p).replace(/\/+$/, '');

// Archivos → servidor. mode: 'aside' (en una carpeta aparte) | 'inplace' (en su sitio)
async function filesToServer(jobId, runId, { paths = [], serverId, mode = 'aside', password, excludes = [], opId } = {}) {
  const o = opId ? ops.get(opId) : op();
  const job = store.getBackupJob(jobId);
  const target = serverId || job.serverId;
  const chain = await bk.chainFor(jobId, runId);
  const dir = mode === 'inplace' ? '/' : `/root/raxoshell-restaurado-${runId}`;
  const members = paths.map(toMember);
  const warn = [];
  for (const r of chain) {
    const it = r.items.find((x) => x.kind === 'files');
    if (!it) continue;
    o.log(_t('Restaurando archivos de {0}…', r.runId));
    const cmd = `mkdir -p ${q(dir)} && tar --extract --gzip --file=- --preserve-permissions --numeric-owner --xattrs --acls --same-owner `
      + (job.incremental ? '--listed-incremental=/dev/null ' : '') + `-C ${q(dir)} ` + excludes.map((e) => `--exclude=${q(e)}`).join(' ') + (members.length ? ' -- ' + members.map(q).join(' ') : '');
    const lines = await feed(o, jobId, r.runId, it.file, password, target, cmd, /Not found in archive|Exiting with failure status due to previous errors|Cannot open: File exists/);
    warn.push(...lines.slice(0, 5));
  }
  return { dir, warnings: warn, opId: o.id };
}

// Archivos → carpeta del Mac (con el tar del Mac)
async function filesToMac(jobId, runId, { paths = [], macDir, password } = {}) {
  const o = op();
  const chain = await bk.chainFor(jobId, runId);
  const dir = path.join(macDir, `restaurado-${runId}`);
  fs.mkdirSync(dir, { recursive: true });
  const members = paths.map(toMember);
  for (const r of chain) {
    const it = r.items.find((x) => x.kind === 'files');
    if (!it) continue;
    o.log(_t('Descargando archivos de {0}…', r.runId));
    const src = await bk.openItem(jobId, r.runId, it.file, password);
    src.on('data', (c) => { o.bytes += c.length; });
    // el tar del Mac (bsdtar): sin propietarios; los que no estén en esta copia no son error
    // Windows 10/11 traen el mismo bsdtar en System32
    const tarBin = process.platform === 'win32' ? require('path').join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : '/usr/bin/tar';
    const tar = spawn(tarBin, ['-xzf', '-', '-C', dir, ...(members.length ? members.map((m) => `${m}`) : [])], { stdio: ['pipe', 'ignore', 'pipe'] });
    let err = '';
    tar.stderr.on('data', (d) => { err += d; });
    await new Promise((resolve, reject) => {
      src.on('error', (e) => { tar.kill(); reject(bk.friendlyRead(e, it.file)); });
      tar.on('close', resolve);
      src.pipe(tar.stdin);
    });
    const bad = err.split('\n').filter((x) => x.trim() && !/Not found in archive|Error exit delayed/i.test(x));
    if (bad.length) o.log(null, bad.slice(-2).join(' '));
  }
  // Cadena incremental: el tar del ordenador no aplica los borrados; se quitan los archivos que ya no
  // existían en la copia elegida (los mismos que la lista de «Restaurar» no muestra).
  if (chain.length > 1) {
    try {
      const keep = new Set((await bk.listFiles(jobId, runId, password)).filter((f) => !f.dir).map((f) => f.path));
      const walk = (d, rel) => {
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
          const p = path.join(d, e.name);
          const r = rel + '/' + e.name;
          if (e.isDirectory()) walk(p, r);
          else if (!keep.has(r)) fs.rmSync(p, { force: true });
        }
      };
      walk(dir, '');
    } catch (e) { o.log(null, e.message); }
  }
  return { dir, opId: o.id };
}

// Una base de datos → servidor (el de origen u otro)
const DB_CMD = {
  postgres: 'gunzip | runuser -u postgres -- psql -X -q -v ON_ERROR_STOP=0 -d postgres',
  mysql: '{ command -v mariadb >/dev/null 2>&1 && M=mariadb || M=mysql; gunzip | $M; }',
  'docker-postgres': (c) => `gunzip | docker exec -i ${q(c)} sh -c 'psql -X -q -U "\${POSTGRES_USER:-postgres}" -d postgres'`,
  'docker-mysql': (c) => `gunzip | docker exec -i ${q(c)} sh -c 'M=mysql; command -v mariadb >/dev/null && M=mariadb; P="\${MYSQL_ROOT_PASSWORD:-$MARIADB_ROOT_PASSWORD}"; exec $M -uroot -p"$P"'`,
};
async function database(jobId, runId, file, { serverId, container, password, opId } = {}) {
  const o = opId ? ops.get(opId) : op();
  const runs = await bk.listRuns(jobId);
  const r = runs.find((x) => x.runId === runId);
  const it = r?.items.find((x) => x.file === file);
  if (!it) throw new Error(_t('Esa pieza ya no existe en la copia'));
  const job = store.getBackupJob(jobId);
  const k = it.kind;
  if (!DB_CMD[k]) throw new Error(_t('Esta pieza no se puede restaurar automáticamente: descárgala'));
  const cmd = typeof DB_CMD[k] === 'function' ? DB_CMD[k](container || it.container) : DB_CMD[k];
  o.log(_t('Restaurando {0}…', it.label));
  const warn = await feed(o, jobId, runId, file, password, serverId || job.serverId, cmd, /already exists|does not exist, skipping|NOTICE|WARNING: .*no privileges/i);
  return { warnings: warn.slice(0, 10), opId: o.id };
}

// Descargar una pieza (descifrada) a un archivo del Mac
async function download(jobId, runId, file, outPath, { password, gunzip = false } = {}) {
  const o = op();
  let src = await bk.openItem(jobId, runId, file, password);
  if (gunzip) src = src.pipe(zlib.createGunzip());
  src.on('data', (c) => { o.bytes += c.length; });
  await new Promise((resolve, reject) => {
    const w = fs.createWriteStream(outPath, { mode: 0o600 });
    src.on('error', (e) => reject(bk.friendlyRead(e, file)));
    w.on('finish', resolve); w.on('error', reject);
    src.pipe(w);
  });
  return outPath;
}

async function inventory(jobId, runId, password) {
  const runs = await bk.listRuns(jobId);
  const it = runs.find((x) => x.runId === runId)?.items.find((x) => x.kind === 'inventory');
  if (!it) return '';
  const src = (await bk.openItem(jobId, runId, it.file, password)).pipe(zlib.createGunzip());
  const chunks = [];
  try { for await (const c of src) chunks.push(c); } catch (e) { throw bk.friendlyRead(e, it.file); }
  return Buffer.concat(chunks).toString('utf8');
}
const section = (inv, name) => { const m = inv.split(/^@@/m).find((x) => x.startsWith(name + '\n')); return m ? m.slice(name.length + 1).trim() : ''; };

// Imagen completa → servidor (otro o el mismo): paquetes, archivos (sin lo propio de la máquina) y bases de datos
async function image(jobId, runId, { serverId, packages = true, files = true, dbs = true, keepSshKeys = true, password } = {}) {
  await bk.privileges(serverId, true); // si hace falta la contraseña de sudo, se pide antes de empezar
  const o = op();
  const out = { steps: [], opId: o.id };
  (async () => {
    try {
      const inv = await inventory(jobId, runId, password);
      const osSrc = (section(inv, 'os').match(/^VERSION_ID="?([^"\n]+)/m) || [])[1];
      const tgt = await ssh.run(serverId, '. /etc/os-release; echo "$ID $VERSION_ID"', 15000);
      o.log(_t('Servidor de destino: {0} · la copia es de Ubuntu/Debian {1}', tgt.stdout.trim(), osSrc || '?'));
      if (packages) {
        const manual = section(inv, 'manual').split('\n').map((x) => x.trim()).filter((x) => /^[a-z0-9][a-z0-9+.:-]*$/.test(x));
        if (manual.length) {
          o.log(_t('Reinstalando {0} paquetes…', manual.length));
          const st = await privSink(serverId, `export DEBIAN_FRONTEND=noninteractive; apt-get update -qq && apt-get install -y -q --no-install-recommends ${manual.join(' ')} 2>&1 | tail -n 30 || true`);
          st.on('data', (d) => String(d).split('\n').filter(Boolean).slice(-3).forEach((l) => o.log(null, l)));
          st.stderr.resume();
          st.end();
          o.streams.add(st);
          await new Promise((r) => st.on('close', r));
          o.streams.delete(st);
          out.steps.push('packages');
        }
      }
      if (o.cancelled) throw Object.assign(new Error(_t('Cancelado')), { code: 'CANCELLED' });
      if (files) {
        const ex = [...MACHINE_SPECIFIC, ...(keepSshKeys ? ['./etc/ssh/ssh_host_*'] : [])];
        await filesToServer(jobId, runId, { serverId, mode: 'inplace', password, excludes: ex, opId: o.id });
        out.steps.push('files');
      }
      if (dbs) {
        const runs = await bk.listRuns(jobId);
        const r = runs.find((x) => x.runId === runId);
        for (const it of (r?.items || []).filter((x) => DB_CMD[x.kind])) {
          if (it.kind.startsWith('docker')) { o.log(_t('{0}: arranca el contenedor y restáuralo luego desde «Bases de datos»', it.label)); continue; }
          await database(jobId, runId, it.file, { serverId, password, opId: o.id });
        }
        out.steps.push('dbs');
      }
      events.emit('done', o.id, { ok: true, steps: out.steps });
    } catch (e) {
      events.emit('done', o.id, { ok: false, error: ssh.friendlyError(e), code: e.code });
    } finally { ops.delete(o.id); }
  })();
  return out;
}

module.exports = { events, cancel, filesToServer, filesToMac, database, download, inventory, image, MACHINE_SPECIFIC };
