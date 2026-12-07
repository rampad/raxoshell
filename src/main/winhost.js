// Servidores Windows (Windows 10/11/Server con OpenSSH Server).
// Igual que en Linux, sin agentes: todo se lee con PowerShell, que ya viene con Windows.
// Aquí están la detección del sistema y los equivalentes de /proc, ps y systemd.
const fs = require('fs');
const path = require('path');
const { _t } = require('../i18n/i18n');
const ssh = require('./ssh');

const kinds = new Map(); // id -> 'windows' | 'unix' (se detecta una vez por conexión)
const pending = new Map();

// Comando para ejecutar un script de PowerShell: codificado en base64 (UTF-16LE), así funciona igual si la
// consola por defecto de OpenSSH es cmd.exe o PowerShell, y no hay problemas de comillas.
function psCommand(script) {
  const full = "$ProgressPreference='SilentlyContinue';$ErrorActionPreference='Stop';[Console]::OutputEncoding=[Text.Encoding]::UTF8;" + script;
  return `powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand ${Buffer.from(full, 'utf16le').toString('base64')}`;
}

async function ps(id, script, timeout = 60000) {
  return ssh.exec(id, psCommand(script), timeout);
}

// La salida de PowerShell puede llevar avisos de progreso (CLIXML) antes del JSON: se toma la última línea JSON.
function json(stdout) {
  const lines = String(stdout).split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith('{') || l.startsWith('['));
  if (!lines.length) return null;
  try { return JSON.parse(lines[lines.length - 1]); } catch { return null; }
}
const arr = (x) => (x == null ? [] : Array.isArray(x) ? x : [x]);

// ¿Es Windows? `uname` responde en Linux/macOS/BSD; si no, se pregunta a PowerShell.
async function kind(id) {
  if (kinds.has(id)) return kinds.get(id);
  if (pending.has(id)) return pending.get(id);
  const p = (async () => {
    let k = 'unix';
    const u = await ssh.exec(id, 'uname -s', 15000).catch(() => ({ stdout: '' }));
    if (!/^(Linux|Darwin|FreeBSD|OpenBSD|NetBSD|SunOS|GNU)/m.test(u.stdout)) {
      const w = await ssh.exec(id, 'powershell -NoProfile -Command "[Environment]::OSVersion.Platform"', 30000).catch(() => ({ stdout: '' }));
      if (/Win32NT/.test(w.stdout)) k = 'windows';
    }
    kinds.set(id, k);
    ssh.setPlatform(id, k);
    return k;
  })().finally(() => pending.delete(id));
  pending.set(id, p);
  return p;
}
const isWin = async (id) => (await kind(id)) === 'windows';
const known = (id) => kinds.get(id) || null;
function reset(id) { kinds.delete(id); prevNet.delete(id); }

// ---------- Métricas (mismo formato que stats.parse de Linux) ----------
const STATS_PS = fs.readFileSync(path.join(__dirname, 'winstats.ps1'), 'utf8');
const prevNet = new Map(); // id -> { rx, tx, t }

async function stats(id) {
  const r = await ps(id, STATS_PS, 60000);
  const d = json(r.stdout);
  if (!d) throw new Error(r.stderr.trim().split('\n').pop() || _t('No se pudieron leer las métricas de Windows'));
  const now = Date.now();
  const prev = prevNet.get(id);
  let rxRate = null;
  let txRate = null;
  if (prev) {
    const dt = (now - prev.t) / 1000;
    rxRate = Math.max(0, (d.rx - prev.rx) / dt);
    txRate = Math.max(0, (d.tx - prev.tx) / dt);
  }
  prevNet.set(id, { rx: d.rx, tx: d.tx, t: now });
  const memTotal = d.memTotal || 0;
  return {
    t: now,
    platform: 'windows',
    hostname: d.hostname || '',
    os: d.os || 'Windows',
    cores: d.cores || 1,
    cpu: typeof d.cpu === 'number' ? Math.min(100, d.cpu) : null,
    load: null, // Windows no tiene «load average»
    uptime: d.uptime || 0,
    mem: { total: memTotal, used: memTotal - (d.memFree || 0) },
    swap: { total: d.swapTotal || 0, used: d.swapUsed || 0 },
    disks: arr(d.disks).filter((x) => x.size > 0).map((x) => ({ fs: x.fs || '', size: x.size, used: x.size - x.avail, avail: x.avail, mount: x.mount })),
    net: { rxRate, txRate },
    processes: arr(d.procs).map((p) => ({ pid: String(p.pid), user: '', cpu: +(p.cpu || 0).toFixed(1), mem: memTotal ? +((p.ws / memTotal) * 100).toFixed(1) : 0, cmd: p.name })),
  };
}

