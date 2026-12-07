// Migración de los nombres anteriores de la app («Panel» → «ShellDeck» → «RaxoShell»).
// La carpeta de datos y la clave del Llavero llevan el nombre de la app, así que al renombrarla:
//   1. Se copian servers.json, el historial de métricas y las preferencias (Local Storage).
//   2. Los secretos cifrados con la clave antigua («Panel Safe Storage») se descifran y se vuelven a cifrar
//      con la nueva. macOS pide una vez permiso para leer la clave antigua.
// La carpeta antigua no se borra (queda como copia de seguridad).
const { app, safeStorage } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

// Formato de Chromium/Electron en macOS: 'v10' + AES-128-CBC, clave PBKDF2(contraseña del Llavero, 'saltysalt', 1003).
function decryptChromium(b64, keychainPassword) {
  const buf = Buffer.from(b64, 'base64');
  if (buf.subarray(0, 3).toString() !== 'v10') throw new Error('formato desconocido');
  const key = crypto.pbkdf2Sync(keychainPassword, 'saltysalt', 1003, 16, 'sha1');
  const d = crypto.createDecipheriv('aes-128-cbc', key, Buffer.alloc(16, ' '));
  return Buffer.concat([d.update(buf.subarray(3)), d.final()]).toString('utf8');
}

function readKeychain(service, account) {
  return execFileSync('/usr/bin/security', ['find-generic-password', '-w', '-s', service, '-a', account],
    { encoding: 'utf8', timeout: 120000, stdio: ['ignore', 'pipe', 'ignore'] }).replace(/\n$/, '');
}

function reencryptSecrets(data, oldName) {
  const fields = [['ssh', 'password'], ['ssh', 'passphrase'], ['ssh', 'privateKey'], ['postgres', 'password'], ['redis', 'password'], ['vnc', 'password']];
  const pending = [];
  for (const s of data.servers || []) {
    for (const [sec, k] of fields) {
      const v = s[sec]?.[k];
      if (typeof v === 'string' && v.startsWith('enc:')) pending.push({ s, sec, k, v });
    }
  }
  // claves del llavero SSH
  for (const key of data.keys || []) {
    for (const k of ['privateKey', 'passphrase']) {
      const v = key[k];
      if (typeof v === 'string' && v.startsWith('enc:')) pending.push({ s: { name: key.name, key: true }, obj: key, k, v });
    }
  }
  if (!pending.length) return [];
  let pw = null;
  try { pw = readKeychain(`${oldName} Safe Storage`, `${oldName} Key`); } catch { /* denegado o no existe */ }
  const lost = [];
  for (const p of pending) {
    try {
      if (pw == null) throw new Error('sin clave');
      const plain = decryptChromium(p.v.slice(4), pw);
      const enc = 'enc:' + safeStorage.encryptString(plain).toString('base64');
      if (p.obj) p.obj[p.k] = enc; else p.s[p.sec][p.k] = enc;
    } catch {
      // hay que volver a escribirla (en Configurar o, si era del llavero, volver a importar la clave)
      if (p.obj) p.obj[p.k] = ''; else p.s[p.sec][p.k] = '';
      lost.push(p.obj ? `${p.s.name}: ${p.k === 'privateKey' ? 'clave del llavero' : 'passphrase'}` : `${p.s.name}: ${p.sec === 'ssh' ? 'SSH' : p.sec === 'postgres' ? 'Postgres' : p.sec === 'vnc' ? 'VNC' : 'Redis'} (${p.k === 'password' ? 'contraseña' : p.k})`);
    }
  }
  return lost;
}

// Devuelve null si no había nada que migrar, o { from, lost: [...] }.
function fromOldName(oldName = 'Panel') {
  const newDir = app.getPath('userData');
  const oldDir = path.join(app.getPath('appData'), oldName);
  if (path.resolve(newDir) === path.resolve(oldDir)) return null;
  if (fs.existsSync(path.join(newDir, 'servers.json')) || !fs.existsSync(path.join(oldDir, 'servers.json'))) return null;
  fs.mkdirSync(newDir, { recursive: true });
  for (const f of ['metrics.db', 'metrics.db-wal', 'metrics.db-shm']) {
    if (fs.existsSync(path.join(oldDir, f))) fs.copyFileSync(path.join(oldDir, f), path.join(newDir, f));
  }
  if (fs.existsSync(path.join(oldDir, 'Local Storage'))) {
    fs.cpSync(path.join(oldDir, 'Local Storage'), path.join(newDir, 'Local Storage'), { recursive: true });
  }
  if (fs.existsSync(path.join(oldDir, 'feedback.json'))) fs.copyFileSync(path.join(oldDir, 'feedback.json'), path.join(newDir, 'feedback.json'));
  const data = JSON.parse(fs.readFileSync(path.join(oldDir, 'servers.json'), 'utf8'));
  const lost = reencryptSecrets(data, oldName);
  data.settings = { ...(data.settings || {}), migratedFrom: { name: oldName, at: Date.now(), lost } };
  fs.writeFileSync(path.join(newDir, 'servers.json'), JSON.stringify(data, null, 2), { mode: 0o600 });
  return { from: oldName, lost };
}

module.exports = { fromOldName, decryptChromium };
