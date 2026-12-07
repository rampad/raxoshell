/* Utilidades compartidas y estado global de la interfaz. */

// Plataforma: en Windows la tecla principal de los atajos es Ctrl (en Mac, ⌘) y la ventana dibuja sus propios botones.
const IS_WIN = /Windows/.test(navigator.userAgent);
const IS_MAC = !IS_WIN && /Mac/.test(navigator.userAgent);
const IS_LINUX = !IS_WIN && !IS_MAC;
document.documentElement.classList.add(IS_WIN ? 'os-win' : IS_MAC ? 'os-mac' : 'os-linux');
if (!IS_MAC) document.documentElement.classList.add('os-frameless'); // ventana sin marco (Windows y Linux)
// ¿Está pulsada la tecla principal? (⌘ en Mac, Ctrl en Windows/Linux)
const modKey = (e) => (IS_MAC ? e.metaKey : e.ctrlKey);
// Servidores Windows (OpenSSH): State.platform[id] = 'windows' | 'linux' (se sabe al conectar)
const isWinServer = (id) => State.platform?.[id] === 'windows';
// Ruta SFTP de Windows (/C:/Users/ana) → ruta de Windows (C:\Users\ana)
const winPath = (p) => String(p || '').replace(/^\/([A-Za-z]:)/, '$1').replace(/\//g, '\\') || '\\';

// Tema claro/oscuro: el proceso principal fija la preferencia (Ajustes → Apariencia o macOS) y aquí llega
// como prefers-color-scheme. Al cambiar se redibujan las gráficas (leen los colores al pintar).
const themeQuery = window.matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  document.documentElement.dataset.theme = themeQuery.matches ? 'dark' : 'light';
}
applyTheme();
themeQuery.addEventListener('change', () => {
  applyTheme();
  if (typeof Terms !== 'undefined' && State.appSettings) Terms.applySettings(State.appSettings); // tema de terminal «Automático»
  if (typeof App !== 'undefined' && App.current) {
    if (State.route?.view === 'server' || State.route?.view === 'overview') App.go(State.route);
    else App.notifyAll();
  }
});

// Crea elementos: h('div', { class: 'x', onclick: fn }, 'texto', otroNodo)
function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'value' || k === 'checked' || k === 'selected' || (k in el && typeof v !== 'string')) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

// Como el.replaceChildren(), pero sin escribir «null» por los hijos opcionales (null/undefined/false).
function fill(el, ...kids) {
  el.replaceChildren(...kids.flat().filter((k) => k !== null && k !== undefined && k !== false));
  return el;
}

