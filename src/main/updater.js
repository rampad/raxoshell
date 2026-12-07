// Actualizaciones de RaxoShell. La app solo AVISA de que hay una versión nueva en GitHub:
// se instala únicamente cuando el usuario pulsa «Actualizar ahora». Nunca se instala sola.
//  - Windows: descarga el instalador y lo ejecuta en silencio; la app se vuelve a abrir.
//  - macOS: descarga el .zip, comprueba que es RaxoShell, sustituye la app y la vuelve a abrir.
// Lo único que se pide a internet es la versión publicada (api.github.com) y, si el usuario quiere, el archivo.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn, execFileSync } = require('child_process');
const { app, net } = require('electron');
const { _t } = require('../i18n/i18n');

const REPO = 'rampad/raxoshell';
const BUNDLE_ID = 'local.raxoshell.app';
// RAXO_UPDATE_API: solo para pruebas (servidor local que imita a GitHub)
const API = process.env.RAXO_UPDATE_API || `https://api.github.com/repos/${REPO}/releases/latest`;

const current = () => require('../../package.json').version;

// 1.10.0 > 1.9.3; las versiones con sufijo (1.2.0-beta) no se ofrecen
function newer(a, b) {
  const p = (v) => String(v).replace(/^v/, '').split('.').map((x) => parseInt(x, 10) || 0);
  const [x, y] = [p(a), p(b)];
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}

// El archivo de esta plataforma y arquitectura
function assetFor(assets) {
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
  const re = process.platform === 'darwin' ? new RegExp(`mac-${arch}\\.zip$`)
    : process.platform === 'win32' ? new RegExp(`-${arch}\\.exe$`)
      : process.platform === 'linux' ? new RegExp(`-${arch === 'arm64' ? 'arm64' : 'x86_64'}\\.AppImage$`) : null;
  return re ? (assets || []).find((a) => re.test(a.name)) || null : null;
}

let lastInfo = null;
async function check() {
  const res = await net.fetch(API, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'RaxoShell' } });
  if (!res.ok) throw new Error(_t('No se pudo consultar la última versión ({0})', res.status));
  const rel = await res.json();
  const latest = String(rel.tag_name || '').replace(/^v/, '');
  const a = assetFor(rel.assets);
  lastInfo = {
    current: current(), latest, newer: !rel.draft && !rel.prerelease && /^\d+\.\d+\.\d+$/.test(latest) && newer(latest, current()),
    notes: String(rel.body || '').slice(0, 20000), url: rel.html_url || `https://github.com/${REPO}/releases`,
    published: rel.published_at || null,
    asset: a ? { name: a.name, url: a.browser_download_url, size: a.size, digest: a.digest || null } : null,
    // instalación con un clic: solo en la app instalada (no en desarrollo ni en la de la App Store)
    // Linux: solo el AppImage se puede sustituir (si se instaló de otra forma, se descarga a mano)
    canInstall: !!a && app.isPackaged && !process.mas && (['darwin', 'win32'].includes(process.platform) || (process.platform === 'linux' && !!process.env.APPIMAGE)),
  };
  return lastInfo;
}

// Descarga con progreso y comprobación de tamaño y SHA-256 (GitHub publica el resumen de cada archivo)
async function download(asset, onProgress) {
  const dir = path.join(app.getPath('temp'), 'raxoshell-update');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, path.basename(asset.name));
  const res = await net.fetch(asset.url, { headers: { 'User-Agent': 'RaxoShell' } });
  if (!res.ok || !res.body) throw new Error(_t('No se pudo descargar la actualización ({0})', res.status));
  const hash = crypto.createHash('sha256');
  const out = fs.createWriteStream(file);
  let done = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { value, done: end } = await reader.read();
    if (end) break;
    const buf = Buffer.from(value);
    hash.update(buf);
    done += buf.length;
    if (!out.write(buf)) await new Promise((r) => out.once('drain', r));
    onProgress?.(done, asset.size);
  }
  await new Promise((r, j) => out.end((e) => (e ? j(e) : r())));
  if (asset.size && done !== asset.size) throw new Error(_t('La descarga está incompleta. Vuelve a intentarlo.'));
  const sum = 'sha256:' + hash.digest('hex');
  if (asset.digest && asset.digest !== sum) throw new Error(_t('La actualización descargada no coincide con la publicada: no se instala.'));
  return file;
}

