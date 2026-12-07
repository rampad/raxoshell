const { _t, tn } = require('../i18n/i18n');
const { app, BrowserWindow, ipcMain, dialog, Menu, MenuItem, nativeTheme, shell: eShell, systemPreferences, powerMonitor } = require('electron');
const path = require('path');
const os = require('os');
const fs = require('fs');
// Registro de errores del proceso principal (en Windows no hay consola): <datos>/main.log, como mucho ~1 MB.
// Con RAXO_DEBUG=1 también se apuntan los pasos del arranque.
function logMain(...a) {
  try {
    const f = path.join(app.getPath('userData'), 'main.log');
    if (fs.existsSync(f) && fs.statSync(f).size > 1e6) fs.renameSync(f, f + '.1');
    fs.appendFileSync(f, `${new Date().toISOString()} ${a.map((x) => (x instanceof Error ? x.stack : String(x))).join(' ')}\n`);
  } catch { /* sin registro */ }
}
const step = (s) => { if (process.env.RAXO_DEBUG) logMain('arranque:', s); };
process.on('unhandledRejection', (e) => logMain('promesa sin capturar:', e));
const IS_MAC = process.platform === 'darwin';
const IS_WIN = process.platform === 'win32';
// Windows: las notificaciones y la barra de tareas se asocian a la app por este identificador (el mismo que appId)
if (IS_WIN) app.setAppUserModelId('local.raxoshell.app');
// Windows: abrir RaxoShell otra vez (menú Inicio, acceso directo) muestra la ventana que ya está abierta
if (IS_WIN && !process.env.PANEL_DATA_DIR && !app.requestSingleInstanceLock()) app.exit(0);
const { StringDecoder } = require('string_decoder');
const store = require('./store');
const ssh = require('./ssh');
const stats = require('./stats');
const db = require('./db');
const remote = require('./remote');
const winhost = require('./winhost');
const updater = require('./updater');
// Servidores Windows: lo que en Linux hace remote.* aquí lo hace winhost.* (PowerShell)
const onWin = async (id, win, unix) => ((await winhost.isWin(id)) ? win() : unix());
const notOnWin = async (id) => { if (await winhost.isWin(id)) throw new Error(_t('Esta función es para servidores Linux; no está disponible en Windows')); };
const history = require('./history');
const alerts = require('./alerts');
const files = require('./files');
const keys = require('./keys');
const feedback = require('./feedback');
const runner = require('./runner');
const tunnels = require('./tunnels');
const backup = require('./backup');

let win = null;

// Ajustes generales de la app (pantalla Ajustes).
const APP_DEFAULTS = {
  language: 'auto', appearance: 'auto', menuBar: true, tray: null, startView: 'overview', pollSeconds: 3, termFontSize: 13, termScrollback: 5000, termCursorBlink: true,
  termTheme: 'auto', termFontFamily: 'SF Mono', termCursorStyle: 'block', termNewConnection: true,
  // cuándo se bloquean los perfiles con PIN (además de al abrir la app)
  lockOnSleep: true, lockOnSwitch: false, lockOnMinimize: false, lockOnClose: false,
  appMode: 'full', // 'full' (monitoreo completo) | 'terminal' (solo terminales: sin sondeo de métricas ni alertas)
  shortcuts: {}, // atajos cambiados: { id: 'Shift+Meta+KeyL' } ('' = desactivado)
  updateCheck: true, // avisar cuando haya una versión nueva (nunca se instala sola)
  updateSkip: '', // versión que el usuario decidió omitir
};
// Personalización del widget de la barra de menús
const TRAY_DEFAULTS = {
  badge: 'issues', // junto al icono: 'issues' (alertas + sin conexión) | 'offline' | 'cpu' (de un servidor) | 'none'
  badgeServer: null,
  metrics: ['cpu', 'ram', 'disk'], // 'cpu' | 'ram' | 'disk' | 'net' | 'load'
  actions: ['terminal', 'archivos', 'servicios'], // pestañas a las que lleva cada botón
  hidden: [], // servidores que no se muestran en el panel
  layout: 'detailed', // 'detailed' | 'compact'
};
const TRAY_METRICS = ['cpu', 'ram', 'disk', 'net', 'load'];
const TRAY_ACTIONS = ['terminal', 'archivos', 'servicios', 'docker', 'postgres', 'redis'];
function cleanTray(t = {}) {
  const pick = (v, ok, d) => (ok.includes(v) ? v : d);
  const list = (v, ok, d) => (Array.isArray(v) ? ok.filter((x) => v.includes(x)) : d);
  return {
    badge: pick(t.badge, ['issues', 'offline', 'cpu', 'none'], TRAY_DEFAULTS.badge),
    badgeServer: typeof t.badgeServer === 'string' ? t.badgeServer : null,
    metrics: list(t.metrics, TRAY_METRICS, TRAY_DEFAULTS.metrics),
    actions: list(t.actions, TRAY_ACTIONS, TRAY_DEFAULTS.actions),
    hidden: Array.isArray(t.hidden) ? t.hidden.filter((x) => typeof x === 'string') : [],
    layout: pick(t.layout, ['detailed', 'compact'], TRAY_DEFAULTS.layout),
  };
}

function appSettings() {
  const a = { ...APP_DEFAULTS, ...(store.getSettings().app || {}) };
  a.tray = cleanTray(a.tray || {});
  return a;
}
function cleanAppSettings(s) {
  const pick = (v, ok, d) => (ok.includes(v) ? v : d);
  const n = (v, min, max, d) => (Number.isFinite(Number(v)) ? Math.min(max, Math.max(min, Math.round(Number(v)))) : d);
  return {
    language: pick(s.language, ['auto', 'es', 'en'], APP_DEFAULTS.language),
    appearance: pick(s.appearance, ['auto', 'dark', 'light'], APP_DEFAULTS.appearance),
    menuBar: s.menuBar !== false,
    tray: cleanTray(s.tray || {}),
    startView: pick(s.startView, ['overview', 'last'], APP_DEFAULTS.startView),
    pollSeconds: pick(Number(s.pollSeconds), [2, 3, 5, 10, 30], APP_DEFAULTS.pollSeconds),
    termFontSize: n(s.termFontSize, 10, 22, APP_DEFAULTS.termFontSize),
    termScrollback: pick(Number(s.termScrollback), [1000, 5000, 10000, 20000], APP_DEFAULTS.termScrollback),
    termCursorBlink: s.termCursorBlink !== false,
    termTheme: /^[a-z0-9]{1,30}$/.test(s.termTheme || '') ? s.termTheme : APP_DEFAULTS.termTheme,
    termFontFamily: pick(s.termFontFamily, ['SF Mono', 'Menlo', 'Monaco', 'JetBrains Mono', 'Fira Code', 'Courier New', 'Cascadia Mono', 'Consolas', 'DejaVu Sans Mono', 'Ubuntu Mono', 'Liberation Mono'], APP_DEFAULTS.termFontFamily),
    termCursorStyle: pick(s.termCursorStyle, ['block', 'bar', 'underline'], APP_DEFAULTS.termCursorStyle),
    termNewConnection: s.termNewConnection !== false,
    appMode: pick(s.appMode, ['full', 'terminal'], 'full'),
    lockOnSleep: s.lockOnSleep !== false,
    lockOnSwitch: s.lockOnSwitch === true,
    lockOnMinimize: s.lockOnMinimize === true,
    lockOnClose: s.lockOnClose === true,
    updateCheck: s.updateCheck !== false,
    updateSkip: /^\d+\.\d+\.\d+$/.test(s.updateSkip || '') ? s.updateSkip : '',
    shortcuts: Object.fromEntries(Object.entries(s.shortcuts && typeof s.shortcuts === 'object' ? s.shortcuts : {})
      .filter(([k, v]) => /^[a-zA-Z]{1,30}$/.test(k) && typeof v === 'string' && /^((Ctrl|Alt|Shift|Meta)(\+|$))*([A-Za-z0-9]{1,20})?$/.test(v))
      .slice(0, 60)),
  };
}
const RETRY_MS = 20000;

const tray = require('./tray');
// El widget de la barra de menús recibe también el estado de los servidores y las alertas.
const TRAY_CHANNELS = new Set(['server:status', 'server:stats', 'server:extras', 'alerts:change']);
// Ventanas extra (terminales aparte, escritorio remoto). Reciben los mismos avisos que la principal.
const extraWins = new Set();
function send(channel, ...args) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, ...args);
  for (const w of extraWins) if (!w.isDestroyed()) w.webContents.send(channel, ...args);
  if (TRAY_CHANNELS.has(channel)) tray.webContents()?.send(channel, ...args);
}

// Abre (o trae al frente) la ventana principal en una pantalla concreta.
function openRoute(route) {
  if (!win || win.isDestroyed()) {
    createWindow();
    win.webContents.once('did-finish-load', () => setTimeout(() => send('navigate', route), 300));
  } else {
    if (win.isMinimized()) win.restore();
    win.show();
    send('navigate', route);
  }
  app.focus({ steal: true });
  win.focus();
}

// Número junto al icono de la barra de menús: alertas activas + servidores sin conexión.
function updateTrayBadge() {
  const cfg = cleanTray(appSettings().tray || {});
  const hidden = new Set(cfg.hidden);
  const offline = [...status].filter(([id, s]) => !hidden.has(id) && (s.state === 'error' || s.state === 'offline')).length;
  const nAlerts = alerts.list().active.filter((a) => a.key !== 'down' && !hidden.has(a.id)).length;
  if (cfg.badge === 'none') return tray.setText('', offline + nAlerts ? _t('RaxoShell · {0} con avisos', offline + nAlerts) : _t('RaxoShell · todo en orden'));
  if (cfg.badge === 'offline') return tray.setText(offline ? ` ${offline}` : '', offline ? _t('RaxoShell · {0} sin conexión', offline) : _t('RaxoShell · todo en orden'));
  if (cfg.badge === 'cpu') {
    const sid = cfg.badgeServer && activeServers().some((s) => s.id === cfg.badgeServer) ? cfg.badgeServer : activeServers()[0]?.id;
    const st = sid && lastStats.get(sid);
    const name = sid ? activeServers().find((s) => s.id === sid)?.name : '';
    const up = status.get(sid)?.state === 'online';
    return tray.setText(st && up && st.cpu !== null ? ` ${Math.round(st.cpu)}%` : ' —', name ? _t('{0} · CPU', name) : 'RaxoShell');
  }
  const n = offline + nAlerts;
  tray.setText(n ? ` ${n}` : '', n ? _t('RaxoShell · {0} con avisos', n) : _t('RaxoShell · todo en orden'));
}

function applyMenuBar() {
  if (appSettings().menuBar && appSettings().appMode !== 'terminal') {
    tray.create({ open: openRoute, switchProfile: (id) => switchProfile(id).catch((e) => console.error('perfil', e)) });
    tray.setProfiles(profileList());
  }
  else tray.destroy();
  updateTrayBadge();
}

