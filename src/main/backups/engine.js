// Motor de copias de seguridad. Todo por SSH con lo que ya hay en el servidor (tar, gzip, pg_dumpall, mysqldump…):
// no se instala nada. El cifrado se hace en este Mac antes de guardar o subir.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { Transform } = require('stream');
const { app } = require('electron');
const { _t } = require('../../i18n/i18n');
const ssh = require('../ssh');
const store = require('../store');
const remote = require('../remote');
const dest = require('./dest');
const { encryptStream, decryptStream } = require('./crypt');

const events = new EventEmitter();
const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
const slug = (s) => String(s || 'x').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'x';

// Lo que nunca se copia en una imagen completa (virtual, temporal o reconstruible)
const FULL_EXCLUDES = ['./proc', './sys', './dev', './run', './tmp', './var/tmp', './mnt', './media', './lost+found', './swapfile', './swap.img',
  './var/cache/apt/archives', './var/lib/docker/overlay2', './var/lib/docker/image', './var/lib/docker/buildkit', './var/lib/docker/tmp',
  './var/lib/containerd', './snap', './var/lib/snapd/snaps', './var/lib/lxcfs', './var/log/journal'];
// Si se vuelcan las bases de datos, sus archivos en bruto (inconsistentes en caliente) no hacen falta
const DB_DIRS = { postgres: './var/lib/postgresql', mysql: './var/lib/mysql' };

// ---------- estado local (último resultado, historial, cadena incremental) ----------
const stateFile = () => path.join(app.getPath('userData'), 'backups', 'state.json');
function loadState() { try { return JSON.parse(fs.readFileSync(stateFile(), 'utf8')); } catch { return { jobs: {} }; } }
function saveState(st) { fs.mkdirSync(path.dirname(stateFile()), { recursive: true }); fs.writeFileSync(stateFile(), JSON.stringify(st, null, 1), { mode: 0o600 }); }
const snarFile = (jobId) => path.join(app.getPath('userData'), 'backups', `${jobId}.snar`);
function jobState(id) { const st = loadState(); return st.jobs[id] || { history: [] }; }
function updateJobState(id, fn) { const st = loadState(); st.jobs[id] = fn(st.jobs[id] || { history: [] }) || st.jobs[id]; saveState(st); return st.jobs[id]; }

const running = new Map(); // jobId -> { cancel, progress }

// Prefijo de privilegios: la copia completa necesita root (lee todo el sistema)
async function privileges(id, need) {
  const p = await remote.privParts(id, !need);
  return p;
}

// Ejecuta con privilegios y devuelve el canal (stdout) — la contraseña de sudo, si la hay, va por stdin
async function privStream(id, cmd, p) {
  const st = await ssh.execStream(id, `${p.prefix}sh -c ${q(cmd)}`);
  if (p.stdin) st.write(p.stdin);
  st.end();
  return st;
}
// Sube datos a un archivo del servidor con privilegios. Con contraseña, «sudo -k» la pide siempre: así la primera
// línea nunca se confunde con los datos.
async function privUpload(id, file, data, p) {
  const st = await ssh.execStream(id, (p.stdin ? "sudo -k -S -p '' " : p.prefix) + `sh -c ${q(`umask 077; cat > ${q(file)}`)}`);
  st.resume(); st.stderr.resume(); // sin leer la salida, el canal no llega a cerrarse
  if (p.stdin) st.write(p.stdin);
  st.end(data);
  const code = await new Promise((r) => st.on('close', r));
  if (code !== 0) throw new Error(_t('No se pudo preparar la copia incremental en el servidor'));
}
async function privRun(id, cmd, p, ms = 60000) {
  const r = p.stdin ? await ssh.exec(id, `${p.prefix}sh -c ${q(cmd)}`, ms, p.stdin) : await ssh.run(id, `${p.prefix}sh -c ${q(cmd)}`, ms);
  return r;
}

