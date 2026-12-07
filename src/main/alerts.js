// Alertas: evalúa cada lectura y avisa con notificaciones de macOS al entrar y al resolverse.
const { _t, tn } = require('../i18n/i18n');
const { Notification } = require('electron');
const { EventEmitter } = require('events');
const store = require('./store');

const events = new EventEmitter(); // 'change' (activas, eventos), 'click' (serverId)

const DEFAULTS = {
  notify: true,
  cpu: { enabled: true, threshold: 90, minutes: 5 },
  mem: { enabled: true, threshold: 90, minutes: 5 },
  disk: { enabled: true, threshold: 90 },
  down: { enabled: true, minutes: 1 },
  services: { enabled: true },
  containers: { enabled: true },
};

const active = new Map(); // `${id}|${key}` -> { id, key, level, title, detail, since }
const pending = new Map(); // `${id}|${key}` -> desde cuándo se cumple la condición
const downSince = new Map(); // id -> ts
const log = []; // últimos eventos
const notes = new Set(); // evita que el recolector cierre notificaciones visibles

function settings() {
  const s = store.getSettings().alerts || {};
  return {
    notify: s.notify ?? DEFAULTS.notify,
    cpu: { ...DEFAULTS.cpu, ...s.cpu },
    mem: { ...DEFAULTS.mem, ...s.mem },
    disk: { ...DEFAULTS.disk, ...s.disk },
    down: { ...DEFAULTS.down, ...s.down },
    services: { ...DEFAULTS.services, ...s.services },
    containers: { ...DEFAULTS.containers, ...s.containers },
  };
}

function saveSettings(s) {
  store.saveSettings({ ...store.getSettings(), alerts: s });
}

function serverName(id) {
  try { return store.getServer(id).name; } catch { return _t('Servidor'); }
}

function notify(id, title, body) {
  if (!settings().notify || !Notification.isSupported()) return;
  const n = new Notification({ title, body, silent: false });
  notes.add(n);
  n.on('click', () => events.emit('click', id));
  n.on('close', () => notes.delete(n));
  setTimeout(() => notes.delete(n), 5 * 60000);
  n.show();
}

function emit() {
  events.emit('change', list());
}

// Marca una condición como cumplida o no. minutes = 0 → inmediata.
function check(id, key, cond, minutes, level, title, detail) {
  const k = `${id}|${key}`;
  const now = Date.now();
  if (cond) {
    if (active.has(k)) {
      active.get(k).detail = detail;
      return false;
    }
    if (!pending.has(k)) pending.set(k, now);
    if (now - pending.get(k) < minutes * 60000) return false;
    const a = { id, key, level, title, detail, since: pending.get(k) };
    active.set(k, a);
    log.unshift({ ...a, type: 'start', t: now });
    notify(id, `${serverName(id)}: ${title}`, detail);
    return true;
  }
  pending.delete(k);
  if (active.has(k)) {
    const a = active.get(k);
    active.delete(k);
    log.unshift({ ...a, type: 'end', t: now });
    // Si la descartaste, no vuelve a avisar al resolverse (queda en el historial)
    if (!a.dismissed) notify(id, _t('{0}: resuelto', serverName(id)), _t('{0} volvió a la normalidad.', a.title));
    return true;
  }
  return false;
}

function onStats(id, st) {
  const s = settings();
  let changed = false;
  if (st.cpu !== null) {
    changed = check(id, 'cpu', s.cpu.enabled && st.cpu >= s.cpu.threshold, s.cpu.minutes, 'warn',
      'CPU alta', _t('CPU al {0}% (umbral {1}% durante {2} min)', st.cpu.toFixed(0), s.cpu.threshold, s.cpu.minutes)) || changed;
  }
  const memPct = (st.mem.used / st.mem.total) * 100;
  changed = check(id, 'mem', s.mem.enabled && memPct >= s.mem.threshold, s.mem.minutes, 'warn',
    _t('Memoria alta'), _t('RAM al {0}% (umbral {1}%)', memPct.toFixed(0), s.mem.threshold)) || changed;

  const seen = new Set();
  for (const d of st.disks) {
    const pct = (d.used / d.size) * 100;
    const key = `disk:${d.mount}`;
    seen.add(key);
    changed = check(id, key, s.disk.enabled && pct >= s.disk.threshold, 0, pct >= 95 ? 'bad' : 'warn',
      _t('Disco {0} casi lleno', d.mount), _t('{0}% usado, quedan {1} GB', pct.toFixed(0), (d.avail / 2 ** 30).toFixed(1))) || changed;
  }
  // Discos que ya no aparecen
  for (const k of [...active.keys()]) {
    const [aid, key] = k.split('|');
    if (aid === id && key.startsWith('disk:') && !seen.has(key)) changed = check(id, key, false) || changed;
  }
  downSince.delete(id);
  changed = check(id, 'down', false) || changed;
  if (changed) emit();
}