// Barra de título. Mac: semáforos dentro de la ventana. Windows/Linux: sin marco y con los botones del sistema
// (minimizar, maximizar, cerrar) dibujados encima, del color de la franja superior de cada ventana.
const overlayWins = new Map(); // ventana -> 'bg' | 'bg2'
function overlayColors(which) {
  // Fondo transparente: se ve la propia página detrás (y se oscurece con ella al abrir un diálogo)
  void which;
  const dark = nativeTheme.shouldUseDarkColors;
  return { color: '#00000000', symbolColor: dark ? '#e6e8ee' : '#1f2430', height: 32 };
}
function titleBar(which = 'bg') {
  if (IS_MAC) return { titleBarStyle: 'hiddenInset' };
  return { titleBarStyle: 'hidden', titleBarOverlay: overlayColors(which), icon: path.join(__dirname, '..', 'renderer', 'icon.png') };
}
function trackOverlay(w, which = 'bg') {
  if (IS_MAC) return;
  overlayWins.set(w, which);
  w.on('closed', () => overlayWins.delete(w));
}
nativeTheme.on('updated', () => {
  for (const [w, which] of overlayWins) if (!w.isDestroyed()) { try { w.setTitleBarOverlay(overlayColors(which)); } catch { /* sin overlay */ } }
});

function baseWindow(opts, which) {
  const w = new BrowserWindow({
    ...titleBar(which),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0f1115' : '#f4f5f8',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
    ...opts,
  });
  trackOverlay(w, which);
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) eShell.openExternal(url);
    return { action: 'deny' };
  });
  w.webContents.on('will-navigate', (e, url) => { if (url !== w.webContents.getURL()) e.preventDefault(); });
  // al recargar o cerrar una ventana se cierran sus terminales
  const wc = w.webContents;
  const cleanup = () => closeTermsOf(wc);
  wc.on('did-start-loading', cleanup);
  wc.on('destroyed', cleanup);
  return w;
}

// Ventana aparte: kind = 'terminals' (opcional server: abrir ya una terminal) o 'vnc' (server)
function openExtraWindow(kind, params = {}) {
  const w = baseWindow({ width: kind === 'vnc' ? 1280 : 1100, height: kind === 'vnc' ? 860 : 720, minWidth: 560, minHeight: 360 }, kind === 'vnc' ? 'bg2' : 'bg');
  w.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'), { query: { mode: kind, ...Object.fromEntries(Object.entries(params).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)])) } });
  extraWins.add(w);
  w.on('closed', () => extraWins.delete(w));
  return w;
}

function createWindow() {
  win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    ...titleBar('bg'),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0f1115' : '#f4f5f8',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false, // no hay texto que corregir (código, SQL, rutas) y el diccionario ocupa memoria
    },
  });
  trackOverlay(win, 'bg');
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  win.on('minimize', () => { if (appSettings().lockOnMinimize) lockAll(); });
  win.on('close', () => { if (appSettings().lockOnClose) lockAll(); });
  win.on('closed', () => { if (!quitting) trayHint(); });
  // Los enlaces externos se abren en el navegador, nunca dentro de la app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) eShell.openExternal(url);
    return { action: 'deny' };
  });
  // Nunca se navega fuera de la app; recargar la misma página (cambio de idioma o de perfil) sí se permite.
  win.webContents.on('will-navigate', (e, url) => { if (url !== win.webContents.getURL()) e.preventDefault(); });
  // Al recargar la ventana (p. ej. al cambiar de idioma) se cierran las terminales y logs que quedaban abiertos.
  const mainWc = win.webContents;
  mainWc.on('destroyed', () => closeTermsOf(mainWc));
  win.webContents.on('did-start-loading', () => {
    closeTermsOf(win.webContents);
    remote.stopAllLogs?.();
  });
}

// ---------- Estado y sondeo de métricas ----------

const status = new Map(); // id -> { state, message }
const lastStats = new Map(); // id -> última lectura (para el widget al abrirse)
const polling = new Map(); // id -> { busy, nextTry }

// ---------- Diagnóstico de caídas ----------
// Al perder la conexión se busca la causa probable (red del Mac, DNS, puerto, SSH, salto, cómo iba el servidor).
// El mensaje de estado pasa a ser esa causa; los detalles van aparte (server:diag).
const { diagnose } = require('./diagnose');
const diag = new Map(); // id -> resultado
const diagBusy = new Set();
const downInfo = new Map(); // id -> { at, wasOnline, lastStats }
let resumedAt = 0;

function causeFor(id, raw) {
  const d = diag.get(id);
  return d && d.raw === raw && Date.now() - d.at < 5 * 60000 ? d.title : raw;
}

async function runDiagnosis(id, raw, force = false) {
  if (diagBusy.has(id)) return diag.get(id);
  const prev = diag.get(id);
  if (!force && prev && prev.raw === raw && Date.now() - prev.at < 60000) return prev;
  let s;
  try { s = store.getServer(id); } catch { return null; }
  diagBusy.add(id);
  try {
    const others = activeServers().filter((x) => x.id !== id);
    const down = (x) => ['error', 'offline'].includes(status.get(x.id)?.state);
    const di = downInfo.get(id) || {};
    const j = s.ssh.jumpId ? (() => { try { const js = store.getServer(s.ssh.jumpId); return { name: js.name, online: status.get(js.id)?.state === 'online' }; } catch { return { name: '?', online: false }; } })() : null;
    const d = await diagnose({ server: s, raw, wasOnline: !!di.wasOnline, lastStats: di.lastStats || null,
      othersDown: others.filter(down).length, othersTotal: others.length, jump: j, resumedAgo: resumedAt ? Date.now() - resumedAt : null });
    const cur = status.get(id);
    if (!cur || !['error', 'offline'].includes(cur.state)) return d; // ya reconectó mientras tanto
    diag.set(id, d);
    status.set(id, { state: cur.state, message: d.title });
    send('server:diag', id, d);
    send('server:status', id, cur.state, d.title);
    alerts.onStatus(id, cur.state, d.title);
    return d;
  } finally { diagBusy.delete(id); }
}

function markDown(id, state, raw) {
  const prev = status.get(id);
  if (!downInfo.has(id)) downInfo.set(id, { at: Date.now(), wasOnline: prev?.state === 'online', lastStats: lastStats.get(id) || null });
  runDiagnosis(id, raw).catch((e) => console.error('diagnóstico', e));
  return causeFor(id, raw);
}

ssh.events.on('status', (id, state, message) => {
  // servidor de otro perfil (se acaba de desconectar al cambiar) o desconectado a mano: no cuenta
  if (!activeServers().some((s) => s.id === id && !s.paused)) return;
  if (state === 'error' || state === 'offline') message = markDown(id, state, message || _t('Conexión cerrada'));
  status.set(id, { state, message: message || '' });
  if (state !== 'online') { stats.reset(id); winhost.reset(id); }
  if (state === 'error' || state === 'offline') {
    const p = polling.get(id) || {};
    p.nextTry = Date.now() + RETRY_MS;
    polling.set(id, p);
  }
  send('server:status', id, state, message || '');
  if (state === 'online') tunnels.autostart(id);
  updateTrayBadge();
  alerts.onStatus(id, state, message);
});

// Resumen (Docker, servicios con fallos, reinicio) cada 15 s y actualizaciones cada 30 min.
const extras = new Map(); // id -> { sAt, sBusy, summary, uAt, uBusy, updates }

function checkUpdates(id) {
  const x = extras.get(id);
  if (!x || x.uBusy) return false;
  x.uBusy = true;
  x.uAt = Date.now();
  remote.updates(id)
    .then((u) => {
      if (extras.get(id) !== x) return;
      x.updates = u;
      send('server:extras', id, { updates: u });
    })
    .catch(() => { x.uAt = Date.now() - 25 * 60000; }) // reintentar en 5 min
    .finally(() => { x.uBusy = false; });
  return true;
}

function pollExtras(id) {
  if (!extras.has(id)) extras.set(id, { sAt: 0, uAt: 0 });
  const x = extras.get(id);
  const now = Date.now();
  if (!x.sBusy && now - x.sAt > 15000) {
    x.sBusy = true;
    x.sAt = now;
    (winhost.known(id) === 'windows' ? winhost.summary(id) : remote.summary(id))
      .then((s) => {
        if (extras.get(id) !== x) return; // ya no se vigila (cambio de perfil)
        x.summary = s;
        send('server:extras', id, { summary: s });
        alerts.onSummary(id, s);
        // Cambió el registro de paquetes (apt upgrade/update): volver a contar actualizaciones ya.
        if (s.pkgStamp && x.pkgStamp && s.pkgStamp !== x.pkgStamp) checkUpdates(id);
        x.pkgStamp = s.pkgStamp;
      })
      .catch(() => {})
      .finally(() => { x.sBusy = false; });
  }
  if (now - x.uAt > 30 * 60000 && winhost.known(id) !== 'windows') checkUpdates(id); // apt: solo Linux
}

async function pollOne(id) {
  const p = polling.get(id) || { busy: false, nextTry: 0 };
  polling.set(id, p);
  if (p.busy || Date.now() < p.nextTry) return;
  p.busy = true;
  try {
    const win = await winhost.isWin(id);
    const st = win ? await winhost.stats(id) : stats.parse(id, (await ssh.run(id, stats.COMMAND)).stdout);
    if (polling.get(id) !== p) return; // dejó de vigilarse mientras tanto (cambio de perfil)
    if (!win) st.platform = 'linux';
    lastStats.set(id, st);
    // volvió tras una caída: ¿se reinició? (lleva encendido menos tiempo que el que estuvo caído)
    const di = downInfo.get(id);
    if (di) {
      downInfo.delete(id);
      diag.delete(id);
      const downFor = Date.now() - di.at;
      const rebooted = st.uptime && st.uptime * 1000 < downFor + 180000;
      if (downFor > 15000 || rebooted) send('server:recovered', id, { downFor, rebooted: !!rebooted, uptime: st.uptime });
    }
    send('server:stats', id, st);
    if (appSettings().tray.badge === 'cpu') updateTrayBadge();
    const root = st.disks.find((d) => d.mount === '/') || st.disks[0];
    try { history.add(id, st, root ? (root.used / root.size) * 100 : 0); } catch (e) { console.error('history', e); }
    alerts.onStats(id, st);
    pollExtras(id);
  } catch (err) {
    p.nextTry = Date.now() + RETRY_MS;
    if (polling.get(id) !== p) return;
    if (!status.get(id) || status.get(id).state !== 'error') {
      const msg = markDown(id, 'error', ssh.friendlyError(err));
      status.set(id, { state: 'error', message: msg });
      send('server:status', id, 'error', msg);
      alerts.onStatus(id, 'error', msg);
    }
  } finally {
    p.busy = false;
  }
}

// El intervalo sale de Ajustes; se reprograma al cambiarlo.
let pollTimer = null;
function schedulePoll() {
  clearInterval(pollTimer);
  if (appSettings().appMode === 'terminal') return; // modo solo terminal: no se vigila nada en segundo plano
  pollTimer = setInterval(() => {
    for (const s of activeServers()) if (!s.paused) pollOne(s.id);
  }, appSettings().pollSeconds * 1000);
}

// ---------- IPC: servidores ----------

