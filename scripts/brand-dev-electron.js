// En desarrollo (npm start y pruebas) se usa node_modules/electron/dist/Electron.app: sin esto, macOS muestra
// las notificaciones y los permisos (red local, Llavero…) como «Electron» con su logo. Le ponemos nombre,
// identificador e icono de RaxoShell y lo volvemos a firmar (ad-hoc). La app empaquetada no usa esto.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
if (process.platform !== 'darwin') process.exit(0);
const root = path.join(__dirname, '..');
const app = path.join(root, 'node_modules/electron/dist/Electron.app');
if (!fs.existsSync(app)) process.exit(0);
const plist = path.join(app, 'Contents/Info.plist');
const pb = (cmd) => execFileSync('/usr/libexec/PlistBuddy', ['-c', cmd, plist]);
const set = (k, v) => { try { pb(`Set :${k} ${v}`); } catch { pb(`Add :${k} string ${v}`); } };
set('CFBundleName', 'RaxoShell Dev');
set('CFBundleDisplayName', 'RaxoShell Dev');
set('CFBundleIdentifier', 'local.raxoshell.dev');
fs.copyFileSync(path.join(root, 'build/icon.icns'), path.join(app, 'Contents/Resources/electron.icns'));
execFileSync('xattr', ['-cr', app]);
execFileSync('codesign', ['--force', '--sign', '-', app], { stdio: 'ignore' });
console.log('Electron de desarrollo identificado como «RaxoShell Dev»');
