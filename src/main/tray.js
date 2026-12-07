// Widget de la barra de menús: icono junto al reloj y un panel con el estado de todos los servidores
// y acceso rápido (abrir, terminal, archivos, logs). El panel se cierra al hacer clic fuera.
const { Tray, BrowserWindow, Menu, nativeImage, screen, app } = require('electron');
const path = require('path');
const { _t } = require('../i18n/i18n');

let tray = null;
let pop = null;
let hooks = {};
let lastBlur = 0;
let profiles = [];

const W = 360;

function icon() {
  // Windows: el icono de color de la app (la plantilla negra del Mac no se vería en la barra de tareas oscura)
  if (process.platform !== 'darwin') return nativeImage.createFromPath(path.join(__dirname, '..', 'renderer', 'icon.png')).resize({ width: 32, height: 32 });
  const img = nativeImage.createFromPath(path.join(__dirname, '..', 'assets', 'trayTemplate.png'));
  img.setTemplateImage(true); // macOS lo pinta del color de la barra (claro u oscuro)
  return img;
}

function createPopover() {
  pop = new BrowserWindow({
    width: W,
    height: 420,
    show: false,
    frame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    transparent: process.platform === 'darwin',
    backgroundColor: process.platform === 'darwin' ? undefined : '#0f1115',
    hasShadow: true,
    vibrancy: 'popover',
    visualEffectState: 'active',
    roundedCorners: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  // skipTransformProcessType: sin esto Electron convierte la app en «solo barra de menús» y la quita del Dock
  pop.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  pop.loadFile(path.join(__dirname, '..', 'renderer', 'tray.html'));
  pop.on('blur', () => {
    lastBlur = Date.now();
    if (!pop.webContents.isDevToolsOpened()) pop.hide();
  });
  pop.webContents.on('will-navigate', (e) => e.preventDefault());
}

// Coloca el panel bajo el icono, sin salirse de la pantalla.
function position() {
  const b = tray.getBounds();
  const { width: pw, height: ph } = pop.getBounds();
  const disp = screen.getDisplayNearestPoint({ x: b.x, y: b.y });
  const area = disp.workArea;
  let x = Math.round(b.x + b.width / 2 - pw / 2);
  x = Math.max(area.x + 6, Math.min(x, area.x + area.width - pw - 6));
  // barra de menús arriba (Mac) → debajo del icono; barra de tareas abajo (Windows) → encima
  const y = b.y > area.y + area.height / 2 ? Math.round(b.y - Math.min(ph, area.height - 20) - 6) : Math.round(b.y + b.height + 4);
  pop.setBounds({ x, y, width: pw, height: Math.min(ph, area.height - 20) });
}

function toggle() {
  if (!pop || pop.isDestroyed()) createPopover();
  if (pop.isVisible()) return pop.hide();
  // el clic en el icono que cierra el panel (blur) no debe volver a abrirlo
  if (Date.now() - lastBlur < 250) return;
  position();
  pop.show();
  pop.focus();
  pop.webContents.send('tray:shown');
}

function contextMenu() {
  // con más de un perfil, se puede cambiar desde aquí
  const prof = profiles.length > 1 ? [
    { label: _t('Perfil'), enabled: false },
    ...profiles.map((p) => ({ label: p.name, type: 'radio', checked: !!p.active, click: () => hooks.switchProfile?.(p.id) })),
    { type: 'separator' },
  ] : [];
  return Menu.buildFromTemplate([
    ...prof,
    { label: _t('Abrir RaxoShell'), click: () => hooks.open?.({ view: 'overview' }) },
    { label: _t('Ajustes…'), click: () => hooks.open?.({ view: 'settings' }) },
    { label: _t('Acerca de RaxoShell'), click: () => hooks.open?.({ about: true }) },
    { type: 'separator' },
    { label: _t('Salir de RaxoShell'), click: () => app.quit() },
  ]);
}

function create(h) {
  hooks = h;
  if (tray) return;
  tray = new Tray(icon());
  tray.setToolTip('RaxoShell');
  tray.on('click', toggle);
  tray.on('right-click', () => tray.popUpContextMenu(contextMenu()));
  createPopover();
}

function destroy() {
  if (pop && !pop.isDestroyed()) pop.destroy();
  if (tray) tray.destroy();
  tray = null;
  pop = null;
}

// Texto junto al icono (contador o porcentaje) y su descripción al pasar el ratón.
function setText(text, tooltip) {
  if (!tray) return;
  if (process.platform === 'darwin') tray.setTitle(text || '', { fontType: 'monospacedDigit' });
  tray.setToolTip(tooltip || 'RaxoShell');
}

function setProfiles(list) {
  profiles = list || [];
}

// El panel ajusta su alto al contenido.
function resize(height) {
  if (!pop || pop.isDestroyed()) return;
  const h = Math.max(160, Math.min(Math.round(height), 640));
  const b = pop.getBounds();
  if (b.height !== h) {
    pop.setBounds({ ...b, height: h });
    if (pop.isVisible()) position();
  }
}

function hide() {
  if (pop && !pop.isDestroyed()) pop.hide();
}

function webContents() {
  return pop && !pop.isDestroyed() ? pop.webContents : null;
}

module.exports = { create, destroy, setText, resize, hide, webContents, toggle, setProfiles };