function handle(channel, fn) {
  ipcMain.handle(channel, async (_e, ...args) => {
    try {
      return { ok: true, value: await fn(...args) };
    } catch (err) {
      // errores recientes (anonimizados) para adjuntarlos, si el usuario quiere, a un reporte de bug
      if (!['CANCELLED', 'NEED_SUDO', 'EACCES', 'PAUSED'].includes(err.code)) feedback.recordError(channel, { message: ssh.friendlyError(err) });
      return { ok: false, error: ssh.friendlyError(err), code: err.code };
    }
  });
}

handle('servers:list', () => activeServers().map((s) => ({
  ...s,
  status: s.paused ? { state: 'paused', message: '' } : status.get(s.id) || { state: 'connecting' },
  extras: { summary: extras.get(s.id)?.summary || null, updates: extras.get(s.id)?.updates || null },
})));

handle('servers:save', async (server) => {
  mustBeUnlocked(server.profileId || store.activeProfileId());
  if (server.id) mustBeUnlocked(store.listAllServers().find((s) => s.id === server.id)?.profileId);
  const id = store.saveServer(server);
  // Reconectar con la nueva configuración.
  await db.closeServer(id);
  ssh.disconnect(id);
  stats.reset(id);
  winhost.reset(id);
  extras.delete(id);
  profilesChanged();
  // guardado en otro perfil: deja de vigilarse hasta que se cambie a ese perfil
  if (!store.listServers().some((s) => s.id === id)) { await stopServer(id); return id; }
  polling.set(id, { busy: false, nextTry: 0 });
  pollOne(id);
  return id;
});

handle('servers:delete', async (id) => {
  tunnels.stopServer(id);
  await db.closeServer(id);
  ssh.disconnect(id);
  store.deleteServer(id);
  profilesChanged();
  history.removeServer(id);
  extras.delete(id);
  alerts.removeServer(id);
  status.delete(id);
  lastStats.delete(id);
  polling.delete(id);
});

// Desconectar: cierra la conexión, sus túneles y bases de datos, y deja de intentarlo (hasta «Conectar»)
handle('servers:disconnect', async (id) => {
  store.setServerPaused(id, true);
  await stopServer(id);
  status.set(id, { state: 'paused', message: '' });
  send('server:status', id, 'paused', '');
  updateTrayBadge();
});
handle('servers:connect', async (id) => {
  store.setServerPaused(id, false);
  status.set(id, { state: 'connecting', message: '' });
  send('server:status', id, 'connecting', '');
  polling.set(id, { busy: false, nextTry: 0 });
  await pollOne(id);
});
handle('servers:reconnect', async (id) => {
  if (store.getServer(id).paused) store.setServerPaused(id, false);
  await db.closeServer(id);
  ssh.disconnect(id);
  polling.set(id, { busy: false, nextTry: 0 });
  await pollOne(id);
});

// ---------- IPC: perfiles (cada uno con sus servidores) ----------

// PIN: los perfiles con PIN empiezan bloqueados al abrir la app y se vuelven a bloquear al bloquear o
// suspender el Mac. Mientras el perfil activo está bloqueado no se conecta ni se muestra ninguno de sus servidores.
const unlocked = new Set(); // perfiles desbloqueados en esta sesión
const pinFails = new Map(); // id -> { n, until }
function isLocked(pid) { return !unlocked.has(pid) && store.profileHasPin(pid); }
function activeServers() { return isLocked(store.activeProfileId()) ? [] : store.listServers(); }
ssh.setGuard((s) => {
  if (isLocked(s.profileId)) throw Object.assign(new Error(_t('El perfil está bloqueado con PIN')), { code: 'LOCKED' });
  if (s.paused) throw Object.assign(new Error(_t('{0} está desconectado. Pulsa «Conectar» para volver a usarlo.', s.name)), { code: 'PAUSED' });
});

// Lista para la interfaz: de los perfiles bloqueados solo se dice cuántos servidores tienen.
function profileList() {
  return store.listProfiles().map((p) => {
    const locked = p.hasPin && !unlocked.has(p.id);
    return { ...p, locked, count: p.servers.length, servers: locked ? [] : p.servers };
  });
}

function checkPin(id, pin) {
  const f = pinFails.get(id) || { n: 0, until: 0 };
  if (f.until > Date.now()) throw new Error(_t('Demasiados intentos. Espera {0} s.', Math.ceil((f.until - Date.now()) / 1000)));
  if (store.verifyPin(id, pin)) { pinFails.delete(id); return; }
  f.n += 1;
  // a partir del 5.º fallo, espera creciente (30 s, 1 min, 2 min… hasta 15 min)
  if (f.n >= 5) f.until = Date.now() + Math.min(15 * 60, 30 * 2 ** (f.n - 5)) * 1000;
  pinFails.set(id, f);
  throw Object.assign(new Error(f.n >= 5 ? _t('PIN incorrecto. Espera {0} s antes de reintentar.', Math.round((f.until - Date.now()) / 1000)) : _t('PIN incorrecto')), { code: 'BAD_PIN' });
}

function afterUnlock(id) {
  unlocked.add(id);
  if (id === store.activeProfileId()) for (const s of store.listServers()) { polling.set(s.id, { busy: false, nextTry: 0 }); pollOne(s.id); }
  profilesChanged();
  updateTrayBadge();
}

async function lockProfile(id) {
  if (!unlocked.has(id) || !store.profileHasPin(id)) return;
  unlocked.delete(id);
  if (id === store.activeProfileId()) {
    for (const [tid, st] of terms) { try { st.close(); } catch { /* ya cerrada */ } terms.delete(tid); termOwner.delete(tid); }
    remote.stopAllLogs?.();
    for (const s of store.listServers()) await stopServer(s.id);
  }
  profilesChanged();
  updateTrayBadge();
}
const lockAll = () => { for (const id of [...unlocked]) lockProfile(id).catch(() => {}); };

handle('profiles:unlock', (id, pin) => { checkPin(id, pin); afterUnlock(id); return true; });
handle('profiles:touchIdAvailable', () => process.platform === 'darwin' && systemPreferences.canPromptTouchID());
handle('profiles:unlockTouchId', async (id) => {
  const p = store.listProfiles().find((x) => x.id === id);
  if (!p) throw new Error(_t('El perfil ya no existe'));
  await systemPreferences.promptTouchID(_t('desbloquear el perfil «{0}»', p.name)).catch(() => {
    throw Object.assign(new Error(_t('Cancelado')), { code: 'CANCELLED' });
  });
  pinFails.delete(id);
  afterUnlock(id);
  return true;
});
handle('profiles:lock', (id) => lockProfile(id || store.activeProfileId()));
// Poner, cambiar o quitar (pin = null) el PIN. Si ya tenía, hace falta el actual.
handle('profiles:setPin', (id, pin, current) => {
  if (store.profileHasPin(id)) checkPin(id, current);
  store.setPin(id, pin === null ? null : String(pin || ''));
  if (pin !== null) unlocked.add(id);
  profilesChanged();
});
const mustBeUnlocked = (id) => { if (isLocked(id)) throw new Error(_t('Desbloquea el perfil primero')); };

// Deja de vigilar un servidor (conexiones, sondeo, alertas). El historial se conserva.
async function stopServer(id) {
  tunnels.stopServer(id);
  diag.delete(id);
  downInfo.delete(id);
  await db.closeServer(id).catch(() => {});
  ssh.disconnect(id);
  stats.reset(id);
  winhost.reset(id);
  extras.delete(id);
  alerts.removeServer(id);
  status.delete(id);
  lastStats.delete(id);
  polling.delete(id);
}

// Cambiar de perfil: se cierran las terminales y logs y se desconectan los servidores del perfil anterior;
// la ventana y el widget se vuelven a cargar con los del nuevo.
async function switchProfile(id) {
  const prev = store.activeProfileId();
  if (id === prev) return id;
  const before = store.listServers().map((s) => s.id);
  store.setActiveProfile(id);
  // «Bloquear al cambiar de perfil»: el que se deja queda bloqueado
  if (appSettings().lockOnSwitch) unlocked.delete(prev);
  for (const [tid, st] of terms) { try { st.close(); } catch { /* ya cerrada */ } terms.delete(tid); termOwner.delete(tid); }
  remote.stopAllLogs?.();
  for (const sid of before) await stopServer(sid);
  for (const s of activeServers()) { polling.set(s.id, { busy: false, nextTry: 0 }); pollOne(s.id); }
  profilesChanged();
  updateTrayBadge();
  return id;
}

function profilesChanged() {
  const list = profileList();
  send('profiles:change', list);
  tray.webContents()?.send('profiles:change', list);
  tray.setProfiles?.(list);
}

handle('profiles:list', () => profileList());
handle('profiles:save', (p) => { if (p.id) mustBeUnlocked(p.id); const id = store.saveProfile(p); profilesChanged(); return id; });
handle('profiles:reorder', (ids) => { store.reorderProfiles(ids); profilesChanged(); });
handle('profiles:switch', (id) => switchProfile(id));
handle('profiles:delete', async (id, moveTo) => {
  mustBeUnlocked(id);
  const wasActive = store.activeProfileId() === id;
  const before = new Set(store.listServers().map((s) => s.id));
  const removed = store.deleteProfile(id, moveTo || null);
  for (const sid of removed) { await stopServer(sid); history.removeServer(sid); }
  if (wasActive) {
    // el perfil activo pasa a ser otro: desconectar los que ya no se ven y conectar los nuevos
    const now = activeServers().map((s) => s.id);
    for (const sid of before) if (!now.includes(sid)) await stopServer(sid);
    for (const sid of now) if (!before.has(sid)) { polling.set(sid, { busy: false, nextTry: 0 }); pollOne(sid); }
  }
  profilesChanged();
  return { removed: removed.length, active: store.activeProfileId() };
});
handle('profiles:moveServer', async (serverId, profileId) => {
  mustBeUnlocked(store.listAllServers().find((s) => s.id === serverId)?.profileId);
  store.moveServer(serverId, profileId);
  if (profileId !== store.activeProfileId()) await stopServer(serverId);
  profilesChanged();
});
handle('profiles:copyServer', (serverId, profileId) => {
  mustBeUnlocked(store.listAllServers().find((s) => s.id === serverId)?.profileId);
  const id = store.copyServer(serverId, profileId);
  if (profileId === store.activeProfileId()) { polling.set(id, { busy: false, nextTry: 0 }); pollOne(id); }
  profilesChanged();
  return id;
});

handle('servers:diagnose', async (id) => {
  const cur = status.get(id);
  if (!cur || !['error', 'offline'].includes(cur.state)) return null;
  return runDiagnosis(id, diag.get(id)?.raw || cur.message, true);
});
handle('servers:diag', (id) => diag.get(id) || null);
handle('servers:forgetHostKey', (id) => store.forgetHostKey(id));
handle('servers:platform', (id) => winhost.kind(id).catch(() => null));
handle('servers:checkUpdates', async (id) => {
  await notOnWin(id);
  if (!extras.has(id)) extras.set(id, { sAt: 0, uAt: 0 });
  return checkUpdates(id);
});