// ---------- Resumen: servicios con fallos, reinicio pendiente, Docker ----------
const SUMMARY_PS = `
$failed = @(Get-CimInstance Win32_Service -Filter "StartMode='Auto'" | Where-Object { $_.State -ne 'Running' -and -not $_.DelayedAutoStart -and $_.ExitCode -ne 0 -and $_.ExitCode -ne 1077 } | ForEach-Object { $_.Name })
$reboot = (Test-Path 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\WindowsUpdate\\Auto Update\\RebootRequired') -or (Test-Path 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Component Based Servicing\\RebootPending')
$docker = $null -ne (Get-Command docker -ErrorAction SilentlyContinue)
$ps = @()
if ($docker) { try { $ps = @(docker ps -a --format '{{.State}}|{{.Status}}|{{.Names}}' 2>$null) } catch {} }
[pscustomobject]@{ failed = $failed; reboot = $reboot; docker = $docker; ps = $ps } | ConvertTo-Json -Compress -Depth 3`;

async function summary(id) {
  const r = await ps(id, SUMMARY_PS, 60000);
  const d = json(r.stdout) || {};
  const out = {
    t: Date.now(), failed: arr(d.failed), reboot: !!d.reboot, pkgStamp: null,
    docker: { installed: !!d.docker, perm: true, running: 0, total: 0, problems: [] },
  };
  for (const line of arr(d.ps)) {
    const [state, status, name] = String(line).split('|');
    if (!name) continue;
    out.docker.total++;
    if (state === 'running') out.docker.running++;
    if (state === 'restarting' || state === 'dead' || /unhealthy/.test(status)) out.docker.problems.push({ name, state: /unhealthy/.test(status) ? 'unhealthy' : state });
  }
  return out;
}

// ---------- Procesos ----------
const PROCS_PS = `
$cores = (Get-CimInstance Win32_ComputerSystem).NumberOfLogicalProcessors
$total = [double](Get-CimInstance Win32_OperatingSystem).TotalVisibleMemorySize * 1024
$perf = @{}
Get-CimInstance Win32_PerfFormattedData_PerfProc_Process | ForEach-Object { $perf[[int]$_.IDProcess] = $_.PercentProcessorTime }
$users = @{}
try { Get-Process -IncludeUserName -ErrorAction Stop | ForEach-Object { $users[$_.Id] = $_.UserName } } catch {}
$now = Get-Date
$list = Get-CimInstance Win32_Process | Select-Object -First 3000 | ForEach-Object {
  $age = if ($_.CreationDate) { [int]($now - $_.CreationDate).TotalSeconds } else { 0 }
  [pscustomobject]@{ pid = [int]$_.ProcessId; ppid = [int]$_.ParentProcessId; name = $_.Name; args = $(if ($_.CommandLine) { $_.CommandLine } else { $_.Name });
    user = [string]$users[[int]$_.ProcessId]; cpu = [math]::Round([double]$perf[[int]$_.ProcessId] / [math]::Max(1, $cores), 1);
    rss = [double]$_.WorkingSetSize; mem = [math]::Round([double]$_.WorkingSetSize / $total * 100, 1); secs = $age; threads = [int]$_.ThreadCount }
}
ConvertTo-Json -Compress -Depth 2 -InputObject @($list)`;

async function processes(id) {
  const r = await ps(id, PROCS_PS, 60000);
  const d = json(r.stdout);
  if (!d) throw new Error(r.stderr.trim() || _t('No se pudo leer la lista de procesos'));
  const list = arr(d).filter((p) => p.pid > 0).map((p) => ({
    pid: p.pid, ppid: p.ppid, user: (p.user || '').replace(/^.*\\/, ''), cpu: p.cpu || 0, mem: p.mem || 0, rss: p.rss || 0,
    secs: p.secs || 0, stat: 'S', threads: p.threads || 1, args: p.args || p.name, kernel: p.pid <= 4, name: (p.name || '').replace(/\.exe$/i, ''),
  }));
  return { t: Date.now(), list };
}

