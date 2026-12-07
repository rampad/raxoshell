// Servicios systemd, contenedores Docker y logs en vivo. Incluye la gestión de sudo:
// - usuario root: sin sudo
// - sudo sin contraseña (NOPASSWD): sudo -n
// - si no, se pide la contraseña al usuario y se guarda SOLO en memoria mientras la app está abierta.
const { _t, tn } = require('../i18n/i18n');
const ssh = require('./ssh');
const store = require('./store');

const sudoPw = new Map(); // id -> contraseña (memoria)
const sudoMode = new Map(); // id -> 'root' | 'nopass' | 'pw'
const dockerPriv = new Map(); // id -> true si docker requiere sudo
const streams = new Map(); // logId -> stream
const journalGroup = new Map(); // id -> true si el usuario está en adm/systemd-journal
let logSeq = 0;

ssh.events.on('status', (id, state) => {
  if (state !== 'online') {
    sudoMode.delete(id);
    dockerPriv.delete(id);
  }
});

const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

function needSudo(message = _t('Esta acción necesita la contraseña de sudo')) {
  const e = new Error(message);
  e.code = 'NEED_SUDO';
  return e;
}

async function getMode(id) {
  if (sudoMode.has(id)) return sudoMode.get(id);
  let mode;
  if (store.getServer(id).ssh.username === 'root') mode = 'root';
  else {
    const r = await ssh.run(id, 'sudo -n true 2>/dev/null');
    mode = r.code === 0 ? 'nopass' : 'pw';
  }
  sudoMode.set(id, mode);
  return mode;
}

// Prefijo y stdin para ejecutar con privilegios. lenient: si no hay forma, ejecutar sin sudo.
async function privParts(id, lenient = false) {
  const mode = await getMode(id);
  if (mode === 'root') return { prefix: '', stdin: null };
  if (mode === 'nopass') return { prefix: 'sudo -n ', stdin: null };
  if (sudoPw.has(id)) return { prefix: "sudo -S -p '' ", stdin: sudoPw.get(id) + '\n' };
  if (lenient) return { prefix: '', stdin: null };
  throw needSudo();
}

async function priv(id, cmd, timeout = 30000) {
  const { prefix, stdin } = await privParts(id);
  const r = stdin ? await ssh.exec(id, prefix + cmd, timeout, stdin) : await ssh.run(id, prefix + cmd, timeout);
  if (stdin && /incorrect password|Sorry, try again|no password was provided/i.test(r.stderr)) {
    sudoPw.delete(id);
    throw needSudo(_t('Contraseña de sudo incorrecta'));
  }
  return r;
}

async function setSudo(id, password) {
  const r = await ssh.exec(id, "sudo -S -p '' -v", 15000, password + '\n');
  if (r.code !== 0) throw new Error(_t('Contraseña incorrecta'));
  sudoPw.set(id, password);
}

function clearSudo(id) {
  sudoPw.delete(id);
}

// ---------- systemd ----------

const enabledCache = new Map(); // id -> { t, map, pending }

async function services(id) {
  const r = await ssh.run(id, 'systemctl list-units --type=service --all --no-pager --no-legend --plain', 20000);
  if (r.code !== 0 && !r.stdout) throw new Error(r.stderr.trim() || _t('No se pudo leer systemd'));
  const enabled = enabledCache.get(id)?.map || {};
  const out = [];
  for (const line of r.stdout.split('\n')) {
    const m = line.trim().match(/^(\S+\.service)\s+(\S+)\s+(\S+)\s+(\S+)\s*(.*)$/);
    if (!m || m[2] === 'not-found') continue;
    out.push({ unit: m[1], load: m[2], active: m[3], sub: m[4], description: m[5], enabled: enabled[m[1]] || '' });
  }
  return out;
}

// Estado de arranque (enabled/disabled/static). Es lento en el servidor y cambia poco: caché de 10 min.
async function serviceEnabled(id, force = false) {
  const c = enabledCache.get(id);
  if (c && !force && Date.now() - c.t < 10 * 60000) return c.map;
  if (c && c.pending) return c.pending;
  const pending = ssh.run(id, 'systemctl list-unit-files --type=service --no-pager --no-legend 2>/dev/null', 30000).then((r) => {
    const map = {};
    for (const line of r.stdout.split('\n')) {
      const m = line.trim().match(/^(\S+)\s+(\S+)/);
      if (m) map[m[1]] = m[2];
    }
    enabledCache.set(id, { t: Date.now(), map });
    return map;
  });
  enabledCache.set(id, { ...(c || { t: 0, map: {} }), pending });
  try { return await pending; } catch (e) { enabledCache.delete(id); throw e; }
}

// Estado de un solo servicio (para refrescar una fila tras una acción).
async function serviceState(id, unit) {
  if (!/^[\w@.\-:\\]+\.service$/.test(unit)) throw new Error(_t('Nombre de servicio no válido'));
  const r = await ssh.run(id, `systemctl show ${q(unit)} -p ActiveState -p SubState -p UnitFileState`);
  const v = {};
  for (const line of r.stdout.split('\n')) {
    const [k, ...rest] = line.split('=');
    if (k) v[k] = rest.join('=');
  }
  return { active: v.ActiveState, sub: v.SubState, enabled: v.UnitFileState || '' };
}

async function serviceAction(id, unit, action) {
  if (!/^[\w@.\-:\\]+\.service$/.test(unit)) throw new Error(_t('Nombre de servicio no válido'));
  if (!['start', 'stop', 'restart'].includes(action)) throw new Error(_t('Acción no válida'));
  const r = await priv(id, `systemctl ${action} ${q(unit)}`);
  if (r.code !== 0) throw new Error(r.stderr.trim() || `systemctl ${action} falló`);
}

// ---------- Docker ----------

function noDocker() {
  const e = new Error(_t('Docker no está instalado en este servidor'));
  e.code = 'NO_DOCKER';
  return e;
}

async function docker(id, args, timeout = 30000) {
  if (!dockerPriv.get(id)) {
    const r = await ssh.run(id, `docker ${args}`, timeout);
    if (r.code === 127 || /command not found|docker: not found/.test(r.stderr)) throw noDocker();
    if (!/permission denied/i.test(r.stderr)) return r;
    dockerPriv.set(id, true); // el usuario no está en el grupo docker: usar sudo
  }
  return priv(id, `docker ${args}`, timeout);
}

function parseJsonLines(text) {
  return text.split('\n').filter((l) => l.trim().startsWith('{')).map((l) => {
    try { return JSON.parse(l); } catch { return null; }
  }).filter(Boolean);
}

async function containers(id) {
  const ps = await docker(id, "ps -a --no-trunc --format '{{json .}}'");
  if (ps.code !== 0) throw new Error(ps.stderr.trim() || 'docker ps falló');
  const list = parseJsonLines(ps.stdout).map((c) => ({
    id: c.ID.slice(0, 12),
    name: c.Names,
    image: c.Image,
    state: c.State,
    status: c.Status,
    ports: c.Ports,
    created: c.RunningFor,
    compose: (c.Labels || '').match(/com\.docker\.compose\.project=([^,]+)/)?.[1] || '',
  }));
  list.sort((a, b) => (a.state === 'running' ? 0 : 1) - (b.state === 'running' ? 0 : 1) || a.name.localeCompare(b.name));
  return list;
}

// Uso de CPU/RAM por contenedor (docker stats tarda ~2 s: se pide aparte y se muestra al llegar).
async function containerStats(id) {
  const st = await docker(id, "stats --no-stream --format '{{json .}}'", 30000);
  const out = {};
  for (const s of parseJsonLines(st.stdout)) {
    out[s.ID.slice(0, 12)] = { cpu: parseFloat(s.CPUPerc), mem: s.MemUsage, memPerc: parseFloat(s.MemPerc) };
  }
  return out;
}

async function containerAction(id, cid, action) {
  if (!/^[a-zA-Z0-9][\w.\-]*$/.test(cid)) throw new Error(_t('Contenedor no válido'));
  if (!['start', 'stop', 'restart', 'pause', 'unpause', 'rm'].includes(action)) throw new Error(_t('Acción no válida'));
  const r = await docker(id, `${action} ${q(cid)}`, 60000);
  if (r.code !== 0) throw new Error(r.stderr.trim() || `docker ${action} falló`);
}