// ---------- IPC: fragmentos de comandos y ejecución en varios servidores ----------
handle('snip:list', () => store.listSnippets());
handle('snip:save', (s) => store.saveSnippet(s));
handle('snip:delete', (id) => store.deleteSnippet(id));
handle('snip:run', (command, serverIds, opts) => {
  const mine = new Set(activeServers().map((s) => s.id));
  const ids = (serverIds || []).filter((id) => mine.has(id));
  if (!String(command || '').trim()) throw new Error(_t('Escribe el comando'));
  if (!ids.length) throw new Error(_t('Elige al menos un servidor'));
  return runner.run(String(command), ids, opts || {}, (kind, ...a) => send('snip:' + kind, ...a));
});
ipcMain.on('snip:cancel', (_e, runId, serverId) => runner.cancel(runId, serverId));

// ---------- IPC: exportar / importar configuración ----------
handle('backup:export', async ({ password, include }) => {
  const all = store.listProfiles();
  const open = all.filter((p) => !isLocked(p.id));
  const payload = store.exportData({ profileIds: open.map((p) => p.id), include: include || {} });
  const text = backup.encryptPayload(payload, password, { app: require('../../package.json').version });
  const day = new Date().toISOString().slice(0, 10);
  const r = await dialog.showSaveDialog(win, { title: _t('Exportar configuración'), defaultPath: path.join(app.getPath('documents'), `RaxoShell ${day}.raxoshell`),
    filters: [{ name: _t('Copia de RaxoShell'), extensions: ['raxoshell'] }] });
  if (r.canceled) return null;
  fs.writeFileSync(r.filePath, text, { mode: 0o600 });
  return { path: r.filePath, skipped: all.filter((p) => isLocked(p.id)).map((p) => p.name),
    counts: { profiles: payload.profiles.length, servers: payload.servers?.length || 0, keys: payload.keys?.length || 0, snippets: payload.snippets?.length || 0, tunnels: payload.tunnels?.length || 0 } };
});
handle('backup:reveal', (p) => eShell.showItemInFolder(p));
const staged = new Map(); // token -> archivo leído
handle('backup:pick', async () => {
  const r = await dialog.showOpenDialog(win, { title: _t('Importar configuración'), properties: ['openFile'], filters: [{ name: _t('Copia de RaxoShell'), extensions: ['raxoshell', 'shelldeck', 'json'] }] });
  if (r.canceled) return null;
  const f = backup.readFile(r.filePaths[0]);
  const token = require('crypto').randomUUID();
  staged.clear();
  staged.set(token, f);
  return { token, name: path.basename(r.filePaths[0]), created: f.created, app: f.app };
});
const stagedPayload = (token, password) => {
  const f = staged.get(token);
  if (!f) throw new Error(_t('Vuelve a elegir el archivo'));
  return backup.decryptFile(f, password);
};
handle('backup:preview', (token, password) => {
  const p = stagedPayload(token, password);
  const mine = new Set(store.listAllServers().map((s) => s.id));
  return {
    profiles: (p.profiles || []).map((x) => x.name), servers: p.servers?.length || 0, existing: (p.servers || []).filter((s) => mine.has(s.id)).length,
    keys: p.keys?.length || 0, snippets: p.snippets?.length || 0, tunnels: p.tunnels?.length || 0, settings: !!p.settings,
  };
});
handle('backup:apply', async (token, password, opts) => {
  const p = stagedPayload(token, password);
  const before = new Set(activeServers().map((s) => s.id));
  const sum = store.importData(p, opts || {});
  staged.delete(token);
  for (const s of activeServers()) if (!before.has(s.id) || (opts || {}).replace) { await stopServer(s.id); polling.set(s.id, { busy: false, nextTry: 0 }); pollOne(s.id); }
  if (sum.settings) { applyLang(); applyAppearance(); applyMenuBar(); schedulePoll(); }
  profilesChanged();
  return sum;
});

// ---------- Copias de seguridad ----------
const bk = require('./backups/engine');
const bkDest = require('./backups/dest');
// Próxima ejecución programada (null = manual)
function nextDue(job, last) {
  const sc = job.schedule || {};
  if (sc.freq !== 'daily' && sc.freq !== 'weekly') return null;
  const [hh, mm] = (sc.at || '03:00').split(':').map(Number);
  const d = new Date(last || job.created || Date.now());
  d.setSeconds(0, 0);
  const cand = new Date(d);
  cand.setHours(hh, mm, 0, 0);
  if (cand <= d) cand.setDate(cand.getDate() + 1);
  if (sc.freq === 'weekly') while (cand.getDay() !== sc.weekday) cand.setDate(cand.getDate() + 1);
  return cand.getTime();
}
function backupSummary(j) {
  const st = bk.jobState(j.id);
  return { ...j, lastRun: st.lastRun || null, lastStatus: st.lastStatus || null, lastError: st.lastError || null, lastSize: st.lastSize || null,
    history: (st.history || []).slice(0, 20), next: nextDue(j, st.lastRun), running: bk.progressOf(j.id) };
}
bk.events.on('progress', (id, p) => send('backups:progress', id, p));
bk.events.on('done', (id, r) => send('backups:done', id, r));
// Resolver secretos guardados al probar un destino desde el formulario
function destWithSecrets(d, jobId) {
  if (d?.kind === 's3' && d.secretKey === '__saved__' && jobId) return { ...d, secretKey: store.getBackupJob(jobId).dest.secretKey };
  return d;
}
handle('backups:list', () => store.listBackupJobs().map(backupSummary));
handle('backups:save', (j) => store.saveBackupJob(j));
handle('backups:delete', (id) => { bk.cancel(id); store.deleteBackupJob(id); });
handle('backups:run', async (id) => bk.run(id, { interactive: true }));
handle('backups:cancel', (id) => bk.cancel(id));
handle('backups:probe', (serverId) => bk.probe(serverId));
handle('backups:testDest', async (d, jobId) => { await bkDest.open(destWithSecrets(d, jobId)).test(); return true; });
handle('backups:runs', (id) => bk.listRuns(id));
handle('backups:files', (id, runId, password) => bk.listFiles(id, runId, password));
const bkRestore = require('./backups/restore');
bkRestore.events.on('progress', (id, p) => send('backups:restoreProgress', id, p));
bkRestore.events.on('done', (id, r) => send('backups:restoreDone', id, r));
handle('backups:restoreFilesServer', (jobId, runId, opts) => bkRestore.filesToServer(jobId, runId, opts));
handle('backups:restoreFilesMac', async (jobId, runId, opts) => {
  const r = await dialog.showOpenDialog(win, { title: _t('Descargar en…'), properties: ['openDirectory', 'createDirectory'], defaultPath: app.getPath('downloads') });
  if (r.canceled) return null;
  const out = await bkRestore.filesToMac(jobId, runId, { ...opts, macDir: r.filePaths[0] });
  eShell.showItemInFolder(out.dir);
  return out;
});
handle('backups:restoreDb', (jobId, runId, file, opts) => bkRestore.database(jobId, runId, file, opts));
handle('backups:download', async (jobId, runId, file, opts = {}) => {
  const name = file.replace(/\.rx$/, '').replace(opts.gunzip ? /\.gz$/ : /$^/, '');
  const r = await dialog.showSaveDialog(win, { title: _t('Descargar'), defaultPath: path.join(app.getPath('downloads'), `${runId}-${name}`) });
  if (r.canceled) return null;
  await bkRestore.download(jobId, runId, file, r.filePath, opts);
  eShell.showItemInFolder(r.filePath);
  return r.filePath;
});
handle('backups:inventory', (jobId, runId, password) => bkRestore.inventory(jobId, runId, password));
handle('backups:restoreImage', (jobId, runId, opts) => bkRestore.image(jobId, runId, opts));
ipcMain.on('backups:restoreCancel', (_e, opId) => bkRestore.cancel(opId));
handle('backups:pickFolder', async () => {
  const r = await dialog.showOpenDialog(win, { title: _t('Carpeta para las copias'), properties: ['openDirectory', 'createDirectory'] });
  return r.canceled ? null : r.filePaths[0];
});
// Programador: cada minuto mira qué copias tocan (también las que se perdieron con el Mac apagado)
const bkNotify = (title, body) => { try { const { Notification } = require('electron'); if (Notification.isSupported()) new Notification({ title, body }).show(); } catch { /* sin notificaciones */ } };
setInterval(() => {
  for (const id of store.allBackupJobs()) {
    let j;
    try { j = store.getBackupJob(id); } catch { continue; }
    if (bk.running().includes(id)) continue;
    let srv;
    try { srv = store.getServer(j.serverId); } catch { continue; }
    if (isLocked(srv.profileId)) continue; // perfil bloqueado: se hará al desbloquear
    const due = nextDue(j, bk.jobState(id).lastRun);
    if (!due || Date.now() < due) continue;
    bk.run(id).then((r) => { if (r.warnings.length) bkNotify(_t('Copia «{0}» con avisos', j.name), r.warnings[0]); })
      .catch((e) => { if (e.code !== 'CANCELLED') bkNotify(_t('Falló la copia «{0}»', j.name), ssh.friendlyError(e)); });
  }
}, 60000);

// ---------- IPC: túneles ----------
const tunnelList = () => {
  const mine = new Set(activeServers().map((s) => s.id));
  return store.listTunnels().filter((t) => mine.has(t.serverId)).map((t) => ({ ...t, ...tunnels.state(t.id) }));
};
tunnels.events.on('change', () => send('tunnels:change', tunnelList()));
handle('tunnels:list', () => tunnelList());
handle('tunnels:save', (t) => {
  mustBeUnlocked(store.listAllServers().find((s) => s.id === t.serverId)?.profileId);
  const wasOn = t.id && tunnels.state(t.id).state === 'on';
  const id = store.saveTunnel(t);
  if (wasOn) { tunnels.stop(id, false); tunnels.start(store.listTunnels().find((x) => x.id === id)); }
  send('tunnels:change', tunnelList());
  return id;
});
handle('tunnels:delete', (id) => { tunnels.stop(id, false); store.deleteTunnel(id); send('tunnels:change', tunnelList()); });
handle('tunnels:start', async (id) => {
  const t = store.listTunnels().find((x) => x.id === id);
  if (!t || !activeServers().some((s) => s.id === t.serverId)) throw new Error(_t('Túnel no encontrado'));
  await tunnels.start(t);
  const st = tunnels.state(id);
  if (st.state === 'error') throw new Error(st.error);
});
handle('tunnels:stop', (id) => tunnels.stop(id));
handle('tunnels:freePort', (from, exceptId) => tunnels.freePort(from, store.listTunnels().filter((t) => t.id !== exceptId).map((t) => t.localPort)));
// Puertos TCP que escuchan en el servidor (para elegir a dónde llevar el túnel)
handle('tunnels:remotePorts', (id) => remote.listeningPorts(id));