// ¿Qué bases de datos hay? (del sistema y en contenedores Docker)
async function probe(serverId) {
  const p = await privileges(serverId, false);
  const r = await privRun(serverId, [
    'command -v pg_dumpall >/dev/null 2>&1 && (systemctl is-active --quiet postgresql 2>/dev/null || pgrep -x postgres >/dev/null) && echo postgres',
    '(command -v mariadb-dump >/dev/null 2>&1 || command -v mysqldump >/dev/null 2>&1) && (pgrep -x mysqld >/dev/null || pgrep -x mariadbd >/dev/null) && echo mysql',
    'command -v redis-cli >/dev/null 2>&1 && pgrep -x redis-server >/dev/null && echo redis',
    "command -v docker >/dev/null 2>&1 && docker ps --format 'docker\\t{{.Names}}\\t{{.Image}}' 2>/dev/null",
    'echo "root\\t$(id -u)"',
  ].join('; '), p, 30000);
  const out = { system: [], containers: [], root: false };
  for (const l of r.stdout.split('\n')) {
    if (['postgres', 'mysql', 'redis'].includes(l.trim())) out.system.push(l.trim());
    const d = l.split('\t');
    if (d[0] === 'docker') {
      const kind = /postgres|postgis|timescale/i.test(d[2]) ? 'postgres' : /mysql|mariadb|percona/i.test(d[2]) ? 'mysql' : null;
      if (kind) out.containers.push({ name: d[1], image: d[2], kind });
    }
    if (d[0] === 'root') out.root = d[1] === '0';
  }
  return out;
}

// Comandos que producen cada artefacto por stdout (ya comprimido en el servidor)
function dumpCommands(sel, found) {
  const out = [];
  if (sel.postgres && found.system.includes('postgres')) out.push({ file: 'db-postgres.sql.gz', label: 'PostgreSQL', kind: 'postgres', cmd: 'runuser -u postgres -- pg_dumpall --clean --if-exists | gzip -3' });
  if (sel.mysql && found.system.includes('mysql')) out.push({ file: 'db-mysql.sql.gz', label: 'MySQL/MariaDB', kind: 'mysql', cmd: '{ command -v mariadb-dump >/dev/null 2>&1 && D=mariadb-dump || D=mysqldump; $D --all-databases --single-transaction --routines --events --triggers; } | gzip -3' });
  if (sel.redis && found.system.includes('redis')) out.push({ file: 'db-redis.rdb.gz', label: 'Redis', kind: 'redis', cmd: 'f=$(mktemp); redis-cli --rdb "$f" >/dev/null 2>&1 && gzip -3 -c "$f"; rm -f "$f"' });
  for (const c of found.containers) {
    if (!(sel.containers || []).includes(c.name)) continue;
    const name = q(c.name);
    out.push(c.kind === 'postgres'
      ? { file: `db-docker-${slug(c.name)}.sql.gz`, label: _t('{0} (Docker, PostgreSQL)', c.name), kind: 'docker-postgres', container: c.name, cmd: `docker exec ${name} sh -c 'pg_dumpall -U "\${POSTGRES_USER:-postgres}" --clean --if-exists' | gzip -3` }
      : { file: `db-docker-${slug(c.name)}.sql.gz`, label: _t('{0} (Docker, MySQL/MariaDB)', c.name), kind: 'docker-mysql', container: c.name, cmd: `docker exec ${name} sh -c 'D=mysqldump; command -v mariadb-dump >/dev/null && D=mariadb-dump; P="\${MYSQL_ROOT_PASSWORD:-$MARIADB_ROOT_PASSWORD}"; exec $D --all-databases --single-transaction --routines --events -uroot -p"$P"' | gzip -3` });
  }
  return out;
}

const INVENTORY = [
  'echo "@@os"; cat /etc/os-release',
  'echo "@@kernel"; uname -a',
  'echo "@@hostname"; hostname',
  'echo "@@packages"; dpkg --get-selections 2>/dev/null | grep -v deinstall',
  'echo "@@manual"; apt-mark showmanual 2>/dev/null',
  'echo "@@services"; systemctl list-unit-files --state=enabled --no-legend --no-pager 2>/dev/null | awk \'{print $1}\'',
  'echo "@@crontabs"; for u in $(cut -d: -f1 /etc/passwd); do c=$(crontab -l -u "$u" 2>/dev/null) && printf "## %s\\n%s\\n" "$u" "$c"; done',
  'echo "@@disks"; lsblk -o NAME,SIZE,TYPE,FSTYPE,MOUNTPOINT 2>/dev/null; df -h -x tmpfs -x devtmpfs 2>/dev/null',
  'echo "@@network"; ip -br addr 2>/dev/null',
  'echo "@@users"; getent passwd | awk -F: \'$3==0||$3>=1000\'',
  'echo "@@docker"; docker ps -a --format \'{{.Names}}\\t{{.Image}}\\t{{.Status}}\' 2>/dev/null',
].join('; ');