// Iconos SVG de trazo (estilo Lucide), para que se vean igual en todos los botones.
const ICONS = {
  refresh: 'M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  play: 'M6 4l14 8-14 8z',
  plus: 'M12 5v14M5 12h14',
  trash: 'M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6',
  terminal: 'M4 17l6-5-6-5M12 19h8',
  disk: 'M22 12H2M5.5 5h13l3.5 7v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-6zM6 16h.01M10 16h.01',
  gauge: 'M12 14l4-4M3.3 19a10 10 0 1 1 17.4 0',
  sun: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  moon: 'M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z',
  chat: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z',
  bug: 'M9 7h6a3 3 0 0 1 3 3v4a6 6 0 0 1-12 0v-4a3 3 0 0 1 3-3zM12 11v10M9 7l-1-3M15 7l1-3M3 13h3M18 13h3M4 8l3 2M20 8l-3 2M4 20l3-2M20 20l-3-2',
  bulb: 'M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2z',
  sparkle: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9z',
  layout1: 'M3 4h18v16H3z',
  layout2: 'M3 4h18v16H3zM12 4v16',
  layout4: 'M3 4h18v16H3zM12 4v16M3 12h18',
  panelBottom: 'M3 4h18v16H3zM3 14h18',
  database: 'M12 8c4.4 0 8-1.3 8-3s-3.6-3-8-3-8 1.3-8 3 3.6 3 8 3zM4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3',
  layers: 'M12 2l10 5-10 5L2 7zM2 17l10 5 10-5M2 12l10 5 10-5',
  server: 'M3 4h18v7H3zM3 13h18v7H3zM7 7.5h.01M7 16.5h.01',
  cpu: 'M6 6h12v12H6zM9 9h6v6H9zM9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4',
  memory: 'M3 7h18v10H3zM7 7v10M11 7v10M15 7v10M3 20h18',
  alert: 'M12 9v4M12 17h.01M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z',
  x: 'M18 6L6 18M6 6l12 12',
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  pause: 'M7 4h3v16H7zM14 4h3v16h-3z',
  stop: 'M6 6h12v12H6z',
  eraser: 'M7 21h10M5.5 13.5l6-6 6 6-5.5 5.5H9z',
  services: 'M12 2v4M12 18v4M4.9 4.9l2.8 2.8M16.3 16.3l2.8 2.8M2 12h4M18 12h4M4.9 19.1l2.8-2.8M16.3 7.7l2.8-2.8M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  box: 'M21 8l-9-5-9 5v8l9 5 9-5zM3 8l9 5 9-5M12 13v8',
  bell: 'M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0',
  clock: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 6v6l4 2',
  pie: 'M21.2 15.9A10 10 0 1 1 8 2.8M22 12A10 10 0 0 0 12 2v10z',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-4.3-4.3',
  logs: 'M4 6h16M4 12h16M4 18h10',
  download: 'M12 3v12M7 10l5 5 5-5M5 21h14',
  upload: 'M12 15V3M7 8l5-5 5 5M5 21h14',
  folder: 'M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  folderPlus: 'M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM12 10v6M9 13h6',
  file: 'M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6',
  filePlus: 'M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6M12 12v6M9 15h6',
  home: 'M3 10l9-7 9 7v10a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
  chevLeft: 'M15 18l-6-6 6-6',
  chevDown: 'M6 9l6 6 6-6',
  check: 'M20 6L9 17l-5-5',
  folderOpen: 'M3 7a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v1M3 7v11a2 2 0 0 0 2 2h12.5a2 2 0 0 0 1.9-1.4l2-6A1.5 1.5 0 0 0 20 11H7.4a2 2 0 0 0-1.9 1.4L3 19',
  blank: '',
  fn: 'M10 20c2 0 2.5-2 3-5l1.5-8c.5-2.5 1.2-4 3.5-4M8 10h9',
  zap: 'M13 2L4 14h7l-1 8 9-12h-7z',
  plug: 'M9 2v6M15 2v6M6 8h12v4a6 6 0 0 1-12 0zM12 18v4',
  table: 'M3 4h18v16H3zM3 10h18M3 15h18M9 10v10',
  columns: 'M3 4h18v16H3zM9 4v16M15 4v16',
  code: 'M16 18l6-6-6-6M8 6l-6 6 6 6',
  activity: 'M22 12h-4l-3 9L9 3l-3 9H2',
  filter: 'M3 5h18l-7 8v6l-4 2v-8z',
  key: 'M14.5 9.5a4.5 4.5 0 1 1-1.3-3.2 4.5 4.5 0 0 1 1.3 3.2zM11.3 12.7L4 20M7 17l2 2M5 19l2 2',
  collapse: 'M7 20l5-5 5 5M7 4l5 5 5-5',
  heart: 'M19 14c1.5-1.5 3-3.2 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.8 0-3 .5-4.5 2-1.5-1.5-2.7-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4 3 5.5l7 7z',
  users: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8',
  info: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 16v-4M12 8h.01',
  scale: 'M12 3v18M7 21h10M3 7h2c2 0 5-1 7-2 2 1 5 2 7 2h2M2 16l3-8 3 8c-.9.6-1.9 1-3 1s-2.1-.4-3-1zM16 16l3-8 3 8c-.9.6-1.9 1-3 1s-2.1-.4-3-1z',
  external: 'M15 3h6v6M10 14L21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6',
  link: 'M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7',
  chevRight: 'M9 18l6-6-6-6',
  arrowUp: 'M12 19V5M5 12l7-7 7 7',
  star: 'M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z',
  eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  lock: 'M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4',
  edit: 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z',
  more: 'M12 6h.01M12 12h.01M12 18h.01',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
};

function icon(name) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', name === 'play' ? 'currentColor' : 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  const p = document.createElementNS(NS, 'path');
  p.setAttribute('d', ICONS[name]);
  svg.append(p);
  return svg;
}