// ---------- IPC: importar desde ~/.ssh/config ----------
const sshconfig = require('./sshconfig');
let sshcfgFile = null;
function keyStatus(file) {
  if (!file) return null;
  try { keys.describe(fs.readFileSync(file, 'utf8')); return 'ok'; } catch (e) {
    return e.code === 'NEED_PASSPHRASE' ? 'passphrase' : e.code === 'ENOENT' ? 'missing' : 'invalid';
  }
}
handle('sshconfig:read', async () => {
  let file = sshconfig.defaultPath();
  // En la App Store el sandbox solo deja leer lo que elige el usuario
  if (ssh.SANDBOXED || !fs.existsSync(file)) {
    const r = await dialog.showOpenDialog(win, { title: _t('Elige tu archivo de configuración SSH'), message: _t('Normalmente es ~/.ssh/config'),
      defaultPath: path.dirname(file), properties: ['openFile', 'showHiddenFiles'] });
    if (r.canceled) return null;
    file = r.filePaths[0];
  }
  sshcfgFile = file;
  const all = store.listAllServers();
  return { file: file.replace(require('os').homedir().replace(/\/Library\/Containers\/[^/]+\/Data$/, ''), '~'), hosts: sshconfig.parse(file).map((h) => ({
    ...h,
    exists: all.find((s) => s.name === h.alias || (s.ssh.host === h.host && Number(s.ssh.port || 22) === h.port && s.ssh.username === h.user))?.name || null,
    key: ssh.SANDBOXED ? (h.identityFile ? 'sandbox' : null) : keyStatus(h.identityFile),
  })) };
});
handle('sshconfig:import', (aliases, passphrases = {}) => {
  if (!sshcfgFile) throw new Error(_t('Vuelve a abrir el archivo'));
  const hosts = sshconfig.parse(sshcfgFile).filter((h) => aliases.includes(h.alias));
  const made = {};
  const notes = [];
  for (const hst of hosts) {
    let auth = ssh.SANDBOXED ? 'key' : 'auto';
    let keyId;
    if (hst.identityFile && !ssh.SANDBOXED) {
      const st = keyStatus(hst.identityFile);
      const pass = passphrases[hst.identityFile] || '';
      if (st === 'ok' || (st === 'passphrase' && pass)) {
        try {
          keyId = keys.importText(fs.readFileSync(hst.identityFile, 'utf8'), { name: path.basename(hst.identityFile), passphrase: pass, scope: 'all' }).id;
          auth = 'key';
        } catch (e) { notes.push(`${hst.alias}: ${ssh.friendlyError(e)}`); }
      } else if (st === 'passphrase') notes.push(_t('{0}: la clave tiene passphrase; se conectará con tu agente SSH', hst.alias));
      else if (st === 'missing') notes.push(_t('{0}: no se encontró {1}', hst.alias, hst.identityFile));
    }
    const id = store.saveServer({
      name: hst.alias,
      ssh: { host: hst.host, port: hst.port, username: hst.user, auth, keyId, keyPath: '', passphrase: '', password: '', predictiveEcho: true },
      postgres: { enabled: false, host: '127.0.0.1', port: 5432, user: 'postgres', password: '', database: 'postgres' },
      redis: { enabled: false, host: '127.0.0.1', port: 6379, username: '', password: '' },
    });
    made[hst.alias] = id;
  }
  // ProxyJump: al servidor importado (o ya existente) con ese nombre o host
  const all = store.listAllServers();
  for (const hst of hosts) {
    if (!hst.proxyJump) continue;
    const ref = hst.proxyJump.replace(/^[^@]*@/, '').replace(/:\d+$/, '');
    const jid = made[ref] || all.find((s) => s.name === ref || s.ssh.host === ref)?.id;
    if (jid && jid !== made[hst.alias]) {
      const full = store.getServer(made[hst.alias]);
      full.ssh.jumpId = jid;
      for (const k of ['password', 'passphrase', 'privateKey']) if (full.ssh[k]) full.ssh[k] = '__saved__';
      store.saveServer(full);
    } else notes.push(_t('{0}: no se encontró el servidor de salto «{1}»', hst.alias, hst.proxyJump));
  }
  for (const id of Object.values(made)) { polling.set(id, { busy: false, nextTry: 0 }); pollOne(id); }
  profilesChanged();
  return { created: Object.keys(made).length, notes };
});

// ---------- IPC: llavero SSH ----------
// Las claves privadas no pasan nunca por la interfaz: solo nombre, tipo, huella y clave pública.
const realHome = () => os.homedir().replace(/\/Library\/Containers\/[^/]+\/Data$/, '');
// Llavero: solo las claves disponibles en el perfil activo. De los servidores de perfiles bloqueados no se da el nombre.
handle('keys:list', () => {
  const pid = store.activeProfileId();
  if (isLocked(pid)) return { keys: [], usage: {}, files: [] };
  const usage = Object.fromEntries(Object.entries(keys.usage()).map(([k, list]) => [k, list.map((u) => (isLocked(u.profileId) ? { ...u, id: null, name: null } : u))]));
  const mine = new Set(store.listServers().map((s) => s.id));
  const files = ssh.SANDBOXED ? [] : keys.fileKeys().map((f) => ({ ...f, servers: f.servers.filter((s) => mine.has(s.id)) })).filter((f) => f.servers.length);
  return { keys: store.listKeys(pid), usage, files };
});
handle('keys:setProfiles', (id, profiles) => {
  store.setKeyProfiles(id, profiles, (sv) => (isLocked(sv.profileId) ? _t('(perfil bloqueado)') : sv.name));
});
handle('keys:generate', (opts) => keys.generate(opts));
handle('keys:pickFile', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: _t('Importar clave privada'),
    message: _t('Elige tu clave privada SSH (por ejemplo id_ed25519). Se guarda cifrada en el Llavero de macOS.'),
    defaultPath: path.join(realHome(), '.ssh'),
    properties: ['openFile', 'showHiddenFiles'],
  });
  if (r.canceled) return null;
  const p = r.filePaths[0];
  return keys.stage(p, p.startsWith(realHome() + '/') ? '~' + p.slice(realHome().length) : p);
});
handle('keys:importStaged', (token, opts) => keys.importStaged(token, opts));
handle('keys:importText', (text, opts) => keys.importText(text, opts));
handle('keys:adoptFile', (keyPath, opts) => keys.adoptFile(keyPath, opts));
handle('keys:rename', (id, name) => store.renameKey(id, name));
handle('keys:delete', (id) => store.deleteKey(id));
handle('keys:install', (serverId, keyId) => keys.install(serverId, keyId));

handle('app:info', () => ({
  sandboxed: ssh.SANDBOXED, mas: !!process.mas, version: require('../../package.json').version, name: app.getName(),
  electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node,
}));
// Ventana «Acerca de»: créditos, colaboradores, sponsors (src/about.json) y licencias de terceros (scripts/gen-licenses.js)
handle('app:about', () => {
  const read = (f, def) => { try { return JSON.parse(fs.readFileSync(path.join(__dirname, '..', f), 'utf8')); } catch { return def; } };
  return {
    about: read('about.json', {}), licenses: read('renderer/licenses.json', []),
    licenseText: (() => { try { return fs.readFileSync(path.join(__dirname, '..', '..', 'LICENSE'), 'utf8').trim(); } catch { return ''; } })(),
    version: require('../../package.json').version, electron: process.versions.electron, chrome: process.versions.chrome,
    node: process.versions.node, os: `${IS_MAC ? 'macOS' : IS_WIN ? 'Windows' : 'Linux'} ${os.release()} · ${process.arch}`, mas: !!process.mas,
  };
});
// ---------- Actualizaciones de la app: solo se avisa; se instala cuando el usuario lo pide ----------
const updateNotified = new Set(); // versiones ya avisadas con notificación en esta sesión
async function checkAppUpdate({ manual = false } = {}) {
  if (process.mas) return null; // la App Store se encarga
  const info = await updater.check();
  const skipped = !manual && info.latest === appSettings().updateSkip;
  if (info.newer && !skipped) {
    send('update:available', info);
    // con la ventana cerrada (en la barra de menús / bandeja): una notificación, una vez por versión
    if (!manual && !updateNotified.has(info.latest) && (!win || win.isDestroyed() || !win.isVisible())) {
      updateNotified.add(info.latest);
      try {
        const { Notification } = require('electron');
        if (Notification.isSupported()) {
          const n = new Notification({ title: _t('RaxoShell {0} disponible', info.latest), body: _t('Abre RaxoShell para ver las novedades y actualizar cuando quieras.') });
          n.on('click', () => openRoute({ view: 'overview' }));
          n.show();
        }
      } catch { /* sin notificaciones */ }
    }
  }
  return info;
}
setTimeout(() => { if (appSettings().updateCheck) checkAppUpdate().catch(() => {}); }, 20000);
setInterval(() => { if (appSettings().updateCheck) checkAppUpdate().catch(() => {}); }, 12 * 3600000);
handle('update:check', () => checkAppUpdate({ manual: true }));
handle('update:last', () => updater.last());
handle('update:install', async () => {
  const info = updater.last() || await updater.check();
  if (!info.newer) throw new Error(_t('Ya tienes la última versión'));
  if (!info.canInstall) throw Object.assign(new Error(_t('Esta versión se instala a mano: descárgala desde la web')), { code: 'MANUAL', url: info.url });
  let last = 0;
  const file = await updater.download(info.asset, (done, total) => {
    if (Date.now() - last < 200 && done !== total) return;
    last = Date.now();
    send('update:progress', { done, total });
  });
  send('update:progress', { done: info.asset.size, total: info.asset.size, installing: true });
  await updater.install(file);
  return true;
});

handle('app:settings', () => appSettings());
// Aviso único tras migrar desde el nombre anterior.
handle('app:migration', () => {
  const m = store.getSettings().migratedFrom;
  return m && !m.shown ? m : null;
});
handle('app:ackMigration', () => {
  const st = store.getSettings();
  if (st.migratedFrom) store.saveSettings({ ...st, migratedFrom: { ...st.migratedFrom, shown: true } });
});
handle('app:saveSettings', (s) => {
  const clean = cleanAppSettings({ ...appSettings(), ...s });
  const before = appSettings();
  store.saveSettings({ ...store.getSettings(), app: clean });
  if (clean.pollSeconds !== before.pollSeconds) schedulePoll();
  if (clean.language !== before.language) { applyLang(); addSettingsMenu(); }
  if (clean.appearance !== before.appearance) applyAppearance();
  if (clean.menuBar !== before.menuBar || clean.appMode !== before.appMode) applyMenuBar();
  if (clean.appMode !== before.appMode) {
    schedulePoll();
    // al pasar a solo terminal se cierran las conexiones de vigilancia (las terminales van aparte)
    if (clean.appMode === 'terminal') for (const s of store.listServers()) stopServer(s.id).catch(() => {});
    else for (const s of activeServers()) { polling.set(s.id, { busy: false, nextTry: 0 }); pollOne(s.id); }
  }
  if (JSON.stringify(clean.tray) !== JSON.stringify(before.tray)) {
    tray.webContents()?.send('tray:config', clean.tray);
    updateTrayBadge();
  }
  if (clean.language !== before.language) tray.webContents()?.reload();
  return clean;
});
handle('app:lang', () => currentLang());