// Cuenta bytes y calcula el sha256 de lo que pasa
function meter(onBytes) {
  const h = crypto.createHash('sha256');
  let n = 0;
  const t = new Transform({ transform(c, _e, cb) { n += c.length; h.update(c); onBytes(c.length); cb(null, c); } });
  t.result = () => ({ size: n, sha256: h.digest('hex') });
  return t;
}

// Lleva un flujo del servidor al destino (cifrando si toca). Devuelve tamaño y hash de lo guardado.
async function pump(src, d, file, password, onBytes) {
  const w = d.writer(file);
  const m = meter(onBytes);
  let errText = '';
  src.stderr?.on('data', (x) => { errText += x; });
  const ended = new Promise((resolve, reject) => {
    let exit = null;
    src.on('exit', (code) => { exit = code; });
    src.on('close', (code) => resolve(exit ?? code));
    src.on('error', reject);
  });
  const chain = password ? src.pipe(encryptStream(password)).pipe(m) : src.pipe(m);
  chain.pipe(w);
  await new Promise((resolve, reject) => { w.on('finish', resolve); w.on('close', resolve); w.on('error', reject); m.on('error', reject); });
  if (w.done) await w.done;
  const code = await ended;
  return { ...m.result(), code, stderr: errText };
}

// Plan de una ejecución (nivel completo/incremental y el comando tar)
function tarPlan(job, level, found) {
  let members;
  let excludes = [...(job.excludes || [])].map((e) => (e.startsWith('/') ? '.' + e : e));
  if (job.type === 'full') {
    members = ['.'];
    excludes = [...FULL_EXCLUDES, ...excludes];
    if (job.dbs?.postgres && found.system.includes('postgres')) excludes.push(DB_DIRS.postgres);
    if (job.dbs?.mysql && found.system.includes('mysql')) excludes.push(DB_DIRS.mysql);
  } else if (job.type === 'docker') members = ['./var/lib/docker/volumes'];
  else if (job.type === 'folders') members = (job.paths || []).map((p) => '.' + (p.startsWith('/') ? p : '/' + p).replace(/\/+$/, ''));
  else return null;
  const snar = '/tmp/.raxoshell-backup.snar';
  const inc = job.incremental ? `--listed-incremental=${snar}` : '';
  // Imagen completa: solo los sistemas de archivos locales del servidor (/, y /boot, /home… si son particiones
  // aparte). Nunca discos de red (NFS, CIFS, Storage Box), ni carpetas compartidas, ni sistemas virtuales.
  const full = job.type === 'full';
  const pre = full ? "M=$(findmnt -rn -o TARGET -t ext2,ext3,ext4,xfs,btrfs,zfs,f2fs,jfs,reiserfs,vfat 2>/dev/null | sed 's#^/#./#; s#^\\./$#.#' | sort -u); [ -n \"$M\" ] || M=.; " : '';
  const cmd = `cd / && ${pre}{ tar --create --file=- --numeric-owner --xattrs --acls --ignore-failed-read --warning=no-file-changed --warning=no-file-removed --warning=no-file-ignored ${full ? '--one-file-system ' : ''}${inc} `
    + excludes.map((e) => `--exclude=${q(e)}`).join(' ') + ' -- ' + (full ? '$M' : members.map(q).join(' ')) + `; echo "@@TAR $?" >&2; } | gzip -3`;
  return { cmd, snar, level };
}

function fmtRun(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}
const jobDir = (job, s) => `${slug(s.name)}/${slug(job.name)}-${job.id.slice(0, 6)}`;

