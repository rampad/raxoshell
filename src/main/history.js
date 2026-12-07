// Historial de métricas en SQLite (node:sqlite, integrado en Electron).
// Se guarda un registro por servidor y minuto (promedios), y se conservan 30 días.
const { app } = require('electron');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const MINUTE = 60000;
const KEEP_DAYS = 30;
let db = null;
const acc = new Map(); // id -> { minute, n, cpu, cpuMax, mem, disk, rx, tx }

function open() {
  if (db) return db;
  db = new DatabaseSync(path.join(app.getPath('userData'), 'metrics.db'));
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS samples (
      server_id TEXT NOT NULL,
      ts INTEGER NOT NULL,
      cpu REAL, cpu_max REAL, mem REAL, disk REAL, rx REAL, tx REAL,
      PRIMARY KEY (server_id, ts)
    ) WITHOUT ROWID;
  `);
  db.prepare('DELETE FROM samples WHERE ts < ?').run(Date.now() - KEEP_DAYS * 86400000);
  return db;
}

function flush(id, a) {
  if (!a || !a.n) return;
  open().prepare(`INSERT OR REPLACE INTO samples (server_id, ts, cpu, cpu_max, mem, disk, rx, tx)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, a.minute, a.cpu / a.n, a.cpuMax, a.mem / a.n, a.disk / a.n, a.rx / a.n, a.tx / a.n);
}

function add(id, st, diskPct) {
  if (st.cpu === null) return; // primera lectura: sin CPU todavía
  const minute = Math.floor(st.t / MINUTE) * MINUTE;
  let a = acc.get(id);
  if (a && a.minute !== minute) {
    flush(id, a);
    a = null;
  }
  if (!a) {
    a = { minute, n: 0, cpu: 0, cpuMax: 0, mem: 0, disk: 0, rx: 0, tx: 0 };
    acc.set(id, a);
  }
  a.n++;
  a.cpu += st.cpu;
  a.cpuMax = Math.max(a.cpuMax, st.cpu);
  a.mem += (st.mem.used / st.mem.total) * 100;
  a.disk += diskPct || 0;
  a.rx += st.net.rxRate || 0;
  a.tx += st.net.txRate || 0;
}

// Devuelve ~300 puntos para el rango pedido.
function query(id, rangeMs) {
  const bucket = Math.max(MINUTE, Math.round(rangeMs / 300 / MINUTE) * MINUTE);
  const since = Date.now() - rangeMs;
  const rows = open().prepare(`
    SELECT (ts / ?) * ? AS t, AVG(cpu) AS cpu, MAX(cpu_max) AS cpuMax, AVG(mem) AS mem,
           AVG(disk) AS disk, AVG(rx) AS rx, AVG(tx) AS tx
    FROM samples WHERE server_id = ? AND ts >= ?
    GROUP BY t ORDER BY t`).all(bucket, bucket, id, since);
  return { bucket, since, rows: rows.map((r) => ({ ...r })) };
}

function removeServer(id) {
  acc.delete(id);
  open().prepare('DELETE FROM samples WHERE server_id = ?').run(id);
}

function close() {
  for (const [id, a] of acc) flush(id, a);
  acc.clear();
  if (db) db.close();
  db = null;
}

function clearAll() {
  acc.clear();
  open().exec('DELETE FROM samples');
  db.exec('VACUUM');
}

function info() {
  const r = open().prepare('SELECT COUNT(*) AS n, MIN(ts) AS since FROM samples').get();
  let size = 0;
  for (const f of ['metrics.db', 'metrics.db-wal']) {
    try { size += require('fs').statSync(path.join(app.getPath('userData'), f)).size; } catch { /* no existe */ }
  }
  return { rows: Number(r.n), since: r.since ? Number(r.since) : null, size, keepDays: KEEP_DAYS };
}

module.exports = { add, query, removeServer, close, clearAll, info };