// ---------- IPC: widget de la barra de menús ----------
handle('tray:open', (route) => { tray.hide(); openRoute(route); });
handle('tray:state', () => ({
  servers: activeServers().map((s) => ({ id: s.id, name: s.name, host: s.ssh.host, user: s.ssh.username, status: status.get(s.id) || { state: 'connecting' } })),
  stats: Object.fromEntries(lastStats),
  extras: Object.fromEntries([...extras].map(([id, x]) => [id, { summary: x.summary || null, updates: x.updates || null }])),
  alerts: alerts.list(),
  config: appSettings().tray,
  profiles: profileList(),
  locked: isLocked(store.activeProfileId()),
}));
// Abrir RaxoShell al iniciar sesión en el Mac
handle('app:loginItem', () => app.getLoginItemSettings().openAtLogin);
handle('app:setLoginItem', (on) => { app.setLoginItemSettings({ openAtLogin: !!on }); return app.getLoginItemSettings().openAtLogin; });
handle('tray:resize', (height) => tray.resize(height));
handle('tray:quit', () => app.quit());

// ---------- IPC: errores, sugerencias y solicitudes ----------
handle('feedback:info', () => ({ configured: !!feedback.config.feedbackUrl, portalUrl: feedback.config.portalUrl }));
handle('feedback:preview', (input) => feedback.preview(input, currentLang()));
handle('feedback:submit', async (input) => {
  const id = feedback.submit(input, currentLang());
  const r = await feedback.flush();
  return { id, configured: r.configured, sent: feedback.list().find((x) => x.id === id)?.status === 'sent' };
});
handle('feedback:list', () => feedback.list());
handle('feedback:retry', (id) => feedback.retry(id));
handle('feedback:delete', (id) => feedback.remove(id));
handle('feedback:copy', (id) => feedback.asText(id));
handle('feedback:openPortal', () => feedback.config.portalUrl && eShell.openExternal(feedback.config.portalUrl));
ipcMain.on('feedback:error', (_e, source, message) => feedback.recordError(String(source || 'interfaz').slice(0, 40), { message: String(message || '').slice(0, 1000) }));
process.on('unhandledRejection', (err) => feedback.recordError('main', err));
handle('app:dataInfo', () => ({ dir: app.getPath('userData'), history: history.info(), servers: store.listServers().length }));
handle('app:clearHistory', () => history.clearAll());
handle('app:revealData', () => eShell.openPath(app.getPath('userData')));

// ---------- IPC: terminales ----------

const terms = new Map(); // termId -> stream
const termOwner = new Map(); // termId -> webContents de la ventana que la abrió
let termSeq = 0;

function closeTermsOf(wc) {
  for (const [tid, owner] of termOwner) {
    if (owner !== wc) continue;
    try { terms.get(tid)?.close(); } catch { /* ya cerrada */ }
    terms.delete(tid);
    termOwner.delete(tid);
  }
}

// Los datos de cada terminal van solo a la ventana que la abrió
ipcMain.handle('term:open', async (e, id, cols, rows) => {
  try {
    // Por defecto, una conexión por terminal (sesión nueva con su mensaje de bienvenida); si no, un canal
    // dentro de la conexión que ya está abierta (más rápido de abrir).
    const stream = appSettings().termNewConnection ? await ssh.shellSession(id, cols, rows) : await ssh.shell(id, cols, rows);
    const termId = `t${++termSeq}`;
    const owner = e.sender;
    const decoder = new StringDecoder('utf8');
    const out = (ch, ...a) => { if (!owner.isDestroyed()) owner.send(ch, ...a); };
    terms.set(termId, stream);
    termOwner.set(termId, owner);
    stream.on('data', (d) => out('term:data', termId, decoder.write(d)));
    stream.stderr.on('data', (d) => out('term:data', termId, d.toString()));
    stream.on('close', () => {
      terms.delete(termId);
      termOwner.delete(termId);
      out('term:exit', termId);
    });
    return { ok: true, value: termId };
  } catch (err) {
    feedback.recordError('term:open', { message: ssh.friendlyError(err) });
    return { ok: false, error: ssh.friendlyError(err), code: err.code };
  }
});

// ---------- Escritorio remoto (VNC) ----------
// El visor (noVNC) habla con el servidor VNC por un canal dentro de la conexión SSH: no se abre ningún puerto.
const vncs = new Map(); // vid -> { stream, owner }
let vncSeq = 0;
function closeVncOf(wc) {
  for (const [vid, v] of vncs) if (!wc || v.owner === wc) { try { v.stream.close(); } catch { /* ya cerrado */ } vncs.delete(vid); }
}
ipcMain.handle('vnc:open', async (e, serverId, port, host) => {
  try {
    const p = Number(port);
    if (!Number.isInteger(p) || p < 1 || p > 65535) throw new Error(_t('Puerto no válido: {0}', port));
    const h = /^[\w.:-]+$/.test(host || '') ? host : '127.0.0.1';
    const client = await ssh.connect(serverId);
    const stream = await new Promise((resolve, reject) => client.forwardOut('127.0.0.1', 0, h, p, (err, st) => (err ? reject(new Error(
      /refused/i.test(err.message) ? _t('No hay ningún servidor VNC escuchando en {0}:{1}', h, p) : err.message)) : resolve(st))));
    const vid = `v${++vncSeq}`;
    const owner = e.sender;
    vncs.set(vid, { stream, owner });
    stream.on('data', (d) => { if (!owner.isDestroyed()) owner.send('vnc:data', vid, d); });
    stream.on('close', () => { vncs.delete(vid); if (!owner.isDestroyed()) owner.send('vnc:closed', vid); });
    stream.on('error', () => {});
    if (!owner.__vncHooked) { owner.__vncHooked = true; owner.on('destroyed', () => closeVncOf(owner)); owner.on('did-start-loading', () => closeVncOf(owner)); }
    return { ok: true, value: vid };
  } catch (err) {
    return { ok: false, error: ssh.friendlyError(err), code: err.code };
  }
});
// Conexión VNC directa desde este Mac (sin SSH; VNC no va cifrado: para la red local o una VPN)
ipcMain.handle('vnc:openDirect', async (e, host, port) => {
  try {
    const p = Number(port);
    if (!/^[\w.:-]+$/.test(host || '') || !Number.isInteger(p) || p < 1 || p > 65535) throw new Error(_t('Host o puerto no válido'));
    const sock = await new Promise((resolve, reject) => {
      const s = require('net').connect({ host, port: p, timeout: 10000 });
      s.once('connect', () => { s.setTimeout(0); resolve(s); });
      s.once('timeout', () => { s.destroy(); reject(new Error(_t('{0}:{1} no responde', host, p))); });
      s.once('error', (err) => reject(new Error(err.code === 'ECONNREFUSED' ? _t('No hay ningún servidor VNC escuchando en {0}:{1}', host, p)
        : err.code === 'ENOTFOUND' ? _t('No se encontró {0}', host) : ssh.friendlyError(err))));
    });
    const vid = `v${++vncSeq}`;
    const owner = e.sender;
    // misma forma que un canal SSH: write / close
    const stream = { write: (b) => sock.write(b), close: () => sock.destroy() };
    vncs.set(vid, { stream, owner });
    sock.on('data', (d) => { if (!owner.isDestroyed()) owner.send('vnc:data', vid, d); });
    sock.on('close', () => { vncs.delete(vid); if (!owner.isDestroyed()) owner.send('vnc:closed', vid); });
    sock.on('error', () => {});
    if (!owner.__vncHooked) { owner.__vncHooked = true; owner.on('destroyed', () => closeVncOf(owner)); owner.on('did-start-loading', () => closeVncOf(owner)); }
    return { ok: true, value: vid };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});
handle('clip:read', () => require('electron').clipboard.readText());
handle('clip:write', (text) => require('electron').clipboard.writeText(String(text || '')));
// ---------- Escritorio remoto de Windows (RDP) con la app «Windows App» de Microsoft ----------
// RaxoShell no habla RDP: crea (si hace falta) un túnel SSH al puerto 3389, escribe un archivo .rdp y lo abre con
// Windows App (antes «Microsoft Remote Desktop»), que es el cliente RDP de referencia en Mac.
const RDP_APPS = ['Windows App.app', 'Microsoft Remote Desktop.app'];
// Linux: Remmina (abre archivos .rdp con -c)
function remminaPath() {
  for (const p of ['/usr/bin/remmina', '/usr/local/bin/remmina', '/snap/bin/remmina', '/var/lib/flatpak/exports/bin/org.remmina.Remmina', path.join(os.homedir(), '.local/share/flatpak/exports/bin/org.remmina.Remmina')]) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}
function rdpApp() {
  if (process.platform === 'linux') return remminaPath() ? 'Remmina' : null;
  // Windows: su propio cliente (Conexión a Escritorio remoto, mstsc) abre los .rdp
  if (IS_WIN) return fs.existsSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'mstsc.exe')) ? _t('Conexión a Escritorio remoto') : null;
  for (const dir of ['/Applications', path.join(os.homedir().replace(/\/Library\/Containers\/[^/]+\/Data$/, ''), 'Applications')]) {
    for (const a of RDP_APPS) if (fs.existsSync(path.join(dir, a))) return a.replace(/\.app$/, '');
  }
  return null;
}
// ¿Responde algo en ese puerto? (directo desde el Mac o a través del servidor)
function probeDirect(host, port) {
  return new Promise((resolve) => {
    const s = require('net').connect({ host, port, timeout: 7000 });
    s.once('connect', () => { s.destroy(); resolve(null); });
    s.once('timeout', () => { s.destroy(); resolve('TIMEOUT'); });
    s.once('error', (e) => resolve(e.code || e.message));
  });
}
async function probeVia(serverId, host, port) {
  const client = await ssh.connect(serverId);
  return new Promise((resolve) => client.forwardOut('127.0.0.1', 0, host, port, (err, st) => {
    if (err) return resolve(/refused/i.test(err.message) ? 'ECONNREFUSED' : err.message);
    st.close();
    resolve(null);
  }));
}
handle('rdp:app', () => rdpApp());
handle('rdp:getApp', () => eShell.openExternal(process.platform === 'linux' ? 'https://remmina.org/how-to-install-remmina/' : 'macappstore://apps.apple.com/app/id1295203466'));
// target: { desktop } o { host, port, via, username, name }
async function openRdp(target) {
  let t = target || {};
  if (t.desktop) { const d = store.getDesktop(t.desktop); t = { ...d, via: d.viaServerId }; store.touchDesktop(d.id); }
  const host = String(t.host || '').trim();
  const port = Number(t.port) || 3389;
  if (!/^[\w.:-]+$/.test(host)) throw new Error(_t('Host no válido'));
  const appName = rdpApp();
  if (!appName) throw Object.assign(new Error(process.platform === 'linux' ? _t('Para abrir escritorios de Windows hace falta Remmina (por ejemplo: sudo apt install remmina remmina-plugin-rdp).') : _t('Para abrir escritorios de Windows hace falta la app gratuita «Windows App» de Microsoft.')), { code: 'NO_RDP_APP' });
  // comprobar antes de abrir, para dar un error claro en vez de que Windows App se quede esperando
  const err = t.via ? await probeVia(t.via, host, port) : await probeDirect(host, port);
  if (err) {
    const where = t.via ? _t('desde {0}', (() => { try { return store.getServer(t.via).name; } catch { return '?'; } })()) : _t('desde este Mac');
    if (err === 'ECONNREFUSED') throw new Error(_t('{0}:{1} rechaza la conexión ({2}). ¿Está activado «Escritorio remoto» en Windows y su firewall permite el puerto {1}?', host, port, where));
    if (err === 'TIMEOUT' || /timed out/i.test(err)) throw new Error(_t('{0}:{1} no responde ({2}). ¿Está encendido el PC y es esa la IP?', host, port, where));
    if (err === 'ENOTFOUND') throw new Error(_t('No se encontró {0}', host));
    throw new Error(`${host}:${port} · ${err}`);
  }
  // a través de un servidor: túnel local 127.0.0.1:puerto aleatorio → host:3389 visto desde el servidor
  const addr = t.via ? `127.0.0.1:${await ssh.tunnel(t.via, host, port)}` : `${host}:${port}`;
  const safe = String(t.name || `${host}`).replace(/[^\w .-]/g, '_').slice(0, 60) || 'Escritorio';
  const dir = path.join(app.getPath('temp'), 'raxoshell-rdp');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, `${safe}.rdp`);
  const lines = [
    `full address:s:${addr}`,
    t.username ? `username:s:${t.username}` : null,
    'prompt for credentials on client:i:1',
    'screen mode id:i:1', 'dynamic resolution:i:1', 'smart sizing:i:1', 'session bpp:i:32',
    'redirectclipboard:i:1', 'audiomode:i:0', 'autoreconnection enabled:i:1',
  ].filter(Boolean);
  fs.writeFileSync(file, lines.join('\r\n') + '\r\n', { mode: 0o600 });
  if (process.platform === 'linux') {
    require('child_process').spawn(remminaPath(), ['-c', file], { detached: true, stdio: 'ignore' }).unref();
  } else {
    const r = await eShell.openPath(file);
    if (r) throw new Error(r);
  }
  return { app: appName, address: addr, tunneled: !!t.via };
}
handle('rdp:open', openRdp);