// ---------- Ejecutar una copia ----------
async function run(jobId, { interactive = false } = {}) {
  if (running.has(jobId)) throw new Error(_t('Esta copia ya se está ejecutando'));
  const job = store.getBackupJob(jobId);
  const s = store.getServer(job.serverId);
  const d = dest.open(job.dest);
  const ctl = { cancelled: false, streams: new Set(), progress: { phase: _t('Preparando…'), bytes: 0, item: '' } };
  running.set(jobId, ctl);
  const emit = () => events.emit('progress', jobId, { ...ctl.progress });
  const t0 = Date.now();
  const st = jobState(jobId);
  const level = job.incremental && st.chainBase && (st.sinceFull || 0) < (job.fullEvery || 7) - 1 && fs.existsSync(snarFile(jobId)) ? 'inc' : 'full';
  const runId = `${fmtRun()}-${level}`;
  const dir = `${jobDir(job, s)}/${runId}`;
  const items = [];
  const warnings = [];
  const password = job.encrypt ? job.password : null;
  const ext = password ? '.rx' : '';
  const onBytes = (n) => { ctl.progress.bytes += n; if (!ctl.tick || Date.now() - ctl.tick > 400) { ctl.tick = Date.now(); emit(); } };
  try {
    if (job.encrypt && !password) throw new Error(_t('Falta la contraseña de cifrado de esta copia'));
    const needRoot = job.type === 'full' || job.type === 'docker' || job.type === 'databases' || job.sudo;
    let p;
    try { p = await privileges(job.serverId, needRoot); } catch (e) {
      if (e.code === 'NEED_SUDO' && !interactive) throw new Error(_t('Esta copia necesita sudo y el servidor pide contraseña. Ejecútala a mano una vez (la contraseña queda en memoria) o configura sudo sin contraseña.'));
      throw e;
    }
    ctl.progress.phase = _t('Revisando el servidor…'); emit();
    const found = await probe(job.serverId);
    // 1) archivos (imagen completa, carpetas o volúmenes)
    const plan = tarPlan(job, level, found);
    if (plan) {
      if (job.incremental) {
        // la «foto» de la copia anterior viaja desde este Mac al servidor (y vuelve actualizada al terminar)
        await privRun(job.serverId, `rm -f ${plan.snar}`, p);
        if (level === 'inc') await privUpload(job.serverId, plan.snar, fs.readFileSync(snarFile(jobId)), p);
      }
      ctl.progress.phase = level === 'inc' ? _t('Copiando los cambios…') : job.type === 'full' ? _t('Copiando el sistema completo…') : _t('Copiando archivos…');
      ctl.progress.item = job.type === 'full' ? '/' : (job.type === 'docker' ? '/var/lib/docker/volumes' : (job.paths || []).join(', '));
      emit();
      const src = await privStream(job.serverId, plan.cmd, p);
      ctl.streams.add(src);
      const r = await pump(src, d, `${dir}/files.tar.gz${ext}`, password, onBytes);
      ctl.streams.delete(src);
      if (ctl.cancelled) throw Object.assign(new Error(_t('Cancelada')), { code: 'CANCELLED' });
      const tarCode = Number((r.stderr.match(/@@TAR (\d+)/) || [])[1] ?? r.code);
      if (tarCode === 2) throw new Error(_t('tar falló: {0}', r.stderr.replace(/@@TAR \d+/, '').trim().split('\n').slice(-2).join(' ')));
      const errLines = r.stderr.replace(/@@TAR \d+/, '').split('\n').map((x) => x.trim()).filter((x) => x && !/socket ignored|Removing leading/i.test(x));
      if (errLines.length) warnings.push(...errLines.slice(0, 5).map((x) => x.replace(/^tar: /, '')));
      items.push({ file: `files.tar.gz${ext}`, kind: 'files', label: _t('Archivos'), size: r.size, sha256: r.sha256 });
      if (job.incremental) {
        const out = await privRun(job.serverId, `base64 ${plan.snar} && rm -f ${plan.snar}`, p, 60000);
        fs.mkdirSync(path.dirname(snarFile(jobId)), { recursive: true });
        fs.writeFileSync(snarFile(jobId), Buffer.from(out.stdout.replace(/\s+/g, ''), 'base64'), { mode: 0o600 });
      }
    }
    // 2) bases de datos
    if (job.type === 'full' || job.type === 'databases') {
      for (const dc of dumpCommands(job.dbs || {}, found)) {
        if (ctl.cancelled) break;
        ctl.progress.phase = _t('Volcando {0}…', dc.label); ctl.progress.item = dc.label; emit();
        const src = await privStream(job.serverId, dc.cmd, p);
        ctl.streams.add(src);
        const r = await pump(src, d, `${dir}/${dc.file}${ext}`, password, onBytes);
        ctl.streams.delete(src);
        if (r.size < 40) warnings.push(_t('{0}: el volcado salió vacío ({1})', dc.label, r.stderr.trim().split('\n').pop() || '?'));
        items.push({ file: `${dc.file}${ext}`, kind: dc.kind, label: dc.label, container: dc.container || null, size: r.size, sha256: r.sha256 });
      }
    }
    if (ctl.cancelled) throw Object.assign(new Error(_t('Cancelada')), { code: 'CANCELLED' });
    // 3) inventario del servidor (para reconstruirlo)
    ctl.progress.phase = _t('Guardando el inventario del servidor…'); emit();
    const inv = await privStream(job.serverId, `{ ${INVENTORY}; } 2>/dev/null | gzip -3`, p);
    const ri = await pump(inv, d, `${dir}/inventory.txt.gz${ext}`, password, onBytes);
    items.push({ file: `inventory.txt.gz${ext}`, kind: 'inventory', label: _t('Inventario del servidor'), size: ri.size, sha256: ri.sha256 });
    // 4) manifiesto (sin datos sensibles: va sin cifrar para poder listar las copias)
    const manifest = {
      v: 1, app: 'RaxoShell', runId, level, base: level === 'inc' ? st.chainBase : runId, job: { id: job.id, name: job.name, type: job.type },
      server: { name: s.name, host: s.ssh.host }, startedAt: t0, finishedAt: Date.now(), encrypted: !!password, items, warnings,
    };
    await d.putText(`${dir}/manifest.json`, JSON.stringify(manifest, null, 1));
    const total = items.reduce((a, x) => a + x.size, 0);
    updateJobState(jobId, (x) => ({
      ...x, lastRun: Date.now(), lastStatus: warnings.length ? 'warn' : 'ok', lastError: null, lastSize: total,
      chainBase: level === 'full' ? runId : x.chainBase, sinceFull: level === 'full' ? 0 : (x.sinceFull || 0) + 1,
      history: [{ runId, at: Date.now(), status: warnings.length ? 'warn' : 'ok', size: total, ms: Date.now() - t0, level, warnings: warnings.slice(0, 5) }, ...(x.history || [])].slice(0, 60),
    }));
    // 5) retención
    try { await applyRetention(job, s, d); } catch (e) { warnings.push(_t('No se pudieron borrar las copias antiguas: {0}', e.message)); }
    events.emit('done', jobId, { ok: true, runId, size: total, warnings });
    return { runId, size: total, warnings, ms: Date.now() - t0 };
  } catch (e) {
    for (const x of ctl.streams) { try { x.close(); } catch { /* ya cerrado */ } }
    // lo que quedó a medias no cuenta como copia
    d.removeDir(dir).catch(() => {});
    if (e.code !== 'CANCELLED' && e.code !== 'NEED_SUDO') {
      updateJobState(jobId, (x) => ({ ...x, lastRun: Date.now(), lastStatus: 'error', lastError: ssh.friendlyError(e),
        history: [{ runId, at: Date.now(), status: 'error', error: ssh.friendlyError(e), ms: Date.now() - t0, level }, ...(x.history || [])].slice(0, 60) }));
    }
    events.emit('done', jobId, { ok: false, error: ssh.friendlyError(e), code: e.code });
    throw e;
  } finally {
    running.delete(jobId);
  }
}

