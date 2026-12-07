// Lee métricas de un servidor Linux con un solo comando por SSH (sin agentes).
const SEP = '@@PANEL@@';

const COMMAND = [
  'head -1 /proc/stat',
  'cat /proc/meminfo',
  'df -P -B1 -x tmpfs -x devtmpfs -x squashfs -x overlay -x efivarfs -x iso9660 2>/dev/null',
  'cat /proc/loadavg',
  'cat /proc/uptime',
  'nproc',
  'cat /proc/net/dev',
  'hostname; (. /etc/os-release 2>/dev/null && echo "$PRETTY_NAME")',
  'ps -eo pid,user,pcpu,pmem,comm --sort=-pcpu | head -9',
].join(`; echo ${SEP}; `);

const previous = new Map(); // id -> { cpu, net, t }

function parse(id, raw) {
  const parts = raw.split(SEP).map((p) => p.trim());
  const [cpuLine, meminfo, df, loadavg, uptime, nproc, netdev, ident, ps] = parts;
  const now = Date.now();
  const prev = previous.get(id);

  // CPU: diferencia entre dos lecturas de /proc/stat
  const nums = cpuLine.split(/\s+/).slice(1).map(Number);
  const idle = nums[3] + (nums[4] || 0);
  const total = nums.reduce((a, b) => a + b, 0);
  let cpu = null;
  if (prev && total > prev.cpu.total) {
    cpu = (1 - (idle - prev.cpu.idle) / (total - prev.cpu.total)) * 100;
  }

  // Memoria (kB -> bytes)
  const mem = {};
  for (const line of meminfo.split('\n')) {
    const m = line.match(/^(\w+):\s+(\d+)/);
    if (m) mem[m[1]] = Number(m[2]) * 1024;
  }
  const memTotal = mem.MemTotal || 0;
  const memAvail = mem.MemAvailable ?? (mem.MemFree + (mem.Buffers || 0) + (mem.Cached || 0));
  const swapTotal = mem.SwapTotal || 0;
  const swapUsed = swapTotal - (mem.SwapFree || 0);

  // Discos
  const disks = df
    .split('\n')
    .slice(1)
    .map((l) => l.trim().split(/\s+/))
    .filter((c) => c.length >= 6 && !c[5].startsWith('/boot/efi') && !c[5].startsWith('/snap'))
    .map((c) => ({ fs: c[0], size: +c[1], used: +c[2], avail: +c[3], mount: c.slice(5).join(' ') }));

  // Red: suma de interfaces excepto lo y virtuales de docker
  let rx = 0;
  let tx = 0;
  for (const line of netdev.split('\n').slice(2)) {
    const [name, rest] = line.split(':');
    if (!rest) continue;
    const iface = name.trim();
    if (iface === 'lo' || /^(veth|docker|br-|virbr)/.test(iface)) continue;
    const f = rest.trim().split(/\s+/).map(Number);
    rx += f[0];
    tx += f[8];
  }
  let rxRate = null;
  let txRate = null;
  if (prev) {
    const dt = (now - prev.t) / 1000;
    rxRate = Math.max(0, (rx - prev.net.rx) / dt);
    txRate = Math.max(0, (tx - prev.net.tx) / dt);
  }

  const [hostname, os] = ident.split('\n');
  const load = loadavg.split(/\s+/).slice(0, 3).map(Number);

  const processes = ps
    .split('\n')
    .slice(1)
    .map((l) => l.trim().split(/\s+/))
    .filter((c) => c.length >= 5)
    .map((c) => ({ pid: c[0], user: c[1], cpu: +c[2], mem: +c[3], cmd: c.slice(4).join(' ') }));

  previous.set(id, { cpu: { idle, total }, net: { rx, tx }, t: now });

  return {
    t: now,
    hostname,
    os: os || '',
    cores: Number(nproc) || 1,
    cpu,
    load,
    uptime: Number(uptime.split(/\s+/)[0]),
    mem: { total: memTotal, used: memTotal - memAvail },
    swap: { total: swapTotal, used: swapUsed },
    disks,
    net: { rxRate, txRate },
    processes,
  };
}

function reset(id) {
  previous.delete(id);
}

module.exports = { COMMAND, parse, reset };