// Anillo de progreso (SVG). Devuelve { el, set(pct, centro, sub) }.
function ring(label, color) {
  const NS = 'http://www.w3.org/2000/svg';
  const R = 36;
  const C = 2 * Math.PI * R;
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 84 84');
  const mk = (cls) => {
    const c = document.createElementNS(NS, 'circle');
    c.setAttribute('cx', 42); c.setAttribute('cy', 42); c.setAttribute('r', R);
    c.setAttribute('class', cls);
    svg.append(c);
    return c;
  };
  mk('track');
  const val = mk('val');
  val.style.strokeDasharray = C;
  val.style.strokeDashoffset = C;
  const pct = h('div', { class: 'pct' }, '—');
  const sub = h('div', { class: 'sub' }, ' ');
  const lbl = h('div', { class: 'lbl' }, label);
  const el = h('div', { class: 'gauge' }, h('div', { class: 'ring' }, svg, pct), lbl, sub);
  el.style.setProperty('--gc', color);
  return {
    el,
    setLabel(t) {
      lbl.textContent = t;
    },
    set(p, subText) {
      const v = Math.min(100, Math.max(0, p || 0));
      val.style.strokeDashoffset = C * (1 - v / 100);
      el.style.setProperty('--gc', v >= 90 ? 'var(--bad)' : v >= 75 ? 'var(--warn)' : color);
      pct.textContent = p === null || p === undefined ? '—' : `${Math.round(v)}%`;
      sub.textContent = subText || ' ';
    },
  };
}

function fmtBytes(n, digits = 1) {
  if (n === null || n === undefined || isNaN(n)) return '—';
  const u = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let i = 0;
  while (Math.abs(n) >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(i === 0 ? 0 : digits)} ${u[i]}`;
}

function fmtRate(n) {
  return n === null || n === undefined ? '—' : fmtBytes(n) + '/s';
}

function fmtPct(n) {
  return n === null || n === undefined || isNaN(n) ? '—' : `${n.toFixed(0)}%`;
}

function fmtUptime(sec) {
  if (!sec) return '—';
  const d = Math.floor(sec / 86400);
  const hh = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d) return `${d} d ${hh} h`;
  if (hh) return `${hh} h ${m} min`;
  return `${m} min`;
}

function fmtTtl(ms) {
  if (ms === -1) return _t('sin expiración');
  if (ms === -2) return 'expirada';
  const s = Math.round(ms / 1000);
  if (s < 120) return `${s} s`;
  if (s < 7200) return `${Math.round(s / 60)} min`;
  if (s < 172800) return `${Math.round(s / 3600)} h`;
  return `${Math.round(s / 86400)} d`;
}

function bar(pct) {
  const cls = pct >= 90 ? 'bar bad' : pct >= 75 ? 'bar warn' : 'bar';
  return h('div', { class: cls }, h('i', { style: { width: `${Math.min(100, Math.max(0, pct || 0))}%` } }));
}

function setBar(el, pct) {
  el.className = pct >= 90 ? 'bar bad' : pct >= 75 ? 'bar warn' : 'bar';
  el.firstChild.style.width = `${Math.min(100, Math.max(0, pct || 0))}%`;
}

let toastTimer;
function toast(msg, isError = false) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.className = 'show' + (isError ? ' error' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.className = ''), isError ? 5000 : 2500);
}

function rootDisk(stats) {
  if (!stats || !stats.disks.length) return null;
  return stats.disks.find((d) => d.mount === '/') || stats.disks[0];
}

const STATE_LABEL = { online: _t('En línea'), connecting: _t('Conectando…'), error: _t('Error'), offline: _t('Sin conexión'), paused: _t('Desconectado') };

// Desconectar a mano (deja de intentar conectar) y volver a conectar
const ServerPower = {
  async disconnect(id) {
    try { await api.servers.disconnect(id); toast(_t('{0} desconectado: RaxoShell ya no intentará conectarse', server(id)?.name || '')); }
    catch (e) { toast(e.message, true); }
  },
  async connect(id) {
    toast(_t('Conectando con {0}…', server(id)?.name || ''));
    try { await api.servers.connect(id); } catch (e) { toast(e.message, true); }
  },
};

// Estado global
const State = {
  platform: {}, // id -> 'windows' | 'linux'
  servers: [],
  status: {}, // id -> { state, message }
  stats: {}, // id -> última lectura
  alerts: { active: [], log: [] },
  extras: {}, // id -> { summary, updates }
  hist24: {}, // id -> historial de 24 h (vista general)
  history: {}, // id -> [{ t, cpu, mem, rx, tx }]
  route: { view: 'overview' },
  HISTORY_LEN: 120, // 6 min de lecturas (se recalcula según Ajustes → Actualizar métricas cada)
};

function server(id) {
  return State.servers.find((s) => s.id === id);
}