function cancel(jobId) {
  const c = running.get(jobId);
  if (!c) return;
  c.cancelled = true;
  for (const x of c.streams) { try { x.signal?.('TERM'); } catch { /* */ } try { x.close(); } catch { /* */ } }
}

// Copias guardadas en el destino (leyendo los manifiestos)
async function listRuns(jobId) {
  const job = store.getBackupJob(jobId);
  const s = store.getServer(job.serverId);
  const d = dest.open(job.dest);
  const base = jobDir(job, s);
  const files = await d.list(base);
  const runs = new Map();
  for (const f of files) {
    const [rid, name] = f.key.split('/');
    if (!name) continue;
    const r = runs.get(rid) || { runId: rid, files: [], size: 0 };
    r.files.push(name);
    r.size += f.size;
    runs.set(rid, r);
  }
  const out = [];
  for (const r of runs.values()) {
    if (!r.files.includes('manifest.json')) continue; // incompleta
    try { out.push({ ...JSON.parse(await d.getText(`${base}/${r.runId}/manifest.json`)), size: r.size }); } catch { /* manifiesto dañado */ }
  }
  return out.sort((a, b) => b.startedAt - a.startedAt);
}

// Conservar las últimas N copias (con incrementales: N cadenas completas)
async function applyRetention(job, s, d) {
  const keep = Math.max(1, Number(job.keep) || 7);
  const runs = await listRuns(job.id);
  const fulls = runs.filter((r) => r.level === 'full');
  const keepBases = new Set(fulls.slice(0, keep).map((r) => r.runId));
  for (const r of runs) {
    const base = r.level === 'full' ? r.runId : r.base;
    if (!keepBases.has(base) && fulls.length > keep) await d.removeDir(`${jobDir(job, s)}/${r.runId}`);
  }
}