// Instala lo descargado y cierra la app (se vuelve a abrir sola con la versión nueva)
async function install(file) {
  if (process.platform === 'win32') {
    // El instalador espera a que se cierre RaxoShell; /S = sin ventanas, --force-run = abrirla al terminar
    const cmd = `ping -n 3 127.0.0.1 >nul & "${file}" /S --updated --force-run`;
    spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${cmd}"`], { detached: true, stdio: 'ignore', windowsVerbatimArguments: true, windowsHide: true }).unref();
    setTimeout(() => app.quit(), 300);
    return;
  }
  if (process.platform === 'darwin') {
    const appPath = path.resolve(process.execPath, '..', '..', '..');
    if (!appPath.endsWith('.app')) throw new Error(_t('No se encontró la app instalada'));
    const parent = path.dirname(appPath);
    try { fs.accessSync(parent, fs.constants.W_OK); }
    catch { throw Object.assign(new Error(_t('RaxoShell no puede escribir en {0}. Descarga la versión nueva y sustitúyela a mano.', parent)), { code: 'NO_WRITE' }); }
    // descomprimir y comprobar que es RaxoShell antes de tocar nada
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'raxoshell-new-'));
    execFileSync('/usr/bin/ditto', ['-x', '-k', file, tmp]);
    const found = fs.readdirSync(tmp).find((n) => n.endsWith('.app'));
    if (!found) throw new Error(_t('El archivo descargado no contiene la app'));
    const newApp = path.join(tmp, found);
    const id = execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleIdentifier', path.join(newApp, 'Contents', 'Info.plist')]).toString().trim();
    if (id !== BUNDLE_ID) throw new Error(_t('El archivo descargado no es RaxoShell: no se instala'));
    execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', newApp]); // firma íntegra (no modificada)
    // Cuando se cierre esta app: cambiar la vieja por la nueva y abrirla. Si algo falla, se deja la vieja.
    const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
    const A = q(appPath);
    const script = `
      while kill -0 ${process.pid} 2>/dev/null; do sleep 0.3; done
      rm -rf ${A}.old
      if mv ${A} ${A}.old && mv ${q(newApp)} ${A}; then rm -rf ${A}.old; else rm -rf ${A}; mv ${A}.old ${A}; fi
      xattr -dr com.apple.quarantine ${A} 2>/dev/null
      rm -rf ${q(tmp)} ${q(path.dirname(file))}
      open ${process.env.PANEL_DATA_DIR ? `--env PANEL_DATA_DIR=${q(process.env.PANEL_DATA_DIR)} ` : ''}${A}`;
    spawn('/bin/sh', ['-c', script], { detached: true, stdio: 'ignore' }).unref();
    setTimeout(() => app.quit(), 300);
    return;
  }
  if (process.platform === 'linux' && process.env.APPIMAGE) {
    // AppImage: se sustituye el archivo y se abre el nuevo
    const target = process.env.APPIMAGE;
    try { fs.accessSync(path.dirname(target), fs.constants.W_OK); }
    catch { throw Object.assign(new Error(_t('RaxoShell no puede escribir en {0}. Descarga la versión nueva y sustitúyela a mano.', path.dirname(target))), { code: 'NO_WRITE' }); }
    const tmp = target + '.new';
    fs.copyFileSync(file, tmp);
    fs.chmodSync(tmp, 0o755);
    fs.renameSync(tmp, target);
    spawn(target, [], { detached: true, stdio: 'ignore', env: { ...process.env, APPIMAGE: undefined, APPDIR: undefined } }).unref();
    setTimeout(() => app.quit(), 300);
    return;
  }
  throw new Error(_t('En este sistema, descarga la versión nueva desde la web'));
}

module.exports = { check, download, install, newer, last: () => lastInfo, REPO };