function onSummary(id, sum) {
  const s = settings();
  const names = (arr) => arr.slice(0, 4).join(', ') + (arr.length > 4 ? _t(' y {0} más', arr.length - 4) : '');
  const failed = sum.failed.map((u) => u.replace(/\.service$/, ''));
  const probs = sum.docker.problems.map((c) => `${c.name} (${c.state})`);
  let changed = check(id, 'services', s.services.enabled && failed.length > 0, 0, 'bad',
    _t('Servicios con fallos'), names(failed));
  changed = check(id, 'containers', s.containers.enabled && probs.length > 0, 0, 'bad',
    _t('Contenedores con problemas'), names(probs)) || changed;
  if (changed) emit();
}

const downMsg = new Map(); // id -> última causa conocida (para la alerta que salta pasados N minutos)
function onStatus(id, state, message) {
  if (state === 'error' || state === 'offline') {
    if (!downSince.has(id)) downSince.set(id, Date.now());
    if (message) downMsg.set(id, message);
    const a = active.get(`${id}|down`);
    if (a && message && a.detail !== message) { a.detail = message; emit(); }
    tickDown(id, message);
  }
}

function tickDown(id, message) {
  const s = settings();
  if (!downSince.has(id)) return;
  const k = `${id}|down`;
  if (!pending.has(k)) pending.set(k, downSince.get(id));
  const changed = check(id, 'down', s.down.enabled, s.down.minutes, 'bad', _t('Sin conexión'), message || _t('No responde por SSH'));
  if (changed) emit();
}

// Las alertas de caída se reevalúan periódicamente (la condición dura mientras no reconecte).
setInterval(() => {
  for (const id of downSince.keys()) tickDown(id, active.get(`${id}|down`)?.detail || downMsg.get(id));
}, 10000);

function removeServer(id) {
  for (const m of [active, pending]) for (const k of [...m.keys()]) if (k.startsWith(id + '|')) m.delete(k);
  downSince.delete(id);
  emit();
}

// Descartar alertas activas: desaparecen de la lista y del contador hasta que la condición
// se resuelva y vuelva a cumplirse. keys = ['<id>|<key>', …] o null para todas.
function dismiss(keys) {
  for (const [k, a] of active) if (!keys || keys.includes(k)) a.dismissed = true;
  emit();
}

function clearLog() {
  log.length = 0;
  emit();
}

function list() {
  return {
    active: [...active.values()].filter((a) => !a.dismissed).map((a) => ({ ...a, server: serverName(a.id) })).sort((a, b) => b.since - a.since),
    log: log.slice(0, 50).map((e) => ({ ...e, server: serverName(e.id) })),
  };
}

// Prueba: espera a que macOS la acepte o la rechace (antes no se sabía si había fallado).
function test() {
  if (!Notification.isSupported()) throw new Error(_t('Las notificaciones no están disponibles'));
  return new Promise((resolve, reject) => {
    const n = new Notification({ title: 'RaxoShell', body: _t('Las notificaciones funcionan correctamente.') });
    notes.add(n);
    const t = setTimeout(() => resolve({ shown: false }), 4000);
    n.once('show', () => { clearTimeout(t); resolve({ shown: true }); });
    n.once('failed', (_e, err) => { clearTimeout(t); reject(new Error(_t('macOS rechazó la notificación: {0}', err || '?'))); });
    n.show();
  });
}

module.exports = { events, settings, saveSettings, onStats, onSummary, onStatus, removeServer, list, test, dismiss, clearLog, DEFAULTS };
