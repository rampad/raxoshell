// Llavero SSH: generar, importar e instalar claves. Las claves privadas nunca salen del proceso principal.
const { _t, tn } = require('../i18n/i18n');
const { utils } = require('ssh2');
const crypto = require('crypto');
const fs = require('fs');
const store = require('./store');
const ssh = require('./ssh');

const MAX_KEY = 64 * 1024;
const pending = new Map(); // token -> { text, name, t }: archivo elegido, a la espera de passphrase/nombre

// Tipo, huella SHA256 y clave pública (formato authorized_keys) de una clave privada.
function describe(privateKey, passphrase) {
  const k = utils.parseKey(privateKey, passphrase || undefined);
  if (k instanceof Error) {
    if (/passphrase|encrypted/i.test(k.message)) {
      const e = new Error(passphrase ? _t('La passphrase no es correcta') : _t('Esta clave tiene passphrase: escríbela'));
      e.code = passphrase ? 'BAD_PASSPHRASE' : 'NEED_PASSPHRASE';
      throw e;
    }
    throw new Error(_t('No parece una clave privada SSH válida (') + k.message + ')');
  }
  const key = Array.isArray(k) ? k[0] : k;
  if (!key.isPrivateKey()) throw new Error(_t('Esa es una clave pública. Elige el archivo privado (el que no termina en .pub).'));
  const blob = key.getPublicSSH();
  const comment = key.comment || '';
  return {
    type: key.type,
    fingerprint: 'SHA256:' + crypto.createHash('sha256').update(blob).digest('base64').replace(/=+$/, ''),
    publicKey: `${key.type} ${blob.toString('base64')}${comment ? ' ' + comment : ''}`,
    comment,
  };
}

function checkText(text) {
  if (text.length > MAX_KEY) throw new Error(_t('Ese archivo es demasiado grande para ser una clave SSH'));
  if (/^(ssh-(rsa|ed25519|dss)|ecdsa-sha2-\S+|sk-\S+) AAAA/.test(text.trim())) {
    throw new Error(_t('Esa es la clave pública (.pub). Elige el archivo privado (el que no termina en .pub).'));
  }
}

function add(text, { name, passphrase, scope }) {
  const info = describe(text, passphrase);
  const r = store.addKey({ ...info, scope, name: (name || '').trim() || info.comment || info.type, privateKey: text, passphrase: passphrase || '' });
  return { ...r, fingerprint: info.fingerprint };
}

function generate({ name, type = 'ed25519', bits = 4096, passphrase = '', comment = '', scope }) {
  if (!['ed25519', 'rsa', 'ecdsa'].includes(type)) throw new Error(_t('Tipo de clave no válido'));
  const opts = { comment: comment || `${(name || 'raxoshell').replace(/\s+/g, '-')}@raxoshell` };
  if (type === 'rsa') opts.bits = Number(bits) === 3072 ? 3072 : 4096;
  if (type === 'ecdsa') opts.bits = 256;
  if (passphrase) Object.assign(opts, { passphrase, cipher: 'aes256-ctr', rounds: 16 });
  const kp = utils.generateKeyPairSync(type, opts);
  return add(kp.private, { name: name || _t('Clave {0}', type), passphrase, scope });
}

// Archivo elegido en el diálogo: se lee ya (el sandbox solo permite leerlo ahora) y espera nombre/passphrase.
function stage(path, displayName) {
  const text = fs.readFileSync(path, 'utf8');
  checkText(text);
  let encrypted = false;
  try {
    describe(text);
  } catch (e) {
    if (e.code === 'NEED_PASSPHRASE') encrypted = true;
    else throw e;
  }
  const token = crypto.randomUUID();
  for (const [k, v] of pending) if (Date.now() - v.t > 3600000) pending.delete(k);
  pending.set(token, { text, t: Date.now() });
  return { token, name: displayName, encrypted, suggested: displayName.split('/').pop() };
}

function importStaged(token, { name, passphrase, scope }) {
  const p = pending.get(token);
  if (!p) throw new Error(_t('Vuelve a elegir el archivo (la selección caducó)'));
  const r = add(p.text, { name, passphrase, scope });
  pending.delete(token);
  return r;
}

function importText(text, opts) {
  checkText(text);
  return add(text.trim() + '\n', opts);
}

// Claves que algunos servidores aún leen desde un archivo (configuración anterior al llavero).
function fileKeys() {
  const out = new Map();
  for (const s of store.listAllServers()) {
    if (s.ssh?.auth !== 'key' || s.ssh.keyId || !s.ssh.keyPath) continue;
    const e = out.get(s.ssh.keyPath) || { path: s.ssh.keyPath, servers: [] };
    e.servers.push({ id: s.id, name: s.name });
    out.set(s.ssh.keyPath, e);
  }
  return [...out.values()];
}

// Importa la clave de un archivo y hace que los servidores que la usaban pasen a usar el llavero.
function adoptFile(keyPath, { passphrase, name } = {}) {
  const full = keyPath.replace(/^~(?=\/)/, require('os').homedir());
  const users = store.listAllServers().filter((s) => s.ssh?.auth === 'key' && !s.ssh.keyId && s.ssh.keyPath === keyPath);
  // si no se da passphrase, probar la guardada en alguno de esos servidores
  let pass = passphrase || '';
  if (!pass) for (const s of users) { const full2 = store.getServer(s.id); if (full2.ssh.passphrase) { pass = full2.ssh.passphrase; break; } }
  const text = fs.readFileSync(full, 'utf8');
  checkText(text);
  const r = add(text, { name: name || keyPath.split('/').pop(), passphrase: pass });
  // si la clave ya estaba limitada a algunos perfiles, que también esté en los de estos servidores
  const k = store.listKeys().find((x) => x.id === r.id);
  if (k?.profiles) store.setKeyProfiles(r.id, [...k.profiles, ...users.map((s) => s.profileId)]);
  for (const s of users) {
    const full2 = store.getServer(s.id);
    full2.ssh.keyId = r.id;
    full2.ssh.passphrase = '';
    store.saveServer(full2);
  }
  return { ...r, servers: users.length };
}

function usage() {
  const by = {};
  for (const s of store.listAllServers()) {
    if (s.ssh?.auth === 'key' && s.ssh.keyId) (by[s.ssh.keyId] = by[s.ssh.keyId] || []).push({ id: s.id, name: s.name, profileId: s.profileId });
  }
  return by;
}

// Añade la clave pública al authorized_keys del usuario en el servidor (como ssh-copy-id), sin duplicarla.
async function install(serverId, keyId) {
  const k = store.listKeys().find((x) => x.id === keyId);
  if (!k) throw new Error(_t('La clave ya no existe'));
  const pub = k.publicKey.replace(/'/g, '');
  const cmd = "umask 077; mkdir -p ~/.ssh && touch ~/.ssh/authorized_keys && " +
    `if grep -qF '${pub.split(' ')[1]}' ~/.ssh/authorized_keys; then echo YA; else printf '%s\\n' '${pub}' >> ~/.ssh/authorized_keys && echo OK; fi`;
  const r = await ssh.run(serverId, cmd, 20000);
  if (r.code !== 0) throw new Error(r.stderr.trim() || _t('No se pudo escribir ~/.ssh/authorized_keys'));
  return { already: /YA/.test(r.stdout) };
}

module.exports = { describe, generate, stage, importStaged, importText, fileKeys, adoptFile, usage, install };