// TERM: cierre normal (taskkill); KILL: forzado. Las demás señales no existen en Windows.
async function signalProcess(id, pid, sig) {
  if (!Number.isInteger(pid) || pid < 5) throw new Error(_t('Señal o proceso no válido'));
  if (!['TERM', 'KILL', 'INT'].includes(sig)) throw new Error(_t('Windows no admite esa señal: solo terminar o forzar el cierre'));
  const force = sig === 'KILL';
  const r = await ssh.exec(id, `taskkill /PID ${pid}${force ? ' /F' : ''} /T`, 30000);
  if (r.code !== 0) {
    const msg = (r.stderr || r.stdout).trim();
    if (/not found|no se encontr/i.test(msg)) throw new Error(_t('El proceso {0} ya no existe', pid));
    if (!force && /forcefully|forzosamente|\/F/i.test(msg)) throw new Error(_t('El proceso no se cierra solo: usa «Forzar cierre» (KILL)'));
    throw new Error(msg || _t('No se pudo cerrar el proceso'));
  }
}

// ---------- Servicios de Windows (mismo formato que los de systemd) ----------
const START = { Auto: 'enabled', Manual: 'manual', Disabled: 'disabled', Boot: 'static', System: 'static' };
function svcRow(s) {
  const running = s.State === 'Running';
  // con fallos: de inicio automático, parado y con código de error (los de inicio retrasado se paran solos)
  const failed = !running && s.StartMode === 'Auto' && !s.DelayedAutoStart && s.ExitCode !== 0 && s.ExitCode !== 1077;
  return {
    unit: s.Name, load: 'loaded', active: running ? 'active' : failed ? 'failed' : 'inactive',
    sub: String(s.State || '').toLowerCase().replace(/\s+/g, '-'), description: s.DisplayName || s.Name, enabled: START[s.StartMode] || String(s.StartMode || '').toLowerCase(),
  };
}
const SVC_PS = (filter) => `ConvertTo-Json -Compress -InputObject @(Get-CimInstance Win32_Service${filter} | Select-Object Name,DisplayName,State,StartMode,ExitCode,DelayedAutoStart)`;

async function services(id) {
  const r = await ps(id, SVC_PS(''), 60000);
  const d = json(r.stdout);
  if (!d) throw new Error(r.stderr.trim() || _t('No se pudieron leer los servicios de Windows'));
  return arr(d).map(svcRow);
}
async function serviceEnabled(id) {
  const map = {};
  for (const s of await services(id)) map[s.unit] = s.enabled;
  return map;
}
const validSvc = (n) => /^[\w.\-@$ ]{1,256}$/.test(n);
async function serviceState(id, name) {
  if (!validSvc(name)) throw new Error(_t('Nombre de servicio no válido'));
  const r = await ps(id, SVC_PS(` -Filter "Name='${name.replace(/'/g, "''")}'"`), 30000);
  const s = arr(json(r.stdout))[0];
  if (!s) throw new Error(_t('Ese servicio ya no existe'));
  const row = svcRow(s);
  return { ActiveState: row.active, SubState: row.sub, UnitFileState: row.enabled, active: row.active, sub: row.sub, enabled: row.enabled };
}
async function serviceAction(id, name, action) {
  if (!validSvc(name)) throw new Error(_t('Nombre de servicio no válido'));
  const verb = { start: 'Start-Service', stop: 'Stop-Service', restart: 'Restart-Service' }[action];
  if (!verb) throw new Error(_t('Acción no válida'));
  const r = await ps(id, `${verb} -Name '${name.replace(/'/g, "''")}'${action === 'start' ? '' : ' -Force'}; 'ok'`, 90000);
  if (!/ok/.test(r.stdout)) throw new Error((r.stderr.match(/[^\n]*(denied|denegado|cannot|no se puede)[^\n]*/i) || [r.stderr.trim()])[0] || _t('No se pudo cambiar el servicio'));
}

module.exports = { kind, isWin, known, reset, ps, psCommand, json, stats, summary, processes, signalProcess, services, serviceEnabled, serviceState, serviceAction };
