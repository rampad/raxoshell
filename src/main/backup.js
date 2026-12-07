// Copia de seguridad cifrada de la configuración (.raxoshell): sirve para pasar RaxoShell a otro Mac.
// Las contraseñas y claves del Llavero de macOS solo valen en este Mac, así que en el archivo van en claro
// DENTRO de un cifrado AES-256-GCM con una clave derivada de tu contraseña (scrypt). Sin la contraseña no se puede abrir.
const crypto = require('crypto');
const fs = require('fs');
const { _t } = require('../i18n/i18n');

const FORMAT = 'raxoshell-backup';
const KDF = { N: 32768, r: 8, p: 1 };
const MAX_FILE = 20 * 1024 * 1024;

function derive(password, salt, kdf = KDF) {
  return crypto.scryptSync(String(password), salt, 32, { N: kdf.N, r: kdf.r, p: kdf.p, maxmem: 128 * 1024 * 1024 });
}

function encryptPayload(payload, password, meta) {
  if (String(password || '').length < 8) throw new Error(_t('La contraseña tiene que tener al menos 8 caracteres'));
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = derive(password, salt);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([c.update(JSON.stringify(payload), 'utf8'), c.final()]);
  return JSON.stringify({
    format: FORMAT, v: 1, created: new Date().toISOString(), app: meta.app,
    kdf: { name: 'scrypt', ...KDF, salt: salt.toString('base64') },
    cipher: 'aes-256-gcm', iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: enc.toString('base64'),
  }, null, 1);
}

function readFile(path) {
  const st = fs.statSync(path);
  if (st.size > MAX_FILE) throw new Error(_t('El archivo es demasiado grande para ser una copia de RaxoShell'));
  let f;
  try { f = JSON.parse(fs.readFileSync(path, 'utf8')); } catch { throw new Error(_t('Ese archivo no es una copia de RaxoShell')); }
  if (![FORMAT, 'shelldeck-backup'].includes(f.format) || f.v !== 1 || f.cipher !== 'aes-256-gcm' || f.kdf?.name !== 'scrypt') throw new Error(_t('Ese archivo no es una copia de RaxoShell (o es de una versión más nueva)'));
  return f;
}

function decryptFile(f, password) {
  const kdf = { N: Math.min(Number(f.kdf.N) || KDF.N, 1 << 20), r: Number(f.kdf.r) || 8, p: Number(f.kdf.p) || 1 };
  const key = derive(password, Buffer.from(f.kdf.salt, 'base64'), kdf);
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(f.iv, 'base64'));
    d.setAuthTag(Buffer.from(f.tag, 'base64'));
    const json = Buffer.concat([d.update(Buffer.from(f.data, 'base64')), d.final()]).toString('utf8');
    return JSON.parse(json);
  } catch {
    throw Object.assign(new Error(_t('Contraseña incorrecta (o el archivo está dañado)')), { code: 'BAD_PASSWORD' });
  }
}

module.exports = { encryptPayload, readFile, decryptFile };