// Escritorio de un servidor Windows: su propio Escritorio remoto, por el túnel SSH (127.0.0.1:3389 visto desde
// el servidor). No hace falta abrir el puerto 3389 a internet.
const RDP_STATE_PS = "$ts = Get-ItemProperty 'HKLM:\\System\\CurrentControlSet\\Control\\Terminal Server'; " +
  "[pscustomobject]@{ off = [int]$ts.fDenyTSConnections; edition = (Get-CimInstance Win32_OperatingSystem).Caption } | ConvertTo-Json -Compress";
handle('rdp:server', async (id) => {
  if (!(await winhost.isWin(id))) throw new Error(_t('El Escritorio remoto de Windows es para servidores Windows'));
  const s = store.getServer(id);
  const err = await probeVia(id, '127.0.0.1', 3389);
  if (err) {
    const st = winhost.json((await winhost.ps(id, RDP_STATE_PS, 30000).catch(() => ({ stdout: '' }))).stdout) || {};
    if (/\bHome\b/i.test(st.edition || '')) throw Object.assign(new Error(_t('{0} es Windows Home, que no admite Escritorio remoto: hace falta Windows Pro, Enterprise o Server.', s.name)), { code: 'RDP_HOME' });
    if (st.off === 1) throw Object.assign(new Error(_t('El Escritorio remoto está desactivado en {0}.', s.name)), { code: 'RDP_OFF' });
    throw new Error(_t('El Escritorio remoto de {0} no responde ({1}).', s.name, err));
  }
  return openRdp({ host: '127.0.0.1', port: 3389, via: id, username: s.ssh.username, name: s.name });
});
// Activar el Escritorio remoto en un servidor Windows (lo mismo que Configuración → Sistema → Escritorio remoto).
// No se toca el firewall: RaxoShell entra por el túnel SSH, así que el puerto 3389 sigue cerrado hacia fuera.
handle('rdp:enableOnServer', async (id) => {
  if (!(await winhost.isWin(id))) throw new Error(_t('El Escritorio remoto de Windows es para servidores Windows'));
  const r = await winhost.ps(id, "Set-ItemProperty 'HKLM:\\System\\CurrentControlSet\\Control\\Terminal Server' -Name fDenyTSConnections -Value 0; " +
    "Start-Service TermService -ErrorAction SilentlyContinue; Start-Sleep -Seconds 2; 'OK'", 60000);
  if (!/OK/.test(r.stdout)) throw new Error(/denied|denegado|privilege|privilegio/i.test(r.stderr) ? _t('Hace falta un usuario administrador de Windows para activarlo') : (r.stderr.trim().split('\n').pop() || _t('No se pudo activar')));
});
handle('desktops:list', () => store.listDesktops());
handle('desktops:get', (id) => store.getDesktop(id));
handle('desktops:save', (d) => store.saveDesktop(d));
handle('desktops:setPassword', (id, pw) => store.setDesktopPassword(id, pw));
handle('desktops:touch', (id) => store.touchDesktop(id));
handle('desktops:delete', (id) => store.deleteDesktop(id));
ipcMain.on('vnc:write', (_e, vid, data) => vncs.get(vid)?.stream.write(Buffer.from(data)));
ipcMain.on('vnc:close', (_e, vid) => { const v = vncs.get(vid); if (v) { try { v.stream.close(); } catch { /* ya cerrado */ } vncs.delete(vid); } });
// Puertos VNC que escuchan en el servidor (5900–5999 o programas *vnc*)
handle('vnc:detect', async (id) => (await remote.listeningPorts(id)).filter((p) => p.proto === 'tcp' && ((p.port >= 5900 && p.port <= 5999) || /vnc/i.test(p.process || ''))));
handle('vnc:config', (id) => store.getVnc(id));
handle('vnc:saveConfig', (id, cfg) => store.setVnc(id, cfg || {}));

// Ventanas aparte
handle('win:openTerminals', (serverId) => { openExtraWindow('terminals', { server: serverId || null }); });
// target: id de servidor (texto) o { desktop } / { host, port, via }
handle('win:openVnc', (target) => { openExtraWindow('vnc', typeof target === 'string' ? { server: target } : target || {}); });
// Desde una ventana aparte: abrir algo en la principal
handle('win:openMain', (route) => openRoute(route || { view: 'overview' }));

ipcMain.on('term:write', (_e, termId, data) => terms.get(termId)?.write(data));
ipcMain.on('term:resize', (_e, termId, cols, rows) => terms.get(termId)?.setWindow(rows, cols, 0, 0));
ipcMain.on('term:close', (_e, termId) => terms.get(termId)?.close());

// ---------- IPC: Postgres y Redis ----------

handle('pg:databases', (id) => db.pgDatabases(id));
handle('pg:tables', (id, d) => db.pgTables(id, d));
handle('pg:columns', (id, d, schema, table) => db.pgColumns(id, d, schema, table));
handle('pg:query', (id, d, sql) => db.pgQuery(id, d, sql));
handle('pg:triggerSet', (id, d, schema, table, name, on) => db.pgTriggerSet(id, d, schema, table, name, on));
handle('pg:triggersSetAll', (id, d, schema, table, on) => db.pgTriggersSetAll(id, d, schema, table, on));
handle('pg:dropTrigger', (id, d, schema, table, name) => db.pgDropTrigger(id, d, schema, table, name));
handle('pg:dropFunction', (id, d, oid) => db.pgDropFunction(id, d, oid));
handle('pg:functions', (id, d) => db.pgFunctions(id, d));
handle('pg:triggers', (id, d) => db.pgTriggers(id, d));
handle('pg:function', (id, d, oid) => db.pgFunction(id, d, oid));
handle('pg:tableInfo', (id, d, schema, table) => db.pgTableInfo(id, d, schema, table));
handle('pg:browse', (id, d, schema, table, opt) => db.pgBrowse(id, d, schema, table, opt));
handle('pg:cancel', (id, d) => db.pgCancel(id, d));
handle('pg:overview', (id, d) => db.pgOverview(id, d));
handle('pg:kill', (id, d, pid, terminate) => db.pgKill(id, d, pid, terminate));
handle('pg:apply', (id, d, schema, table, ops) => db.pgApply(id, d, schema, table, ops));
handle('pg:connections', (id, d) => db.pgConnections(id, d));
handle('pg:export', async (name, content) => {
  const r = await dialog.showSaveDialog(win, { title: _t('Exportar'), defaultPath: path.join(app.getPath('downloads'), name) });
  if (r.canceled) return null;
  require('fs').writeFileSync(r.filePath, content);
  return r.filePath;
});

handle('redis:info', (id) => db.redisInfo(id));
handle('redis:scan', (id, d, pattern, cursor) => db.redisScan(id, d, pattern, cursor));
handle('redis:get', (id, d, key) => db.redisGet(id, d, key));
handle('redis:setString', (id, d, key, value) => db.redisSetString(id, d, key, value));
handle('redis:delete', (id, d, key) => db.redisDelete(id, d, key));
handle('redis:command', (id, d, line) => db.redisCommand(id, d, line));

// ---------- IPC: sudo, servicios, Docker, logs ----------

handle('sudo:set', (id, pw) => remote.setSudo(id, pw));
handle('sudo:clear', (id) => remote.clearSudo(id));
handle('services:list', (id) => onWin(id, () => winhost.services(id), () => remote.services(id)));
handle('services:enabled', (id, force) => onWin(id, () => winhost.serviceEnabled(id), () => remote.serviceEnabled(id, force)));
handle('services:state', (id, unit) => onWin(id, () => winhost.serviceState(id, unit), () => remote.serviceState(id, unit)));
handle('docker:stats', (id) => remote.containerStats(id));
handle('services:action', (id, unit, action) => onWin(id, () => winhost.serviceAction(id, unit, action), () => remote.serviceAction(id, unit, action)));
handle('docker:list', async (id) => { await notOnWin(id); return remote.containers(id); });
handle('procs:list', (id) => onWin(id, () => winhost.processes(id), () => remote.processes(id)));
handle('cron:list', async (id) => { await notOnWin(id); return remote.scheduled(id); });
handle('cron:save', (id, text, asRoot) => remote.saveCrontab(id, text, !!asRoot));
handle('users:list', async (id) => { await notOnWin(id); return remote.usersInfo(id); });
handle('users:action', (id, action, params) => remote.userAction(id, action, params));
handle('security:check', async (id, strict) => { await notOnWin(id); return remote.security(id, { strict: !!strict }); });
handle('procs:signal', (id, pid, sig) => onWin(id, () => winhost.signalProcess(id, pid, sig), () => remote.signalProcess(id, pid, sig)));
handle('docker:action', (id, cid, action) => remote.containerAction(id, cid, action));
handle('docker:mode', (id) => remote.dockerMode(id));
handle('docker:inspect', (id, cid) => remote.containerInspect(id, cid));
handle('docker:stacks', (id) => remote.stacks(id));
handle('docker:composeCommand', (id, project, action) => remote.composeCommand(id, project, action));
handle('docker:images', (id) => remote.images(id));
handle('docker:volumes', (id) => remote.volumes(id));
handle('docker:df', (id) => remote.dockerDf(id));
handle('docker:remove', (id, kind, target, force) => remote.dockerRemove(id, kind, target, force));
handle('docker:pruneCommand', (id, what) => remote.pruneCommand(id, what));
handle('logs:start', (id, kind, target, opts) =>
  remote.startLogs(id, kind, target, (logId, data) => send('logs:data', logId, data), (logId) => send('logs:end', logId), opts));