// La cadena de archivos para restaurar una copia (completa + incrementales hasta ella)
async function chainFor(jobId, runId) {
  const runs = (await listRuns(jobId)).sort((a, b) => a.startedAt - b.startedAt);
  const target = runs.find((r) => r.runId === runId);
  if (!target) throw new Error(_t('Esa copia ya no existe en el destino'));
  if (target.level === 'full') return [target];
  return runs.filter((r) => (r.runId === target.base || r.base === target.base) && r.startedAt <= target.startedAt);
}

async function openItem(jobId, runId, file, password) {
  const job = store.getBackupJob(jobId);
  const s = store.getServer(job.serverId);
  const d = dest.open(job.dest);
  const src = await d.reader(`${jobDir(job, s)}/${runId}/${file}`);
  if (!file.endsWith('.rx')) return src;
  const pw = password || job.password;
  if (!pw) throw Object.assign(new Error(_t('Esta copia está cifrada: hace falta su contraseña')), { code: 'NEED_PASSWORD' });
  return src.pipe(decryptStream(pw));
}

// Lista el contenido del tar (en este Mac, sin descomprimir a disco)
async function listFiles(jobId, runId, password, limit = 200000) {
  const zlib = require('zlib');
  const chain = await chainFor(jobId, runId);
  const map = new Map();
  for (const r of chain) {
    const it = r.items.find((x) => x.kind === 'files');
    if (!it) continue;
    const src = (await openItem(jobId, r.runId, it.file, password)).pipe(zlib.createGunzip());
    const dirs = [];
    try {
      await parseTar(src, (e) => {
        if (e.present) dirs.push(e);
        if (e.type !== 'D' || !map.has(e.name)) map.set(e.name, { ...e, run: r.runId });
        return map.size < limit;
      });
    } catch (e) { throw friendlyRead(e, it.file); }
    // lo que ya no estaba en un directorio en esta copia, se borró
    if (r.level === 'inc') {
      for (const d of dirs) {
        const base = d.name.replace(/\/?$/, '/');
        const keep = new Set(d.present);
        for (const k of [...map.keys()]) {
          if (!k.startsWith(base) || k === base) continue;
          const rest = k.slice(base.length).replace(/\/$/, '');
          if (rest && !rest.includes('/') && !keep.has(rest)) {
            for (const k2 of [...map.keys()]) if (k2 === k || k2.startsWith(k.replace(/\/?$/, '/'))) map.delete(k2);
          }
        }
      }
    }
  }
  return [...map.values()].filter((e) => e.name && e.name !== './').map((e) => ({ path: '/' + e.name.replace(/^\.\//, '').replace(/\/$/, ''), size: e.size, dir: e.type === '5' || e.type === 'D', mtime: e.mtime }));
}

// Errores de lectura más claros (una contraseña mala se nota al descomprimir)
function friendlyRead(e, file) {
  if (/header check|invalid|unexpected end|BAD_PASSWORD/i.test(e.message || '') || e.code === 'BAD_PASSWORD' || e.code === 'Z_DATA_ERROR') {
    return Object.assign(new Error(file.endsWith('.rx') ? _t('Contraseña incorrecta o copia dañada') : _t('La copia está dañada')), { code: 'BAD_PASSWORD' });
  }
  return e;
}

// Lector de tar en flujo (ustar + nombres largos GNU + PAX)
function parseTar(src, onEntry) {
  return new Promise((resolve, reject) => {
    let buf = Buffer.alloc(0);
    let skip = 0;
    let longName = null;
    let paxPath = null;
    let paxDump = null;
    let collect = null;
    let stopped = false;
    const done = () => { if (!stopped) { stopped = true; src.destroy(); resolve(); } };
    src.on('data', (chunk) => {
      buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
      while (!stopped) {
        if (skip) { const n = Math.min(skip, buf.length); if (collect) collect.push(buf.subarray(0, n)); buf = buf.subarray(n); skip -= n; if (skip) return; if (collect) { collect.cb(Buffer.concat(collect)); collect = null; } continue; }
        if (buf.length < 512) return;
        const h = buf.subarray(0, 512);
        buf = buf.subarray(512);
        if (h.every((b) => b === 0)) continue;
        const str = (a, b) => h.subarray(a, b).toString('utf8').replace(/\0.*$/s, '');
        const size = parseInt(str(124, 136).trim() || '0', 8) || 0;
        const type = String.fromCharCode(h[156] || 48);
        const padded = Math.ceil(size / 512) * 512;
        const prefix = str(345, 500);
        let name = (prefix ? prefix + '/' : '') + str(0, 100);
        if (type === 'L' || type === 'x') {
          skip = padded;
          const arr = []; arr.cb = (b) => {
            const body = b.subarray(0, size);
            if (type === 'L') { longName = body.toString('utf8').replace(/\0.*$/s, ''); return; }
            // registros PAX: «<longitud> clave=valor\n» (el valor puede llevar \0, p. ej. GNU.dumpdir)
            for (let i = 0; i < body.length;) {
              const sp = body.indexOf(0x20, i);
              const len = parseInt(body.subarray(i, sp).toString(), 10);
              if (!len || sp < 0) break;
              const rec = body.subarray(sp + 1, i + len - 1);
              const eq = rec.indexOf(0x3d);
              const k = rec.subarray(0, eq).toString();
              const v = rec.subarray(eq + 1);
              if (k === 'path') paxPath = v.toString('utf8');
              if (k === 'GNU.dumpdir') paxDump = v.toString('utf8').split('\0').filter(Boolean).map((x) => x.slice(1));
              i += len;
            }
          };
          collect = arr;
          continue;
        }
        if (longName) { name = longName; longName = null; }
        if (paxPath) { name = paxPath; paxPath = null; }
        const entry = { name, size: type === 'D' ? 0 : size, type, mtime: parseInt(str(136, 148).trim() || '0', 8) * 1000 };
        if (paxDump) { entry.present = paxDump; paxDump = null; }
        skip = padded;
        if (type === 'D' && size) {
          // incremental GNU: el cuerpo lista lo que había en el directorio en ese momento (Y/N/D + nombre)
          const arr = []; arr.cb = (b) => { entry.present = b.subarray(0, size).toString('utf8').split('\0').filter(Boolean).map((x) => x.slice(1)); onEntry(entry); };
          collect = arr;
          continue;
        }
        const more = onEntry(entry);
        if (more === false) return done();
      }
    });
    src.on('end', done);
    src.on('error', reject);
  });
}

module.exports = { events, run, cancel, running: () => [...running.keys()], progressOf: (id) => running.get(id)?.progress || null, probe, listRuns, chainFor, openItem, listFiles, friendlyRead, parseTar, jobState, loadState, jobDir, slug, privileges, privStream, privRun, privUpload, q };