const okName = (s) => /^[a-zA-Z0-9][\w.\-:/@]*$/.test(String(s || ''));

// ¿Docker necesita sudo y qué versión de compose hay? (para terminales y tareas largas)
async function dockerMode(id) {
  if (!dockerPriv.has(id)) await docker(id, 'version --format x', 15000).catch(() => {});
  const r = await ssh.run(id, 'docker compose version >/dev/null 2>&1 && echo plugin || { command -v docker-compose >/dev/null 2>&1 && echo v1; }; true', 15000);
  let compose = r.stdout.trim() || null;
  if (!compose && dockerPriv.get(id)) {
    const p = await priv(id, 'sh -c ' + q('docker compose version >/dev/null 2>&1 && echo plugin || { command -v docker-compose >/dev/null 2>&1 && echo v1; }; true'), 15000).catch(() => ({ stdout: '' }));
    compose = p.stdout.trim() || null;
  }
  return { sudo: !!dockerPriv.get(id), compose };
}

// Detalles de un contenedor (solo lectura)
async function containerInspect(id, cid) {
  if (!okName(cid)) throw new Error(_t('Contenedor no válido'));
  const r = await docker(id, `inspect ${q(cid)}`, 30000);
  if (r.code !== 0) throw new Error(r.stderr.trim() || 'docker inspect falló');
  const x = JSON.parse(r.stdout)[0] || {};
  return {
    name: (x.Name || '').replace(/^\//, ''), image: x.Config?.Image, created: x.Created, started: x.State?.StartedAt, status: x.State?.Status,
    health: x.State?.Health?.Status || null, restarts: x.RestartCount || 0, restartPolicy: x.HostConfig?.RestartPolicy?.Name || 'no',
    cmd: [...(x.Config?.Entrypoint || []), ...(x.Config?.Cmd || [])].join(' '), workdir: x.Config?.WorkingDir || '',
    env: (x.Config?.Env || []).map((e) => { const i = e.indexOf('='); const k = e.slice(0, i); const v = e.slice(i + 1); return { k, v: /pass|secret|token|key|pwd/i.test(k) ? '••••••' : v }; }),
    mounts: (x.Mounts || []).map((m) => ({ type: m.Type, source: m.Name || m.Source, dest: m.Destination, rw: m.RW })),
    ports: Object.entries(x.NetworkSettings?.Ports || {}).map(([p, b]) => ({ port: p, host: (b || []).map((y) => `${y.HostIp || '0.0.0.0'}:${y.HostPort}`).join(', ') })),
    networks: Object.keys(x.NetworkSettings?.Networks || {}),
    compose: x.Config?.Labels?.['com.docker.compose.project'] || null,
  };
}

// Stacks de compose: se reconstruyen desde las etiquetas de los contenedores
async function stacks(id) {
  const fmt = '{{.ID}}\t{{.Label "com.docker.compose.project"}}\t{{.Label "com.docker.compose.project.working_dir"}}\t{{.Label "com.docker.compose.project.config_files"}}\t{{.Label "com.docker.compose.service"}}\t{{.State}}\t{{.Names}}\t{{.Image}}';
  const r = await docker(id, `ps -a --format ${q(fmt)}`, 30000);
  if (r.code !== 0) throw new Error(r.stderr.trim() || 'docker ps falló');
  const map = new Map();
  for (const line of r.stdout.split('\n')) {
    const [cid, project, wd, files, service, state, name, image] = line.split('\t');
    if (!project) continue;
    const s = map.get(project) || { project, workdir: wd, files: files ? files.split(',') : [], services: [] };
    s.services.push({ id: cid, service, state, name, image });
    map.set(project, s);
  }
  return [...map.values()].map((s) => ({ ...s, running: s.services.filter((x) => x.state === 'running').length })).sort((a, b) => a.project.localeCompare(b.project));
}

// Comando de compose para una acción (se ejecuta con salida en vivo desde la interfaz)
async function composeCommand(id, project, action) {
  const st = (await stacks(id)).find((s) => s.project === project);
  if (!st) throw new Error(_t('Ese stack ya no existe'));
  const mode = await dockerMode(id);
  if (!mode.compose) throw new Error(_t('Este servidor no tiene docker compose'));
  const bin = mode.compose === 'plugin' ? 'docker compose' : 'docker-compose';
  const files = st.files.map((f) => `-f ${q(f)}`).join(' ');
  const base = `cd ${q(st.workdir || '/')} && ${bin} -p ${q(project)} ${files}`;
  const cmds = { up: 'up -d', stop: 'stop', restart: 'restart', down: 'down', update: 'pull && ' + base + ' up -d --remove-orphans', ps: 'ps' };
  if (!cmds[action]) throw new Error(_t('Acción no válida'));
  return { command: `${base} ${cmds[action]}`, sudo: mode.sudo, workdir: st.workdir, files: st.files };
}

async function images(id) {
  const r = await docker(id, "images --no-trunc --format '{{json .}}'", 30000);
  if (r.code !== 0) throw new Error(r.stderr.trim() || 'docker images falló');
  const used = await docker(id, "ps -a -q | xargs -r docker inspect --format '{{.Image}}' 2>/dev/null; true", 30000).catch(() => ({ stdout: '' }));
  // el «xargs docker» de arriba no pasa por sudo: si hace falta, se pide aparte
  let usedIds = new Set(used.stdout.split('\n').map((x) => x.trim()).filter(Boolean));
  if (!usedIds.size && dockerPriv.get(id)) {
    const ids = (await docker(id, 'ps -a -q', 20000)).stdout.split('\n').filter(Boolean);
    if (ids.length) usedIds = new Set((await docker(id, `inspect --format '{{.Image}}' ${ids.map(q).join(' ')}`, 30000)).stdout.split('\n').map((x) => x.trim()).filter(Boolean));
  }
  return parseJsonLines(r.stdout).map((x) => ({ id: x.ID, short: x.ID.replace(/^sha256:/, '').slice(0, 12), repo: x.Repository, tag: x.Tag, size: x.Size, created: x.CreatedSince, used: usedIds.has(x.ID) }));
}

async function volumes(id) {
  const r = await docker(id, "volume ls --format '{{json .}}'", 30000);
  if (r.code !== 0) throw new Error(r.stderr.trim() || 'docker volume ls falló');
  const ids = (await docker(id, 'ps -a -q', 20000)).stdout.split('\n').filter(Boolean);
  const usedBy = {};
  if (ids.length) {
    const m = await docker(id, `inspect --format '{{.Name}}|{{range .Mounts}}{{.Name}} {{end}}' ${ids.map(q).join(' ')}`, 30000);
    for (const line of m.stdout.split('\n')) {
      const [cname, vols] = line.split('|');
      for (const v of (vols || '').split(' ').filter(Boolean)) (usedBy[v] = usedBy[v] || []).push(cname.replace(/^\//, ''));
    }
  }
  return parseJsonLines(r.stdout).map((v) => ({ name: v.Name, driver: v.Driver, usedBy: usedBy[v.Name] || [], compose: (v.Labels || '').match(/com\.docker\.compose\.project=([^,]+)/)?.[1] || '' }));
}

// Espacio que ocupa Docker y cuánto se puede recuperar
async function dockerDf(id) {
  const r = await docker(id, "system df --format '{{json .}}'", 60000);
  if (r.code !== 0) throw new Error(r.stderr.trim() || 'docker system df falló');
  return parseJsonLines(r.stdout).map((x) => ({ type: x.Type, total: Number(x.TotalCount) || 0, active: Number(x.Active) || 0, size: x.Size, reclaimable: x.Reclaimable }));
}

async function dockerRemove(id, kind, target, force = false) {
  if (!okName(target.replace(/^sha256:/, ''))) throw new Error(_t('Nombre no válido'));
  const cmd = kind === 'image' ? `rmi ${force ? '-f ' : ''}${q(target)}` : kind === 'volume' ? `volume rm ${q(target)}` : null;
  if (!cmd) throw new Error(_t('Acción no válida'));
  const r = await docker(id, cmd, 120000);
  if (r.code !== 0) throw new Error(r.stderr.trim().replace(/^Error response from daemon: /, '') || _t('No se pudo borrar'));
}

// Limpieza: devuelve el comando (se ejecuta con salida en vivo)
async function pruneCommand(id, what) {
  const mode = await dockerMode(id);
  const parts = { containers: 'docker container prune -f', images: 'docker image prune -a -f', volumes: '(docker volume prune -a -f 2>/dev/null || docker volume prune -f)', networks: 'docker network prune -f', cache: 'docker builder prune -f' };
  const cmds = (what || []).filter((w) => parts[w]).map((w) => parts[w]);
  if (!cmds.length) throw new Error(_t('Elige qué limpiar'));
  return { command: cmds.join(' && ') + ' && docker system df', sudo: mode.sudo };
}

// ---------- Resumen para la vista general ----------

// Servicios con fallos, reinicio pendiente y estado de Docker. Ligero: se llama cada ~15 s.
async function summary(id) {
  const fmt = "ps -a --format '{{.State}}|{{.Status}}|{{.Names}}'";
  // Un solo viaje: servicios con fallos + reinicio pendiente + docker ps (si no hace falta sudo).
  const r = await ssh.run(id,
    "systemctl list-units --type=service --state=failed --no-legend --plain 2>/dev/null | awk '{print $1}'; " +
    'echo @@PANEL@@; [ -f /var/run/reboot-required ] && echo yes; echo @@PANEL@@; ' +
    // Última modificación del registro de paquetes: si cambia, alguien hizo apt upgrade/update.
    'stat -c %Y /var/lib/dpkg/status /var/lib/apt/lists 2>/dev/null | sort -n | tail -1; echo @@PANEL@@; ' +
    `if command -v docker >/dev/null 2>&1; then echo yes; echo @@PANEL@@; ${dockerPriv.get(id) ? '' : `docker ${fmt} 2>&1`}; fi`, 15000);
  const [failedOut, rebootOut, stampOut = '', hasDocker = '', psOut = ''] = r.stdout.split('@@PANEL@@');
  const out = {
    t: Date.now(),
    failed: failedOut.split('\n').map((x) => x.trim()).filter((x) => x.endsWith('.service')),
    reboot: rebootOut.trim() === 'yes',
    pkgStamp: Number(stampOut.trim()) || null,
    docker: { installed: hasDocker.trim() === 'yes', perm: true, running: 0, total: 0, problems: [] },
  };
  if (!out.docker.installed) return out;

  let ps = psOut;
  if (/permission denied/i.test(ps)) dockerPriv.set(id, true);
  if (dockerPriv.get(id)) {
    try {
      // Con sudo solo si no hace falta preguntar (NOPASSWD o contraseña ya dada): nunca molesta.
      const { prefix, stdin } = await privParts(id);
      const pr = stdin ? await ssh.exec(id, prefix + `docker ${fmt}`, 15000, stdin) : await ssh.run(id, prefix + `docker ${fmt}`, 15000);
      ps = pr.stdout;
    } catch (err) {
      if (err.code === 'NEED_SUDO') {
        out.docker.perm = false;
        return out;
      }
      throw err;
    }
  }
  for (const line of ps.split('\n')) {
    const [state, status, name] = line.split('|');
    if (!name) continue;
    out.docker.total++;
    if (state === 'running') out.docker.running++;
    if (state === 'restarting' || state === 'dead' || /unhealthy/.test(status)) {
      out.docker.problems.push({ name, state: /unhealthy/.test(status) ? 'unhealthy' : state });
    }
  }
  return out;
}

// Actualizaciones de paquetes (Ubuntu). Más lento: se llama cada 30 min.
async function updates(id) {
  const r = await ssh.run(id,
    'if [ -x /usr/lib/update-notifier/apt-check ]; then /usr/lib/update-notifier/apt-check 2>&1; ' +
    "else echo \"$(apt list --upgradable 2>/dev/null | grep -c upgradable);-1\"; fi", 60000);
  const m = r.stdout.trim().split('\n').pop().match(/^(\d+);(-?\d+)/);
  if (!m) return null;
  return { t: Date.now(), total: Number(m[1]), security: Number(m[2]) };
}

// ---------- Procesos ----------

// Lista completa (máx. 3000). El nombre sale del comando (comm se corta y puede tener espacios).
async function processes(id) {
  const r = await ssh.run(id, 'ps -eo pid=,ppid=,user:32=,pcpu=,pmem=,rss=,etimes=,stat=,nlwp=,args= 2>/dev/null | head -n 3000', 20000);
  if (r.code !== 0 && !r.stdout) throw new Error(r.stderr.trim() || _t('No se pudo leer la lista de procesos'));
  const list = [];
  for (const line of r.stdout.split('\n')) {
    const m = line.match(/^\s*(\d+)\s+(\d+)\s+(\S+)\s+([\d.]+)\s+([\d.]+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\d+)\s+(.*)$/);
    if (!m) continue;
    const args = m[10];
    const kernel = /^\[.*\]$/.test(args);
    const first = kernel ? args.slice(1, -1) : args.split(' ')[0];
    list.push({
      pid: Number(m[1]), ppid: Number(m[2]), user: m[3], cpu: Number(m[4]), mem: Number(m[5]), rss: Number(m[6]) * 1024,
      secs: Number(m[7]), stat: m[8], threads: Number(m[9]), args, kernel,
      name: kernel ? first : first.split('/').pop().replace(/:$/, ''),
    });
  }
  return { t: Date.now(), list };
}

const SIGNALS = ['TERM', 'KILL', 'HUP', 'INT', 'STOP', 'CONT'];
// Envía una señal; si el proceso es de otro usuario, con sudo.
async function signalProcess(id, pid, sig) {
  if (!SIGNALS.includes(sig) || !Number.isInteger(pid) || pid < 2) throw new Error(_t('Señal o proceso no válido'));
  const cmd = `kill -s ${sig} ${pid}`;
  let r = await ssh.run(id, cmd + ' 2>&1');
  if (r.code !== 0 && /not permitted|permiso/i.test(r.stdout)) r = await priv(id, cmd + ' 2>&1');
  if (r.code !== 0) {
    if (/No such process|no existe/i.test(r.stdout)) throw new Error(_t('El proceso {0} ya no existe', pid));
    throw new Error(r.stdout.trim() || r.stderr.trim() || _t('No se pudo enviar la señal'));
  }
}

// ---------- Puertos que escuchan ----------
// TCP y UDP en escucha. Con privilegios (si los hay sin preguntar) se ve también qué programa es.
async function listeningPorts(id, { udp = false } = {}) {
  const { prefix, stdin } = await privParts(id, true);
  const cmd = `${prefix}ss -H -ln${udp ? 'tu' : 't'}p 2>/dev/null || ss -H -ln${udp ? 'tu' : 't'} 2>/dev/null`;
  const r = stdin ? await ssh.exec(id, cmd, 15000, stdin) : await ssh.run(id, cmd, 15000);
  const out = [];
  const seen = new Set();
  for (const line of r.stdout.split('\n')) {
    const f = line.trim().split(/\s+/);
    if (f.length < 4) continue;
    // con -tu la primera columna es el protocolo
    const proto = /^(tcp|udp)$/.test(f[0]) ? f.shift() : 'tcp';
    const local = f[3];
    const m = local && local.match(/^(.*):(\d+|\*)$/);
    if (!m || m[2] === '*') continue;
    const addr = m[1].replace(/^\[|\]$/g, '').replace(/%.*$/, '');
    const port = Number(m[2]);
    const procM = line.match(/users:\(\("([^"]+)",pid=(\d+)/);
    const key = `${proto}:${addr}:${port}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const loopback = /^(127\.|::1$|localhost)/.test(addr);
    out.push({ proto, addr, port, process: procM?.[1] || null, pid: procM ? Number(procM[2]) : null, public: !loopback, loopback });
  }
  return out.sort((a, b) => a.port - b.port || a.proto.localeCompare(b.proto));
}

// ---------- Tareas programadas (cron y timers de systemd) ----------
const SCHED_USER = [
  'echo @@user; id -un',
  'echo @@tz; date +%z',
  'echo @@crontab; crontab -l 2>&1',
  'echo @@etc; cat /etc/crontab 2>/dev/null',
  'for f in /etc/cron.d/*; do [ -f "$f" ] && { echo "@@crond $(basename "$f")"; cat "$f"; }; done',
  'echo @@periodic; for d in hourly daily weekly monthly; do for f in /etc/cron.$d/*; do [ -f "$f" ] && echo "$d $(basename "$f")"; done; done',
  'echo @@timers; T=$(systemctl list-units --type=timer --all --plain --no-legend 2>/dev/null | awk \'{print $1}\'); ' +
    '[ -n "$T" ] && { systemctl show --timestamp=unix -p Id -p Description -p NextElapseUSecRealtime -p LastTriggerUSec -p Unit -p ActiveState -p UnitFileState $T 2>/dev/null ' +
    '|| systemctl show -p Id -p Description -p NextElapseUSecRealtime -p LastTriggerUSec -p Unit -p ActiveState -p UnitFileState $T; }',
].join('; ');
const SCHED_ROOT = 'for f in /var/spool/cron/crontabs/*; do [ -f "$f" ] && { echo "@@spool $(basename "$f")"; cat "$f"; }; done';

function parseStamp(v) {
  if (!v || v === 'n/a' || v === '0') return null;
  const u = /^@(\d+)$/.exec(v);
  if (u) return Number(u[1]) * 1000;
  const m = /(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})(?: (\S+))?/.exec(v);
  if (!m) return null;
  return Date.parse(`${m[1]}T${m[2]}${m[3] === 'UTC' ? 'Z' : ''}`) || null;
}

// Una línea de cron → { schedule, user, command } (o null si es comentario o variable)
function cronLine(line, system) {
  const l = line.trim();
  if (!l || l.startsWith('#') || /^[A-Za-z_][A-Za-z0-9_]*\s*=/.test(l)) return null;
  let m = l.match(/^(@\w+)\s+(.*)$/);
  if (m) {
    const rest = m[2];
    if (system) { const u = rest.match(/^(\S+)\s+(.*)$/); return u ? { schedule: m[1], user: u[1], command: u[2] } : null; }
    return { schedule: m[1], user: null, command: rest };
  }
  const f = l.split(/\s+/);
  if (f.length < (system ? 7 : 6)) return null;
  return { schedule: f.slice(0, 5).join(' '), user: system ? f[5] : null, command: f.slice(system ? 6 : 5).join(' ') };
}

async function scheduled(id) {
  const r = await ssh.run(id, SCHED_USER, 30000);
  const sec = {};
  let cur = null;
  const push = (k) => { cur = k; sec[cur] = sec[cur] || []; };
  for (const line of r.stdout.split('\n')) {
    const m = /^@@(\w+)(?: (.+))?$/.exec(line);
    if (m) { push(m[1] + (m[2] ? ':' + m[2] : '')); continue; }
    if (cur) sec[cur].push(line);
  }
  const me = (sec.user || [])[0] || '';
  const tz = /^([+-])(\d{2})(\d{2})$/.exec(((sec.tz || [])[0] || '').trim());
  const out = { user: me, tzOffset: tz ? (tz[1] === '-' ? -1 : 1) * (Number(tz[2]) * 60 + Number(tz[3])) : 0, jobs: [], timers: [], periodic: [], crontab: null, rootRead: false, root: null };
  const tab = (sec.crontab || []).join('\n');
  out.noCron = /crontab: (command )?not found|crontab: orden no encontrada/i.test(tab);
  out.crontab = /no crontab for/i.test(tab) || out.noCron ? '' : tab.trim() ? tab + '\n' : '';
  if (!out.noCron) for (const l of (sec.crontab || [])) { const j = cronLine(l, false); if (j) out.jobs.push({ ...j, user: me, source: 'mine' }); }
  for (const l of (sec.etc || [])) { const j = cronLine(l, true); if (j && !/cron\.(hourly|daily|weekly|monthly)|run-parts/.test(j.command)) out.jobs.push({ ...j, source: '/etc/crontab' }); }
  for (const [k, lines] of Object.entries(sec)) {
    if (!k.startsWith('crond:')) continue;
    for (const l of lines) { const j = cronLine(l, true); if (j) out.jobs.push({ ...j, source: '/etc/cron.d/' + k.slice(6) }); }
  }
  for (const l of sec.periodic || []) { const [when, name] = l.trim().split(' '); if (name) out.periodic.push({ when, name }); }
  // timers: bloques separados por línea vacía
  let t = {};
  const flush = () => { if (t.Id) out.timers.push({ id: t.Id, description: t.Description || '', unit: t.Unit || t.Id.replace(/\.timer$/, '.service'),
    next: parseStamp(t.NextElapseUSecRealtime), last: parseStamp(t.LastTriggerUSec), active: t.ActiveState, enabled: t.UnitFileState }); t = {}; };
  for (const l of sec.timers || []) {
    if (!l.trim()) { flush(); continue; }
    const i = l.indexOf('=');
    if (i > 0) t[l.slice(0, i)] = l.slice(i + 1);
  }
  flush();
  out.timers.sort((a, b) => (a.next || Infinity) - (b.next || Infinity));
  // crontabs de otros usuarios (root incluido): solo con privilegios ya disponibles, sin preguntar
  try {
    const { prefix, stdin } = await privParts(id, true);
    if (prefix || me === 'root') {
      const rr = stdin ? await ssh.exec(id, `${prefix}sh -c ${q(SCHED_ROOT)}`, 20000, stdin) : await ssh.run(id, `${prefix}sh -c ${q(SCHED_ROOT)}`, 20000);
      let who = null;
      const roots = [];
      for (const line of rr.stdout.split('\n')) {
        const m = /^@@spool (.+)$/.exec(line);
        if (m) { who = m[1]; continue; }
        if (who === 'root') roots.push(line);
        if (!who || who === me) continue;
        const j = cronLine(line, false);
        if (j) out.jobs.push({ ...j, user: who, source: who === 'root' ? 'root' : 'user' });
      }
      out.rootRead = true;
      out.root = roots.join('\n').replace(/^# DO NOT EDIT[\s\S]*?\n(?=[^#])/m, '');
    }
  } catch { /* sin privilegios: solo lo visible */ }
  return out;
}

// Guarda el crontab del usuario (o el de root, con sudo). crontab valida el contenido antes de instalarlo.
async function saveCrontab(id, text, asRoot = false) {
  const body = String(text || '').replace(/\r/g, '');
  const content = body.endsWith('\n') || !body ? body : body + '\n';
  let r;
  if (asRoot) {
    const { prefix, stdin } = await privParts(id);
    r = await ssh.exec(id, `${prefix}crontab -u root -`, 20000, (stdin || '') + content);
    if (stdin && /incorrect password|Sorry, try again/i.test(r.stderr)) { sudoPw.delete(id); throw needSudo(_t('Contraseña de sudo incorrecta')); }
  } else {
    r = await ssh.exec(id, content.trim() ? 'crontab -' : 'crontab -r 2>/dev/null; true', 20000, content);
  }
  const msg = (r.stderr || r.stdout).trim();
  if (/crontab: (command )?not found/i.test(msg)) throw new Error(_t('cron no está instalado en este servidor (paquete «cron»)'));
  if (r.code !== 0) throw new Error(_t('El servidor no aceptó el crontab: {0}', msg.split('\n').slice(-2).join(' ')));
}

// ---------- Usuarios del servidor (cuentas, grupos, administradores y claves SSH) ----------
const crypto = require('crypto');
const USER_RE = /^[a-z_][a-z0-9_-]{0,31}$/;
const HUMAN = "$3==0 || ($3>=1000 && $3<60000) || ($3>=500 && $3<60000 && $7 !~ /(nologin|false)$/)";
const USERS_SCRIPT = [
  'echo @@passwd; getent passwd',
  'echo @@group; getent group',
  "echo @@shells; grep -v '^#' /etc/shells 2>/dev/null",
  `echo @@status; for u in $(getent passwd | awk -F: '${HUMAN} {print $1}'); do passwd -S "$u" 2>/dev/null; done`,
  'echo @@shadow; getent shadow 2>/dev/null | cut -d: -f1,2,3,8',
  'echo @@last; last -w -F 2>/dev/null | head -n 400',
  `getent passwd | awk -F: '${HUMAN} {print $1":"$6}' | while IFS=: read u h; do echo "@@keys $u"; cat "$h/.ssh/authorized_keys" 2>/dev/null; done`,
  'echo @@sudoers; grep -hE "^[^#].*ALL" /etc/sudoers /etc/sudoers.d/* 2>/dev/null',
].join('; ');

function keyInfo(line) {
  const parts = line.trim().split(/\s+/);
  const i = parts.findIndex((p) => /^(ssh-(rsa|ed25519|dss)|ecdsa-sha2-\S+|sk-\S+)$/.test(p));
  if (i < 0 || !parts[i + 1]) return null;
  let fp = '';
  try { fp = 'SHA256:' + crypto.createHash('sha256').update(Buffer.from(parts[i + 1], 'base64')).digest('base64').replace(/=+$/, ''); } catch { /* clave rara */ }
  return { line: line.trim(), type: parts[i].replace(/^ssh-/, '').replace(/^ecdsa-sha2-nistp\d+$/, 'ecdsa'), fingerprint: fp, comment: parts.slice(i + 2).join(' '), options: i > 0 ? parts.slice(0, i).join(' ') : '' };
}

async function usersInfo(id) {
  const login = store.getServer(id).ssh.username;
  const { prefix, stdin } = await privParts(id, true);
  const cmd = `${prefix}sh -c ${q(USERS_SCRIPT)}`;
  const r = stdin ? await ssh.exec(id, cmd, 30000, stdin) : await ssh.run(id, cmd, 30000);
  const sec = {};
  let cur = null;
  for (const line of r.stdout.split('\n')) {
    const m = /^@@(\w+)(?: (.+))?$/.exec(line);
    if (m) { cur = m[2] ? `${m[1]}:${m[2]}` : m[1]; sec[cur] = []; continue; }
    if (cur && line.trim()) sec[cur].push(line);
  }
  const groups = (sec.group || []).map((l) => { const [name, , gid, members] = l.split(':'); return { name, gid: Number(gid), members: (members || '').split(',').filter(Boolean) }; });
  const gidName = Object.fromEntries(groups.map((g) => [g.gid, g.name]));
  const adminGroups = groups.filter((g) => ['sudo', 'admin', 'wheel'].includes(g.name)).map((g) => g.name);
  const status = {};
  for (const l of sec.status || []) { const [u, st, changed] = l.trim().split(/\s+/); status[u] = { state: st, changed: changed || '' }; }
  // /etc/shadow (con sudo): contraseña, cambio obligado y caducidad de la cuenta
  const shadow = {};
  const today = Math.floor(Date.now() / 86400000);
  for (const l of sec.shadow || []) {
    const [u, pw = '', lastchg = '', expire = ''] = l.split(':');
    shadow[u] = { password: !!pw && !/^[!*]/.test(pw), mustChange: lastchg === '0', locked: expire !== '' && Number(expire) <= today };
  }
  const lastLogin = {};
  for (const l of sec.last || []) {
    const m = l.match(/^(\S+)\s+\S+\s+(\S+)\s+(\w{3} \w{3}\s+\d+ \d\d:\d\d:\d\d \d{4})/);
    if (m && !lastLogin[m[1]] && !['reboot', 'wtmp'].includes(m[1])) lastLogin[m[1]] = { at: Date.parse(m[3]) || null, from: m[2] };
  }
  const sudoRules = sec.sudoers || [];
  const users = (sec.passwd || []).map((l) => {
    const [name, , uid, gid, gecos, home, shell] = l.split(':');
    return { name, uid: Number(uid), gid: Number(gid), fullName: (gecos || '').split(',')[0], home, shell };
  }).map((u) => {
    const human = u.uid === 0 || (u.uid >= 1000 && u.uid < 60000) || (u.uid >= 500 && u.uid < 60000 && !/(nologin|false)$/.test(u.shell));
    const ug = groups.filter((g) => g.members.includes(u.name)).map((g) => g.name);
    if (gidName[u.gid] && !ug.includes(gidName[u.gid])) ug.unshift(gidName[u.gid]);
    const rawKeys = sec[`keys:${u.name}`];
    return {
      ...u, human, me: u.name === login, groups: ug,
      admin: u.uid === 0 || ug.some((g) => adminGroups.includes(g)) || sudoRules.some((r2) => new RegExp(`^${u.name}\\s`).test(r2)),
      // locked: cuenta caducada (no entra ni con clave) · password: tiene contraseña usable · mustChange: debe cambiarla al entrar
      locked: shadow[u.name] ? shadow[u.name].locked : null,
      password: shadow[u.name] ? shadow[u.name].password : status[u.name] ? status[u.name].state === 'P' : null,
      mustChange: shadow[u.name]?.mustChange || false,
      last: lastLogin[u.name] || null,
      keys: rawKeys ? rawKeys.filter((x) => !x.trim().startsWith('#')).map(keyInfo).filter(Boolean) : null,
    };
  });
  return {
    login, privileged: !!prefix || login === 'root', users, groups: groups.filter((g) => g.gid >= 1000 && g.gid < 60000 || ['sudo', 'admin', 'wheel', 'docker', 'adm', 'www-data', 'systemd-journal'].includes(g.name)),
    adminGroup: adminGroups.includes('sudo') ? 'sudo' : adminGroups[0] || 'sudo', shells: (sec.shells || []).map((x) => x.trim()).filter(Boolean),
  };
}

// Cambios en usuarios. Siempre con privilegios. extraStdin: datos para chpasswd (van detrás de la contraseña de sudo).
async function userCmd(id, script, args, extraStdin = '') {
  const { prefix, stdin } = await privParts(id);
  const cmd = `${prefix}sh -c ${q(script)} sh ${args.map(q).join(' ')}`;
  const input = (stdin || '') + extraStdin;
  const r = input ? await ssh.exec(id, cmd, 60000, input) : await ssh.run(id, cmd, 60000);
  if (stdin && /incorrect password|Sorry, try again/i.test(r.stderr)) { sudoPw.delete(id); throw needSudo(_t('Contraseña de sudo incorrecta')); }
  if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim().split('\n').pop().replace(/^\w+: /, '') || _t('El servidor rechazó el cambio'));
  return r;
}

const KEY_LINE = /^(ssh-(rsa|ed25519|dss)|ecdsa-sha2-[\w-]+|sk-[\w@.-]+) [A-Za-z0-9+/=]+( [^\n]*)?$/;
const ADD_KEY = 'h=$(getent passwd "$1" | cut -d: -f6); [ -n "$h" ] || exit 9; g=$(id -gn "$1"); mkdir -p "$h/.ssh"; f="$h/.ssh/authorized_keys"; touch "$f"; grep -qxF -- "$2" "$f" || printf "%s\\n" "$2" >> "$f"; chown "$1:$g" "$h/.ssh" "$f"; chmod 700 "$h/.ssh"; chmod 600 "$f"';

async function userAction(id, action, p = {}) {
  const login = store.getServer(id).ssh.username;
  const name = String(p.name || '');
  if (action !== 'createGroup' && !USER_RE.test(name)) throw new Error(_t('Nombre de usuario no válido'));
  const guardSelf = (rootMsg, selfMsg) => {
    if (name === 'root') throw new Error(rootMsg);
    if (name === login) throw new Error(selfMsg);
  };
  const adminGroup = 'g=$(getent group sudo >/dev/null && echo sudo || echo wheel)';
  switch (action) {
    case 'create': {
      const shell = p.shell || '/bin/bash';
      if (!/^\/[\w/.-]+$/.test(shell)) throw new Error(_t('Shell no válida'));
      const full = String(p.fullName || '').replace(/[:\n,]/g, ' ').slice(0, 80);
      await userCmd(id, 'useradd -m -s "$2" -c "$3" -- "$1"', [name, shell, full]);
      if (p.admin) await userCmd(id, `${adminGroup}; usermod -aG "$g" -- "$1"`, [name]);
      if (p.password) await userCmd(id, 'chpasswd', [], `${name}:${p.password}\n`);
      if (p.forceChange && p.password) await userCmd(id, 'chage -d 0 -- "$1"', [name]);
      if (p.key) { if (!KEY_LINE.test(p.key.trim())) throw new Error(_t('Usuario creado, pero la clave pública no es válida')); await userCmd(id, ADD_KEY, [name, p.key.trim()]); }
      return;
    }
    case 'delete':
      guardSelf(_t('Por seguridad, RaxoShell no borra la cuenta root'), _t('No puedes borrar el usuario con el que estás conectado ({0})', login));
      await userCmd(id, `pkill -KILL -u "$1" 2>/dev/null; sleep 1; userdel ${p.removeHome ? '-r ' : ''}-- "$1" 2>&1 | grep -v "mail spool" >&2; getent passwd "$1" >/dev/null && exit 1 || exit 0`, [name]);
      return;
    case 'lock':
      guardSelf(_t('Por seguridad, RaxoShell no bloquea la cuenta root'), _t('No puedes bloquear el usuario con el que estás conectado ({0})', login));
      // -L bloquea la contraseña y -e 1 caduca la cuenta: así tampoco entra con clave SSH
      await userCmd(id, 'usermod -L -e 1 -- "$1"', [name]);
      return;
    case 'unlock':
      await userCmd(id, 'usermod -U -e "" -- "$1" 2>/dev/null || usermod -e "" -- "$1"', [name]);
      return;
    case 'password':
      if (!p.password || String(p.password).length < 6) throw new Error(_t('La contraseña es demasiado corta'));
      await userCmd(id, 'chpasswd', [], `${name}:${p.password}\n`);
      if (p.forceChange) await userCmd(id, 'chage -d 0 -- "$1"', [name]);
      return;
    case 'forceChange':
      await userCmd(id, 'chage -d 0 -- "$1"', [name]);
      return;
    case 'shell':
      if (!/^\/[\w/.-]+$/.test(p.shell || '')) throw new Error(_t('Shell no válida'));
      await userCmd(id, 'grep -qxF -- "$2" /etc/shells || [ "$2" = /usr/sbin/nologin ] || exit 7; usermod -s "$2" -- "$1"', [name, p.shell]);
      return;
    case 'admin':
      if (!p.on) guardSelf(_t('root siempre es administrador'), _t('No puedes quitarte los permisos de administrador a ti mismo ({0})', login));
      await userCmd(id, p.on ? `${adminGroup}; usermod -aG "$g" -- "$1"` : `${adminGroup}; gpasswd -d "$1" "$g" >/dev/null`, [name]);
      return;
    case 'groups': {
      for (const g of [...(p.add || []), ...(p.remove || [])]) if (!USER_RE.test(g)) throw new Error(_t('Grupo no válido: {0}', g));
      if ((p.remove || []).some((g) => ['sudo', 'admin', 'wheel'].includes(g)) && name === login) throw new Error(_t('No puedes quitarte a ti mismo del grupo de administradores'));
      for (const g of p.add || []) await userCmd(id, 'gpasswd -a "$1" "$2" >/dev/null', [name, g]);
      for (const g of p.remove || []) await userCmd(id, 'gpasswd -d "$1" "$2" >/dev/null', [name, g]);
      return;
    }
    case 'createGroup':
      if (!USER_RE.test(String(p.group || ''))) throw new Error(_t('Nombre de grupo no válido'));
      await userCmd(id, 'groupadd -- "$1"', [p.group]);
      return;
    case 'addKey': {
      const k = String(p.key || '').trim();
      if (!KEY_LINE.test(k)) throw new Error(_t('Eso no parece una clave pública SSH (empieza por ssh-ed25519, ssh-rsa…)'));
      await userCmd(id, ADD_KEY, [name, k]);
      return;
    }
    case 'removeKey': {
      const k = String(p.key || '').trim();
      if (!k) throw new Error(_t('Clave no válida'));
      await userCmd(id, 'h=$(getent passwd "$1" | cut -d: -f6); f="$h/.ssh/authorized_keys"; [ -f "$f" ] || exit 0; t=$(mktemp); grep -vxF -- "$2" "$f" > "$t"; cat "$t" > "$f"; rm -f "$t"', [name, k]);
      return;
    }
    default: throw new Error(_t('Acción no válida'));
  }
}

// ---------- Seguridad (solo lectura) ----------
// Un único script con secciones. Con privilegios si los hay (o si se pide); sin ellos, lo que se pueda ver.
const SECURITY_SCRIPT = [
  "echo @@ports; ss -H -ltnup 2>/dev/null || ss -H -ltnu 2>/dev/null",
  "echo @@ufw; if command -v ufw >/dev/null 2>&1; then ufw status verbose 2>&1; else echo __noufw; fi",
  "echo @@iptables; iptables -S INPUT 2>/dev/null | grep -cE '^-A INPUT .*-j (DROP|REJECT)|^-P INPUT (DROP|REJECT)' ; nft list chain inet filter input 2>/dev/null | grep -cE '\\b(drop|reject)\\b'",
  "echo @@sshd; sshd -T 2>/dev/null | grep -iE '^(port|permitrootlogin|passwordauthentication|pubkeyauthentication|kbdinteractiveauthentication|maxauthtries|x11forwarding|permitemptypasswords) ' || { echo __file; cat /etc/ssh/sshd_config /etc/ssh/sshd_config.d/*.conf 2>/dev/null | grep -iE '^[[:space:]]*(port|permitrootlogin|passwordauthentication|pubkeyauthentication|kbdinteractiveauthentication|maxauthtries|x11forwarding|permitemptypasswords)[[:space:]]'; }",
  "echo @@fails; J=$(journalctl -q --no-pager -u ssh -u sshd --since '-24h' 2>&1); echo \"$J\" | grep -q 'insufficient permissions\\|not seeing messages' && echo __noperm; echo \"$J\" | grep -E 'Failed password|Invalid user|authentication failure|maximum authentication attempts' | grep -oE 'from [0-9a-fA-F:.]+' | awk '{print $2}' | sort | uniq -c | sort -rn | head -12",
  "echo @@f2b; if command -v fail2ban-client >/dev/null 2>&1; then systemctl is-active fail2ban 2>/dev/null; fail2ban-client status sshd 2>/dev/null | grep -E 'Currently banned|Total banned'; else echo __none; fi",
  "echo @@unattended; apt-config dump 2>/dev/null | grep -E '^APT::Periodic::Unattended-Upgrade '; systemctl is-enabled unattended-upgrades 2>/dev/null",
  "echo @@reboot; [ -f /var/run/reboot-required ] && echo yes || echo no",
  "echo @@users; getent passwd | awk -F: '$3==0 || ($3>=500 && $3<60000 && $7 !~ /(nologin|false|sync|halt|shutdown)$/) {print $1\":\"$3\":\"$7}'",
  "echo @@sudoers; getent group sudo admin wheel 2>/dev/null | cut -d: -f1,4",
  "echo @@last; last -n 10 -w -i 2>/dev/null | grep -vE '^(wtmp|$)' | head -10",
  "echo @@whoami; id -u",
].join('; ');

// Puertos que no deberían estar abiertos a Internet (bases de datos, cachés, Docker…)
const RISKY_PORTS = { 3306: 'MySQL', 5432: 'PostgreSQL', 6379: 'Redis', 27017: 'MongoDB', 9200: 'Elasticsearch', 11211: 'Memcached',
  2375: _t('API de Docker sin cifrar'), 2376: _t('API de Docker'), 5984: 'CouchDB', 8086: 'InfluxDB', 9000: _t('Portainer/PHP-FPM'), 15672: _t('RabbitMQ (panel)'), 25: 'SMTP' };

async function security(id, { strict = false } = {}) {
  const { prefix, stdin } = await privParts(id, !strict);
  const cmd = `${prefix}sh -c ${q(SECURITY_SCRIPT)}`;
  const r = stdin ? await ssh.exec(id, cmd, 60000, stdin) : await ssh.run(id, cmd, 60000);
  if (stdin && /incorrect password|Sorry, try again/i.test(r.stderr)) { sudoPw.delete(id); throw needSudo(_t('Contraseña de sudo incorrecta')); }
  const sec = {};
  let cur = null;
  for (const line of r.stdout.split('\n')) {
    const m = /^@@(\w+)$/.exec(line.trim());
    if (m) { cur = m[1]; sec[cur] = []; continue; }
    if (cur && line.trim()) sec[cur].push(line);
  }
  const asRoot = (sec.whoami || [])[0] === '0';
  const out = { t: Date.now(), privileged: asRoot, checks: [], ports: [], fails: { total: 0, ips: [], visible: true }, users: [], sudoers: [], last: [], ssh: {} };
  const add = (level, title, detail, fix) => out.checks.push({ level, title, detail, fix: fix || null });

  // Puertos
  for (const line of sec.ports || []) {
    const f = line.trim().split(/\s+/);
    const proto = /^(tcp|udp)$/.test(f[0]) ? f.shift() : 'tcp';
    const m = f[3] && f[3].match(/^(.*):(\d+)$/);
    if (!m) continue;
    const addr = m[1].replace(/^\[|\]$/g, '').replace(/%.*$/, '');
    const port = Number(m[2]);
    const p = line.match(/users:\(\("([^"]+)"/);
    const loopback = /^(127\.|::1$|localhost)/.test(addr);
    if (out.ports.some((x) => x.proto === proto && x.port === port && x.public === !loopback)) continue;
    out.ports.push({ proto, addr, port, process: p?.[1] || null, public: !loopback });
  }
  out.ports.sort((a, b) => b.public - a.public || a.port - b.port);
  const pub = out.ports.filter((p) => p.public);
  const risky = pub.filter((p) => RISKY_PORTS[p.port] && p.proto === 'tcp');

  // Firewall
  const ufw = (sec.ufw || []).join('\n');
  const ipt = (sec.iptables || []).map(Number);
  let fwActive = null;
  if (/__noufw/.test(ufw)) {
    const rules = (ipt[0] || 0) + (ipt[1] || 0);
    fwActive = rules > 0 ? true : asRoot ? false : null;
    if (fwActive) add('ok', _t('Firewall con reglas (iptables/nftables)'), _t('No hay ufw, pero hay {0} reglas que bloquean conexiones entrantes.', rules));
    else if (fwActive === false) add('warn', _t('Sin firewall'), _t('No hay ufw ni reglas de iptables/nftables que bloqueen conexiones entrantes: todo puerto que se abra queda expuesto.'), 'sudo apt install ufw\nsudo ufw allow OpenSSH\nsudo ufw enable');
    else add('unknown', _t('Firewall: no se pudo comprobar'), _t('Hace falta sudo para ver las reglas.'));
  } else if (/Status: active/i.test(ufw)) {
    fwActive = true;
    const incoming = (ufw.match(/Default: (\w+) \(incoming\)/i) || [])[1];
    add(incoming === 'allow' ? 'warn' : 'ok', _t('Firewall (ufw) activo'), incoming === 'allow' ? _t('Pero acepta por defecto todo lo entrante.') : _t('Bloquea por defecto lo entrante que no esté permitido.'),
      incoming === 'allow' ? 'sudo ufw default deny incoming' : null);
    out.ufw = ufw.split('\n').filter((l) => /ALLOW|DENY|REJECT|LIMIT/.test(l)).map((l) => l.trim()).slice(0, 40);
  } else if (/Status: inactive/i.test(ufw)) {
    fwActive = false;
    add('warn', _t('Firewall (ufw) instalado pero desactivado'), _t('Todo puerto que se abra en el servidor queda expuesto a Internet.'), _t('# primero permite SSH para no quedarte fuera\nsudo ufw allow OpenSSH\nsudo ufw enable'));
  } else {
    add('unknown', _t('Firewall: no se pudo comprobar'), _t('Hace falta sudo para ver el estado de ufw.'));
  }

  // Puertos peligrosos abiertos a Internet
  for (const p of risky) {
    add(fwActive ? 'warn' : 'bad', _t('{0} escucha en todas las interfaces (puerto {1})', _t(RISKY_PORTS[p.port]), p.port),
      fwActive ? _t('El firewall está activo: comprueba que no tenga una regla que lo permita desde fuera.') : _t('Sin firewall, cualquiera en Internet puede intentar conectarse. Mejor que escuche solo en 127.0.0.1 y entrar con un túnel de RaxoShell.'),
      fwActive ? `sudo ufw status | grep ${p.port}` : null);
  }
  if (!risky.length) add('ok', _t('Sin bases de datos ni cachés abiertas a Internet'), tn(pub.length, '{0} puerto público en total', '{0} puertos públicos en total'));

  // SSH
  const sshd = {};
  for (const line of sec.sshd || []) {
    if (line === '__file') { out.ssh.fromFile = true; continue; }
    const m = line.trim().match(/^(\w+)\s+(.+)$/);
    if (m && !(m[1].toLowerCase() in sshd)) sshd[m[1].toLowerCase()] = m[2].trim().toLowerCase();
  }
  out.ssh = { ...out.ssh, ...sshd };
  const root = sshd.permitrootlogin || (out.ssh.fromFile ? 'prohibit-password' : null);
  if (root === 'yes') add('bad', _t('SSH: se puede entrar como root con contraseña'), _t('PermitRootLogin yes. Es lo primero que prueban los ataques automáticos.'), _t('# en /etc/ssh/sshd_config:\nPermitRootLogin prohibit-password\n# y luego:\nsudo systemctl reload ssh'));
  else if (root) add('ok', _t('SSH: root no puede entrar con contraseña'), `PermitRootLogin ${root}`);
  const pw = sshd.passwordauthentication || (out.ssh.fromFile ? 'yes' : null);
  if (pw === 'yes') add('warn', _t('SSH: se aceptan contraseñas'), _t('Con claves SSH los ataques de fuerza bruta no sirven. Antes de desactivarlas, comprueba que entras con clave.'), _t('# en /etc/ssh/sshd_config:\nPasswordAuthentication no\n# y luego:\nsudo systemctl reload ssh'));
  else if (pw === 'no') add('ok', _t('SSH: solo con clave'), 'PasswordAuthentication no');
  if (sshd.permitemptypasswords === 'yes') add('bad', _t('SSH: se permiten contraseñas vacías'), 'PermitEmptyPasswords yes', _t('# en /etc/ssh/sshd_config:\nPermitEmptyPasswords no'));

  // Intentos fallidos
  const fl = sec.fails || [];
  if (fl.includes('__noperm')) out.fails.visible = false;
  out.fails.ips = fl.filter((l) => l !== '__noperm').map((l) => { const m = l.trim().match(/^(\d+)\s+(\S+)$/); return m ? { n: Number(m[1]), ip: m[2] } : null; }).filter(Boolean);
  out.fails.total = out.fails.ips.reduce((a, x) => a + x.n, 0);

  // fail2ban
  const f2b = sec.f2b || [];
  if (f2b[0] === '__none') {
    out.fail2ban = null;
    add(pw === 'yes' && out.fails.total > 50 ? 'warn' : 'info', _t('fail2ban no está instalado'), _t('Bloquea durante un tiempo las IP que fallan la contraseña muchas veces.'), 'sudo apt install fail2ban');
  } else {
    const banned = Number((f2b.join(' ').match(/Currently banned:\s*(\d+)/) || [])[1] || 0);
    out.fail2ban = { active: f2b[0] === 'active', banned };
    add(f2b[0] === 'active' ? 'ok' : 'warn', f2b[0] === 'active' ? _t('fail2ban activo') : _t('fail2ban instalado pero parado'),
      f2b[0] === 'active' ? tn(banned, '{0} IP bloqueada ahora', '{0} IP bloqueadas ahora') : '', f2b[0] === 'active' ? null : 'sudo systemctl enable --now fail2ban');
  }
  if (out.fails.visible && out.fails.total) {
    add(out.fails.total > 200 && !out.fail2ban?.active ? 'warn' : 'info', tn(out.fails.total, '{0} intento fallido de entrar por SSH en 24 h', '{0} intentos fallidos de entrar por SSH en 24 h'),
      tn(out.fails.ips.length, 'Desde {0} IP distinta.', 'Desde {0} IP distintas.') + (pw === 'no' ? ' ' + _t('Como solo se entra con clave, no pueden adivinar la contraseña.') : ''));
  } else if (!out.fails.visible) add('unknown', _t('Intentos fallidos: no se pudieron leer'), _t('El usuario no puede leer el registro del sistema. Usa «Ver con sudo».'));

  // Actualizaciones automáticas
  const ua = (sec.unattended || []).join(' ');
  const uaOn = /Unattended-Upgrade "1"/.test(ua);
  add(uaOn ? 'ok' : 'warn', uaOn ? _t('Actualizaciones de seguridad automáticas') : _t('Las actualizaciones de seguridad no se instalan solas'),
    uaOn ? 'unattended-upgrades' : _t('Los parches de seguridad quedan pendientes hasta que los instales a mano.'), uaOn ? null : 'sudo apt install unattended-upgrades\nsudo dpkg-reconfigure -plow unattended-upgrades');
  if ((sec.reboot || [])[0] === 'yes') add('warn', _t('Reinicio pendiente'), _t('Hay actualizaciones (por ejemplo del kernel) que no se aplican hasta reiniciar.'), 'sudo reboot');

  // Usuarios
  out.users = (sec.users || []).map((l) => { const [name, uid, shell] = l.split(':'); return { name, uid: Number(uid), shell }; });
  const root0 = out.users.filter((u) => u.uid === 0 && u.name !== 'root');
  if (root0.length) add('bad', _t('Otro usuario con permisos de root: {0}', root0.map((u) => u.name).join(', ')), _t('Un UID 0 distinto de root suele ser una puerta trasera.'));
  out.sudoers = (sec.sudoers || []).flatMap((l) => { const [g, m] = l.split(':'); return (m || '').split(',').filter(Boolean).map((u) => ({ user: u, group: g })); });
  out.last = (sec.last || []).map((l) => l.replace(/\s+/g, ' ').trim());
  out.limited = !asRoot;
  const order = { bad: 0, warn: 1, unknown: 2, info: 3, ok: 4 };
  out.checks.sort((a, b) => order[a.level] - order[b.level]);
  return out;
}

// ---------- Logs en vivo ----------

// Privilegios para journalctl. Sin sudo, un usuario fuera de adm/systemd-journal solo ve sus propios
// mensajes (los de los servicios del sistema no aparecen). Si falta la contraseña se pide; con
// limited = true (el usuario canceló) se abre igualmente la vista limitada.
async function journalParts(id, limited) {
  const mode = await getMode(id);
  if (mode !== 'pw' || sudoPw.has(id)) return { ...(await privParts(id)), limited: false };
  if (!journalGroup.has(id)) {
    const r = await ssh.run(id, 'id -nG', 10000);
    journalGroup.set(id, /(^|\s)(adm|systemd-journal|root)(\s|$)/.test(r.stdout));
  }
  if (journalGroup.get(id)) return { prefix: '', stdin: null, limited: false };
  if (!limited) throw needSudo(_t('Para ver los logs completos del sistema hace falta sudo'));
  return { prefix: '', stdin: null, limited: true };
}

async function startLogs(id, kind, target, onData, onEnd, opts = {}) {
  let cmd;
  let parts = { prefix: '', stdin: null };
  const lines = Math.min(2000, Math.max(0, Number(opts.lines) || 300));
  // precise: marcas de tiempo con microsegundos para ordenar líneas de varios servidores
  const fmt = opts.precise ? 'short-iso-precise' : 'short-iso';
  if (kind === 'service') {
    if (!/^[\w@.\-:\\]+\.service$/.test(target)) throw new Error(_t('Servicio no válido'));
    cmd = `journalctl -q -u ${q(target)} -n ${lines} -f --no-pager -o ${fmt}`;
    parts = await journalParts(id, opts.limited);
  } else if (kind === 'journal') {
    cmd = `journalctl -q -n ${lines} -f --no-pager -o ${fmt}`;
    parts = await journalParts(id, opts.limited);
  } else if (kind === 'compose') {
    const st = (await stacks(id)).find((s) => s.project === target);
    if (!st) throw new Error(_t('Ese stack ya no existe'));
    const mode = await dockerMode(id);
    const bin = mode.compose === 'plugin' ? 'docker compose' : 'docker-compose';
    cmd = `cd ${q(st.workdir || '/')} && ${bin} -p ${q(target)} ${st.files.map((f) => `-f ${q(f)}`).join(' ')} logs -f --no-color --timestamps --tail ${Math.min(lines, 500)}`;
    if (mode.sudo) { parts = await privParts(id); cmd = `sh -c ${q(cmd)}`; }
  } else if (kind === 'docker') {
    if (!/^[a-zA-Z0-9][\w.\-]*$/.test(target)) throw new Error(_t('Contenedor no válido'));
    cmd = `docker logs -f --tail ${lines} --timestamps ${q(target)}`;
    if (!dockerPriv.has(id)) await docker(id, 'version --format x', 15000).catch(() => {});
    if (dockerPriv.get(id)) parts = await privParts(id);
  } else if (kind === 'file') {
    // Archivo de log (p. ej. /var/log/nginx/error.log). tail -F sigue el archivo aunque lo roten.
    if (typeof target !== 'string' || !target.startsWith('/') || /[\0\n]/.test(target)) throw new Error(_t('Ruta no válida'));
    const chk = await ssh.run(id, `if [ ! -e ${q(target)} ]; then echo noexist; elif [ -d ${q(target)} ]; then echo dir; elif [ -r ${q(target)} ]; then echo ok; else echo noread; fi`, 10000);
    const st = chk.stdout.trim();
    if (st === 'noexist') throw new Error(_t('No existe {0}', target));
    if (st === 'dir') throw new Error(_t('{0} es una carpeta', target));
    if (st === 'noread') parts = await privParts(id); // pide la contraseña de sudo si hace falta
    cmd = `tail -n ${lines} -F -- ${q(target)}`;
  } else {
    throw new Error(_t('Tipo de log no válido'));
  }
  const stream = await ssh.execStream(id, parts.prefix + cmd, parts.stdin);
  const logId = `l${++logSeq}`;
  streams.set(logId, stream);
  if (parts.stdin) {
    // sudo -S con contraseña caducada o cambiada: avisar en vez de quedarse colgado
    stream.stderr.once('data', (d) => {
      if (/incorrect password|Sorry, try again/i.test(d.toString())) sudoPw.delete(id);
    });
  }
  stream.on('data', (d) => onData(logId, d.toString()));
  stream.stderr.on('data', (d) => onData(logId, d.toString()));
  stream.on('close', () => {
    streams.delete(logId);
    onEnd(logId);
  });
  return { logId, limited: !!parts.limited };
}

function stopAllLogs() {
  for (const id of [...streams.keys()]) stopLogs(id);
}

function stopLogs(logId) {
  const s = streams.get(logId);
  if (!s) return;
  try { s.signal('TERM'); } catch { /* servidor sin soporte de señales */ }
  s.close();
  streams.delete(logId);
}

module.exports = {
  stopAllLogs,
  setSudo, clearSudo, privParts,
  services, serviceEnabled, serviceState, serviceAction,
  containers, containerStats, containerAction, dockerMode, containerInspect, stacks, composeCommand, images, volumes, dockerDf, dockerRemove, pruneCommand,
  summary, updates,
  processes, signalProcess, listeningPorts, security, scheduled, saveCrontab, usersInfo, userAction,
  startLogs, stopLogs,
};