ipcMain.on('logs:stop', (_e, logId) => remote.stopLogs(logId));

// ---------- IPC: archivos ----------

handle('files:list', (id, dir, sudo) => files.list(id, dir, sudo));
handle('files:exists', (id, paths) => files.exists(id, paths));
handle('files:search', (id, base, query, opts) => files.search(id, base, query, opts));
handle('files:read', (id, p, sudo) => files.read(id, p, sudo));
handle('files:write', (id, p, text, opts) => files.write(id, p, text, opts));
handle('files:mkdir', (id, p, sudo) => files.mkdir(id, p, sudo));
handle('files:touch', (id, p, sudo) => files.touch(id, p, sudo));
handle('files:rename', (id, from, to, sudo) => files.rename(id, from, to, sudo));
handle('files:remove', (id, p, sudo) => files.remove(id, p, sudo));
handle('files:diskUsage', (id, dir, sudo) => files.diskUsage(id, dir, sudo));
handle('files:chmod', (id, p, mode, rec, sudo) => files.chmod(id, p, mode, rec, sudo));
handle('files:chown', (id, p, owner, rec, sudo) => files.chown(id, p, owner, rec, sudo));
handle('files:pickUpload', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: _t('Subir al servidor'),
    buttonLabel: _t('Subir'),
    properties: ['openFile', 'openDirectory', 'multiSelections'],
  });
  return r.canceled ? [] : r.filePaths;
});
handle('files:upload', (id, localPath, destDir, sudo) => files.upload(id, localPath, destDir, sudo));
handle('files:download', async (id, remotePath, opts = {}) => {
  const name = path.posix.basename(remotePath);
  let target;
  if (opts.isDir) {
    const r = await dialog.showOpenDialog(win, {
      title: _t('Descargar la carpeta «{0}» en…', name),
      buttonLabel: _t('Descargar aquí'),
      defaultPath: app.getPath('downloads'),
      properties: ['openDirectory', 'createDirectory'],
    });
    if (r.canceled) return null;
    target = r.filePaths[0];
    return files.download(id, remotePath, target, opts);
  }
  const r = await dialog.showSaveDialog(win, { title: _t('Descargar'), defaultPath: path.join(app.getPath('downloads'), name) });
  if (r.canceled) return null;
  return files.download(id, remotePath, r.filePath, opts);
});
handle('files:reveal', (p) => eShell.showItemInFolder(p));
ipcMain.on('files:cancel', (_e, xid) => files.cancel(xid));
files.events.on('progress', (xid, data) => send('files:progress', xid, data));

// ---------- IPC: historial y alertas ----------

handle('history:get', (id, rangeMs) => history.query(id, rangeMs));
handle('alerts:list', () => alerts.list());
handle('alerts:settings', () => alerts.settings());
handle('alerts:saveSettings', (s) => alerts.saveSettings(s));
handle('alerts:test', () => alerts.test());
// Abre Ajustes del Sistema → Notificaciones (en la ficha de RaxoShell si macOS lo permite)
handle('alerts:openSystemSettings', () => eShell.openExternal(IS_WIN ? 'ms-settings:notifications'
  : `x-apple.systempreferences:com.apple.Notifications-Settings.extension?id=${app.isPackaged ? 'local.raxoshell.app' : 'local.raxoshell.dev'}`));
handle('alerts:dismiss', (keys) => alerts.dismiss(Array.isArray(keys) ? keys.map(String) : null));
handle('alerts:clearLog', () => alerts.clearLog());

alerts.events.on('change', (data) => {
  send('alerts:change', data);
  if (app.dock) app.dock.setBadge(data.active.length ? String(data.active.length) : '');
  updateTrayBadge();
});
alerts.events.on('click', (id) => {
  if (!win || win.isDestroyed()) createWindow();
  win.show();
  win.focus();
  send('navigate', { view: 'server', id, tab: 'resumen' });
});

// ---------- Ciclo de vida ----------

app.setName('RaxoShell');
if (process.env.PANEL_DATA_DIR) app.setPath('userData', process.env.PANEL_DATA_DIR);
// Idioma: el elegido en Ajustes o, en «Automático», el del Mac.
const i18n = require('../i18n/i18n');
function currentLang() {
  const l = appSettings().language;
  if (l === 'es' || l === 'en') return l;
  return /^es\b/i.test(app.getLocale() || '') ? 'es' : 'en';
}
function applyLang() {
  i18n.setLang(currentLang(), require('../i18n/en'));
}
ipcMain.on('app:lang', (e) => { e.returnValue = currentLang(); });

// Apariencia: «auto» sigue a macOS. La ventana lo recibe como prefers-color-scheme (y los diálogos y menús nativos también).
function applyAppearance() {
  const a = appSettings().appearance;
  nativeTheme.themeSource = a === 'dark' || a === 'light' ? a : 'system';
}

// «Ajustes…» (⌘,) en el menú de la app, como en cualquier app de Mac.
let settingsItems = [];
let helpItems = [];
function addSettingsMenu() {
  if (!IS_MAC) return; // Windows/Linux no tienen menú de app (Ctrl+, abre Ajustes desde la ventana)
  const menu = Menu.getApplicationMenu();
  const appMenu = menu?.items[0]?.submenu;
  if (!appMenu) return;
  // al cambiar de idioma se vuelve a crear: quitar los anteriores
  for (const it of settingsItems) { const i = appMenu.items.indexOf(it); if (i >= 0) appMenu.items.splice(i, 1); }
  // «Acerca de RaxoShell» abre nuestra ventana (créditos, sponsors, licencias) en vez del panel estándar
  const aboutIdx = appMenu.items.findIndex((it) => it.role === 'about' || it.__raxoAbout);
  if (aboutIdx >= 0) {
    const about = new MenuItem({ label: _t('Acerca de RaxoShell'), click: () => openRoute({ about: true }) });
    about.__raxoAbout = true;
    appMenu.items.splice(aboutIdx, 1);
    appMenu.insert(aboutIdx, about);
  }
  const item = new MenuItem({ label: _t('Ajustes…'), accelerator: 'Cmd+,', click: () => {
    if (!win || win.isDestroyed()) createWindow();
    win.show();
    send('navigate', { view: 'settings' });
  } });
  const sep = new MenuItem({ type: 'separator' });
  appMenu.insert(2, item);
  appMenu.insert(3, sep);
  settingsItems = [item, sep];
  // Ayuda → Reportar un problema / Enviar una sugerencia
  const help = menu.items.find((m) => m.role === 'help')?.submenu;
  if (help) {
    for (const it of helpItems) { const i = help.items.indexOf(it); if (i >= 0) help.items.splice(i, 1); }
    const go = (type) => () => { if (!win || win.isDestroyed()) createWindow(); win.show(); send('navigate', { view: 'feedback', type }); };
    helpItems = [
      new MenuItem({ label: _t('Reportar un problema…'), click: go('bug') }),
      new MenuItem({ label: _t('Enviar una sugerencia o solicitud…'), click: go('idea') }),
    ];
    helpItems.forEach((it, i) => help.insert(i, it));
  }
  Menu.setApplicationMenu(menu);
}

app.whenReady().then(() => {
  step('ready');
  // La app se llamaba «Panel»: traer servidores, historial y preferencias (solo la primera vez).
  if (!process.env.PANEL_DATA_DIR && !ssh.SANDBOXED) {
    // primero el nombre más reciente; si no estaba, el anterior
    for (const old of ['ShellDeck', 'Panel']) {
      try { if (require('./migrate').fromOldName(old)) break; } catch (e) { console.error('migración', old, e); }
    }
  }
  step('migración hecha');
  // Un fallo en un paso secundario no debe impedir que se abra la ventana: se apunta en main.log y se sigue
  const safe = (name, fn) => { try { fn(); } catch (e) { logMain(`arranque (${name}):`, e); } };
  safe('idioma', applyLang);
  safe('apariencia', applyAppearance);
  try { store.migrateInlineKeys(keys.describe); } catch (e) { console.error('llavero', e); }
  step('llavero');
  schedulePoll();
  safe('menú', addSettingsMenu);
  step('menú');
  safe('bandeja', applyMenuBar);
  step('bandeja');
  // bloquear los perfiles con PIN al bloquear la pantalla o suspender el Mac
  powerMonitor.on('lock-screen', () => { if (appSettings().lockOnSleep) lockAll(); });
  powerMonitor.on('suspend', () => { if (appSettings().lockOnSleep) lockAll(); });
  powerMonitor.on('resume', () => { resumedAt = Date.now(); });
  // reportes pendientes: al arrancar y cada 30 min (por si el portal no estaba disponible)
  setTimeout(() => feedback.flush().catch(() => {}), 10000);
  setInterval(() => feedback.flush().catch(() => {}), 30 * 60000);
  // Windows/Linux: sin menú de app (sus atajos Ctrl+R, Ctrl+W… chocarían con la terminal); Ctrl+, abre Ajustes desde la ventana
  if (!IS_MAC) Menu.setApplicationMenu(null);
  step('creando la ventana');
  createWindow();
  step('ventana creada');
  if (IS_WIN) app.on('second-instance', () => {
    if (!win || win.isDestroyed()) createWindow();
    else { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
  });
  // Clic en el Dock o abrir la app desde Aplicaciones: volver a mostrar la ventana principal.
  // (No vale contar ventanas: el panel del widget de la barra de menús también es una.)
  app.on('activate', () => {
    if (!win || win.isDestroyed()) createWindow();
    else { if (win.isMinimized()) win.restore(); win.show(); }
  });
});

// Mac: la app sigue en el Dock y la barra de menús. Windows/Linux: sigue en la bandeja del sistema si está activada
// (para vigilar, avisar y hacer las copias programadas); si no, se cierra.
const keepsInTray = () => !IS_MAC && appSettings().menuBar && appSettings().appMode !== 'terminal';
app.on('window-all-closed', () => {
  if (IS_MAC) return;
  if (!keepsInTray()) app.quit();
});
// Al cerrar la ventana principal en Windows con la bandeja activa: avisar una vez de que sigue abierta
let trayHinted = false;
let trayHintNote = null; // referencia: si no, el recolector la cierra antes de mostrarse
function trayHint() {
  if (trayHinted || !keepsInTray()) return;
  trayHinted = true;
  try {
    const { Notification } = require('electron');
    if (!Notification.isSupported()) return;
    trayHintNote = new Notification({ title: 'RaxoShell', body: _t('RaxoShell sigue abierta en la bandeja del sistema. Para cerrarla del todo: clic derecho en su icono → Salir.') });
    trayHintNote.show();
  } catch { /* sin notificaciones */ }
}

let quitting = false;
app.on('before-quit', () => {
  quitting = true;
  tunnels.stopAll();
  try { history.close(); } catch { /* ya cerrada */ }
  ssh.closeAll();
});
