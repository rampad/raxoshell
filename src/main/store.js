// Persistencia de servidores. Los secretos (contraseñas, passphrases) se cifran
// con safeStorage, que en macOS usa una clave guardada en el Llavero.
const { _t, tn } = require('../i18n/i18n');
const { app, safeStorage } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SECRET_FIELDS = [
  ['ssh', 'password'],
  ['ssh', 'passphrase'],
  ['ssh', 'privateKey'], // clave importada (necesario en la App Store: el sandbox no deja leer ~/.ssh)
  ['postgres', 'password'],
  ['redis', 'password'],
  ['vnc', 'password'], // escritorio remoto (si el usuario la guarda)
];

function file() {
  return path.join(app.getPath('userData'), 'servers.json');
}

function readRaw() {
  try {
    return JSON.parse(fs.readFileSync(file(), 'utf8'));
  } catch {
    return { servers: [], hostKeys: {} };
  }
}

function writeRaw(data) {
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify(data, null, 2), { mode: 0o600 });
}

function encrypt(value) {
  if (!value) return '';
  if (!safeStorage.isEncryptionAvailable()) throw new Error(_t('El cifrado del Llavero no está disponible'));
  return 'enc:' + safeStorage.encryptString(value).toString('base64');
}

function decrypt(value) {
  if (!value) return '';
  if (!value.startsWith('enc:')) return value;
  try {
    return safeStorage.decryptString(Buffer.from(value.slice(4), 'base64'));
  } catch {
    throw new Error(_t('No se pudo descifrar una contraseña guardada. Vuelve a escribirla en Configurar.'));
  }
}

function mapSecrets(server, fn) {
  const copy = JSON.parse(JSON.stringify(server));
  for (const [section, key] of SECRET_FIELDS) {
    if (copy[section] && copy[section][key] !== undefined) copy[section][key] = fn(copy[section][key]);
  }
  return copy;
}

// ---------- Perfiles: cada uno con su propia lista de servidores ----------
// data.profiles = [{ id, name, color }], data.activeProfile = id; cada servidor lleva profileId.
// El llavero, los ajustes y las alertas son comunes a todos los perfiles.
const PROFILE_COLORS = ['blue', 'green', 'purple', 'orange', 'pink', 'cyan', 'yellow', 'red'];

// Garantiza que haya al menos un perfil y que cada servidor pertenezca a uno existente.
function ensureProfiles(data) {
  let changed = false;
  if (!Array.isArray(data.profiles) || !data.profiles.length) {
    data.profiles = [{ id: crypto.randomUUID(), name: _t('Principal'), color: 'blue' }];
    changed = true;
  }
  const ids = new Set(data.profiles.map((p) => p.id));
  if (!ids.has(data.activeProfile)) { data.activeProfile = data.profiles[0].id; changed = true; }
  for (const sv of data.servers || []) {
    if (!ids.has(sv.profileId)) { sv.profileId = data.activeProfile; changed = true; }
  }
  return changed;
}

function readData() {
  const data = readRaw();
  data.servers = data.servers || [];
  if (ensureProfiles(data)) writeRaw(data);
  return data;
}

function activeProfileId() {
  return readData().activeProfile;
}

function listProfiles() {
  const data = readData();
  return data.profiles.map(({ pin, ...p }) => ({
    ...p,
    hasPin: !!pin,
    active: p.id === data.activeProfile,
    servers: data.servers.filter((sv) => sv.profileId === p.id).map((sv) => ({ id: sv.id, name: sv.name })),
  }));
}

function cleanName(name) {
  const n = String(name || '').trim().slice(0, 40);
  if (!n) throw new Error(_t('Escribe un nombre para el perfil'));
  return n;
}

function saveProfile({ id, name, color }) {
  const data = readData();
  const n = cleanName(name);
  if (data.profiles.some((p) => p.id !== id && p.name.toLowerCase() === n.toLowerCase())) throw new Error(_t('Ya hay un perfil llamado «{0}»', n));
  const c = PROFILE_COLORS.includes(color) ? color : null;
  let p = id && data.profiles.find((x) => x.id === id);
  if (p) {
    p.name = n;
    if (c) p.color = c;
  } else {
    p = { id: crypto.randomUUID(), name: n, color: c || PROFILE_COLORS[data.profiles.length % PROFILE_COLORS.length] };
    data.profiles.push(p);
  }
  writeRaw(data);
  return p.id;
}

// Borra un perfil. Sus servidores se mueven a otro perfil (moveTo) o se borran (moveTo = null).
// Devuelve los ids de los servidores borrados (para limpiar su historial y conexiones).
function deleteProfile(id, moveTo) {
  const data = readData();
  if (data.profiles.length <= 1) throw new Error(_t('Tiene que quedar al menos un perfil'));
  if (!data.profiles.some((p) => p.id === id)) throw new Error(_t('El perfil ya no existe'));
  if (moveTo && (moveTo === id || !data.profiles.some((p) => p.id === moveTo))) throw new Error(_t('Elige otro perfil al que mover los servidores'));
  const removed = [];
  for (const sv of data.servers.filter((x) => x.profileId === id)) {
    if (moveTo) sv.profileId = moveTo;
    else removed.push(sv.id);
  }
  data.servers = data.servers.filter((x) => !removed.includes(x.id));
  for (const sid of removed) if (data.hostKeys) delete data.hostKeys[sid];
  // claves limitadas a ese perfil: pasan al perfil que recibe los servidores (o quedan compartidas)
  for (const k of data.keys || []) {
    if (!Array.isArray(k.profiles) || !k.profiles.includes(id)) continue;
    k.profiles = k.profiles.filter((x) => x !== id);
    if (moveTo && !k.profiles.includes(moveTo)) k.profiles.push(moveTo);
    if (!k.profiles.length) k.profiles = null;
  }
  data.desktops = (data.desktops || []).map((d) => (d.profileId === id ? (moveTo ? { ...d, profileId: moveTo } : null) : d)).filter(Boolean);
  data.profiles = data.profiles.filter((p) => p.id !== id);
  if (data.activeProfile === id) data.activeProfile = moveTo || data.profiles[0].id;
  writeRaw(data);
  return removed;
}

function reorderProfiles(ids) {
  const data = readData();
  const pos = new Map(ids.map((x, i) => [x, i]));
  data.profiles.sort((a, b) => (pos.get(a.id) ?? 99) - (pos.get(b.id) ?? 99));
  writeRaw(data);
}

function setActiveProfile(id) {
  const data = readData();
  if (!data.profiles.some((p) => p.id === id)) throw new Error(_t('El perfil ya no existe'));
  data.activeProfile = id;
  writeRaw(data);
}

// La clave del llavero que usa un servidor tiene que estar disponible en su perfil.
function keyAvailable(k, profileId) {
  return !Array.isArray(k.profiles) || k.profiles.includes(profileId);
}
function checkServerKey(data, sv, profileId) {
  if (sv.ssh?.auth !== 'key' || !sv.ssh.keyId) return;
  const k = (data.keys || []).find((x) => x.id === sv.ssh.keyId);
  const p = data.profiles.find((x) => x.id === profileId);
  if (k && !keyAvailable(k, profileId)) {
    throw new Error(_t('«{0}» usa la clave «{1}», que no está disponible en el perfil {2}. Compártela con ese perfil en el Llavero SSH.', sv.name, k.name, p?.name || ''));
  }
}

function moveServer(serverId, profileId) {
  const data = readData();
  const sv = data.servers.find((x) => x.id === serverId);
  if (!sv) throw new Error(_t('Servidor no encontrado'));
  if (!data.profiles.some((p) => p.id === profileId)) throw new Error(_t('El perfil ya no existe'));
  checkServerKey(data, sv, profileId);
  sv.profileId = profileId;
  writeRaw(data);
}

// Copia un servidor (con sus contraseñas, ya cifradas, y la huella del host) a otro perfil.
function copyServer(serverId, profileId) {
  const data = readData();
  const sv = data.servers.find((x) => x.id === serverId);
  if (!sv) throw new Error(_t('Servidor no encontrado'));
  if (!data.profiles.some((p) => p.id === profileId)) throw new Error(_t('El perfil ya no existe'));
  checkServerKey(data, sv, profileId);
  const id = crypto.randomUUID();
  data.servers.push({ ...JSON.parse(JSON.stringify(sv)), id, profileId });
  if (data.hostKeys?.[serverId]) data.hostKeys[id] = data.hostKeys[serverId];
  writeRaw(data);
  return id;
}

// ---------- PIN de un perfil (opcional). Se guarda solo su hash (scrypt con sal). ----------
function profileHasPin(id) {
  return !!readData().profiles.find((p) => p.id === id)?.pin;
}
function verifyPin(id, pin) {
  const p = readData().profiles.find((x) => x.id === id);
  if (!p?.pin) return true;
  const hash = crypto.scryptSync(String(pin || ''), Buffer.from(p.pin.salt, 'base64'), 32);
  return crypto.timingSafeEqual(hash, Buffer.from(p.pin.hash, 'base64'));
}
function setPin(id, pin) {
  const data = readData();
  const p = data.profiles.find((x) => x.id === id);
  if (!p) throw new Error(_t('El perfil ya no existe'));
  if (pin === null) delete p.pin;
  else {
    if (!/^\d{4,12}$/.test(String(pin))) throw new Error(_t('El PIN tiene que tener entre 4 y 12 números'));
    const salt = crypto.randomBytes(16);
    p.pin = { salt: salt.toString('base64'), hash: crypto.scryptSync(String(pin), salt, 32).toString('base64') };
  }
  writeRaw(data);
}

// ---------- Túneles guardados (de cada servidor) ----------
// { id, serverId, name, localPort, remoteHost, remotePort, autoStart }
function listTunnels() {
  return readRaw().tunnels || [];
}
function saveTunnel(t) {
  const data = readRaw();
  data.tunnels = data.tunnels || [];
  const port = (v, min = 1) => { const n = Number(v); if (!Number.isInteger(n) || n < min || n > 65535) throw new Error(_t('Puerto no válido: {0}', v)); return n; };
  if (!data.servers.some((s) => s.id === t.serverId)) throw new Error(_t('Servidor no encontrado'));
  const clean = {
    serverId: t.serverId,
    name: String(t.name || '').trim().slice(0, 60),
    localPort: port(t.localPort, 1024),
    remoteHost: String(t.remoteHost || '127.0.0.1').trim().slice(0, 255) || '127.0.0.1',
    remotePort: port(t.remotePort),
    autoStart: !!t.autoStart,
  };
  if (!/^[\w.:-]+$/.test(clean.remoteHost)) throw new Error(_t('Host no válido'));
  const clash = data.tunnels.find((x) => x.id !== t.id && x.localPort === clean.localPort);
  if (clash) throw new Error(_t('El puerto local {0} ya lo usa el túnel «{1}»', clean.localPort, clash.name || clash.remotePort));
  let cur = t.id && data.tunnels.find((x) => x.id === t.id);
  if (cur) Object.assign(cur, clean);
  else { cur = { id: crypto.randomUUID(), ...clean }; data.tunnels.push(cur); }
  writeRaw(data);
  return cur.id;
}
function deleteTunnel(id) {
  const data = readRaw();
  data.tunnels = (data.tunnels || []).filter((x) => x.id !== id);
  writeRaw(data);
}

// ---------- Escritorio remoto (VNC) de un servidor ----------
function getVnc(id) {
  const s = readRaw().servers.find((x) => x.id === id);
  if (!s) throw new Error(_t('Servidor no encontrado'));
  return { port: s.vnc?.port || null, host: s.vnc?.host || '127.0.0.1', password: s.vnc?.password ? decrypt(s.vnc.password) : '' };
}
// password: texto (guardar), null (olvidar) o undefined (no tocar)
function setVnc(id, { port, host, password }) {
  const data = readRaw();
  const s = data.servers.find((x) => x.id === id);
  if (!s) throw new Error(_t('Servidor no encontrado'));
  s.vnc = s.vnc || {};
  if (port !== undefined) s.vnc.port = Number(port) || null;
  if (host !== undefined) s.vnc.host = /^[\w.:-]+$/.test(host || '') ? host : '127.0.0.1';
  if (password === null) s.vnc.password = '';
  else if (typeof password === 'string') s.vnc.password = encrypt(password);
  writeRaw(data);
}

// ---------- Escritorios remotos guardados (VNC sin servidor registrado), por perfil ----------
// { id, profileId, name, host, port, viaServerId, password (cifrada), lastUsed }
function listDesktops() {
  const data = readData();
  return (data.desktops || []).filter((d) => d.profileId === data.activeProfile).map((d) => ({ ...d, password: d.password ? '__saved__' : '' }));
}
function getDesktop(id) {
  const d = (readData().desktops || []).find((x) => x.id === id);
  if (!d) throw new Error(_t('Ese escritorio ya no existe'));
  return { ...d, password: d.password ? decrypt(d.password) : '' };
}
function saveDesktop(input) {
  const data = readData();
  data.desktops = data.desktops || [];
  const host = String(input.host || '').trim();
  const port = Number(input.port) || 5900;
  if (!/^[\w.:-]+$/.test(host)) throw new Error(_t('Host no válido'));
  if (port < 1 || port > 65535) throw new Error(_t('Puerto no válido: {0}', input.port));
  const via = input.viaServerId && data.servers.some((s) => s.id === input.viaServerId) ? input.viaServerId : null;
  let d = input.id && data.desktops.find((x) => x.id === input.id);
  const protocol = input.protocol === 'rdp' ? 'rdp' : 'vnc';
  const username = String(input.username || '').trim().slice(0, 120).replace(/[\r\n]/g, '');
  const fields = { name: String(input.name || '').trim().slice(0, 60) || `${host}:${port}`, host, port, viaServerId: via, protocol, username };
  if (d) Object.assign(d, fields);
  else { d = { id: crypto.randomUUID(), profileId: data.activeProfile, ...fields, password: '', created: Date.now() }; data.desktops.push(d); }
  if (typeof input.password === 'string' && input.password !== '__saved__') d.password = input.password ? encrypt(input.password) : '';
  writeRaw(data);
  return d.id;
}
function setDesktopPassword(id, pw) {
  const data = readData();
  const d = (data.desktops || []).find((x) => x.id === id);
  if (!d) return;
  d.password = pw ? encrypt(pw) : '';
  writeRaw(data);
}
// Desconectado a mano: no se vigila ni se intenta conectar hasta que se pulse «Conectar» (persiste al reiniciar)
function setServerPaused(id, paused) {
  const data = readData();
  const s = data.servers.find((x) => x.id === id);
  if (!s) throw new Error(_t('Ese servidor ya no existe'));
  if (paused) s.paused = true; else delete s.paused;
  writeRaw(data);
}

function touchDesktop(id) {
  const data = readData();
  const d = (data.desktops || []).find((x) => x.id === id);
  if (d) { d.lastUsed = Date.now(); writeRaw(data); }
}
function deleteDesktop(id) {
  const data = readData();
  data.desktops = (data.desktops || []).filter((x) => x.id !== id);
  writeRaw(data);
}

// ---------- Copias de seguridad (definiciones) ----------
// { id, serverId, name, type: full|folders|databases|docker, paths[], excludes[], dbs{postgres,mysql,redis,containers[]},
//   dest{kind: local|s3|server, path | endpoint,region,bucket,accessKey,secretKey(cifrada),prefix,pathStyle | serverId,dir},
//   encrypt, password(cifrada), incremental, fullEvery, schedule{freq: manual|daily|weekly, at:'03:00', weekday}, keep }
function listBackupJobs() {
  const data = readData();
  const mine = new Set(data.servers.filter((s) => s.profileId === data.activeProfile).map((s) => s.id));
  return (data.backupJobs || []).filter((j) => mine.has(j.serverId)).map((j) => ({
    ...j, password: j.password ? '__saved__' : '', dest: { ...j.dest, secretKey: j.dest?.secretKey ? '__saved__' : '' },
  }));
}
function allBackupJobs() { return (readData().backupJobs || []).map((j) => j.id); }
function getBackupJob(id) {
  const j = (readData().backupJobs || []).find((x) => x.id === id);
  if (!j) throw new Error(_t('Esa copia de seguridad ya no existe'));
  return { ...j, password: j.password ? decrypt(j.password) : '', dest: { ...j.dest, secretKey: j.dest?.secretKey ? decrypt(j.dest.secretKey) : '' } };
}
function saveBackupJob(input) {
  const data = readData();
  data.backupJobs = data.backupJobs || [];
  if (!data.servers.some((s) => s.id === input.serverId)) throw new Error(_t('Servidor no encontrado'));
  const old = input.id && data.backupJobs.find((x) => x.id === input.id);
  const type = ['full', 'folders', 'databases', 'docker'].includes(input.type) ? input.type : 'full';
  const paths = (input.paths || []).map((p) => String(p).trim()).filter((p) => p.startsWith('/') && !/[\0\n]/.test(p)).slice(0, 100);
  if (type === 'folders' && !paths.length) throw new Error(_t('Indica al menos una carpeta (ruta absoluta, por ejemplo /var/www)'));
  const d = input.dest || {};
  const kind = ['local', 's3', 'server'].includes(d.kind) ? d.kind : 'local';
  if (kind === 'local' && !d.path) throw new Error(_t('Elige la carpeta del Mac donde guardar las copias'));
  if (kind === 's3' && !(d.endpoint && d.bucket && d.accessKey)) throw new Error(_t('Completa el endpoint, el bucket y la clave de acceso de S3'));
  if (kind === 'server' && !(d.serverId && d.dir)) throw new Error(_t('Elige el servidor de destino y su carpeta'));
  if (kind === 'server' && d.serverId === input.serverId) throw new Error(_t('El destino tiene que ser otro servidor distinto del que se copia'));
  const secret = (v, prev) => (v === '__saved__' ? prev || '' : v ? encrypt(v) : '');
  const job = {
    id: old?.id || crypto.randomUUID(), serverId: input.serverId,
    name: String(input.name || '').trim().slice(0, 60) || _t('Copia'),
    type, paths, excludes: (input.excludes || []).map((x) => String(x).trim()).filter(Boolean).slice(0, 100),
    dbs: { postgres: !!input.dbs?.postgres, mysql: !!input.dbs?.mysql, redis: !!input.dbs?.redis, containers: (input.dbs?.containers || []).map(String).slice(0, 30) },
    dest: kind === 'local' ? { kind, path: String(d.path) }
      : kind === 's3' ? { kind, endpoint: String(d.endpoint).trim(), region: String(d.region || 'auto').trim(), bucket: String(d.bucket).trim(), accessKey: String(d.accessKey).trim(),
        secretKey: secret(d.secretKey, old?.dest?.secretKey), prefix: String(d.prefix || '').trim().replace(/^\/+|\/+$/g, ''), pathStyle: d.pathStyle !== false }
        : { kind, serverId: d.serverId, dir: String(d.dir).trim() },
    encrypt: !!input.encrypt, password: input.encrypt ? secret(input.password, old?.password) : '',
    incremental: !!input.incremental && type !== 'databases', fullEvery: Math.min(60, Math.max(2, Number(input.fullEvery) || 7)),
    schedule: { freq: ['manual', 'daily', 'weekly'].includes(input.schedule?.freq) ? input.schedule.freq : 'manual', at: /^\d{2}:\d{2}$/.test(input.schedule?.at || '') ? input.schedule.at : '03:00', weekday: Math.min(6, Math.max(0, Number(input.schedule?.weekday) || 0)) },
    keep: Math.min(365, Math.max(1, Number(input.keep) || 7)),
    created: old?.created || Date.now(),
  };
  if (job.encrypt && !job.password) throw new Error(_t('Pon una contraseña para cifrar las copias'));
  if (kind === 's3' && !job.dest.secretKey) throw new Error(_t('Falta la clave secreta de S3'));
  if (old) data.backupJobs[data.backupJobs.indexOf(old)] = job; else data.backupJobs.push(job);
  writeRaw(data);
  return job.id;
}
function deleteBackupJob(id) {
  const data = readData();
  data.backupJobs = (data.backupJobs || []).filter((x) => x.id !== id);
  writeRaw(data);
}

// ---------- Fragmentos de comandos (comunes a todos los perfiles) ----------
// { id, name, command, sudo, created }
function listSnippets() {
  return readRaw().snippets || [];
}
function saveSnippet({ id, name, command, sudo }) {
  const data = readRaw();
  data.snippets = data.snippets || [];
  const n = String(name || '').trim().slice(0, 80);
  const cmd = String(command || '').slice(0, 20000);
  if (!n) throw new Error(_t('Ponle un nombre al comando'));
  if (!cmd.trim()) throw new Error(_t('Escribe el comando'));
  let sn = id && data.snippets.find((x) => x.id === id);
  if (sn) Object.assign(sn, { name: n, command: cmd, sudo: !!sudo });
  else { sn = { id: crypto.randomUUID(), name: n, command: cmd, sudo: !!sudo, created: Date.now() }; data.snippets.push(sn); }
  writeRaw(data);
  return sn.id;
}
function deleteSnippet(id) {
  const data = readRaw();
  data.snippets = (data.snippets || []).filter((x) => x.id !== id);
  writeRaw(data);
}

// ---------- Copia de seguridad (exportar / importar) ----------
// Exporta en claro (el archivo lo cifra backup.js con la contraseña del usuario). Solo perfiles desbloqueados.
function exportData({ profileIds, include }) {
  const data = readData();
  const pids = new Set(profileIds);
  const out = { profiles: data.profiles.filter((p) => pids.has(p.id)).map((p) => ({ ...p })), activeProfile: data.activeProfile };
  if (include.servers) {
    out.servers = data.servers.filter((s) => pids.has(s.profileId)).map((s) => mapSecrets(s, decrypt));
    out.hostKeys = Object.fromEntries(Object.entries(data.hostKeys || {}).filter(([id]) => out.servers.some((s) => s.id === id)));
  }
  if (include.keys) {
    out.keys = (data.keys || []).filter((k) => !Array.isArray(k.profiles) || k.profiles.some((p) => pids.has(p)))
      .map((k) => ({ ...k, profiles: Array.isArray(k.profiles) ? k.profiles.filter((p) => pids.has(p)) : null, privateKey: decrypt(k.privateKey), passphrase: decrypt(k.passphrase) }));
  }
  if (include.servers) out.desktops = (data.desktops || []).filter((d) => pids.has(d.profileId)).map((d) => ({ ...d, password: d.password ? decrypt(d.password) : '' }));
  if (include.snippets) out.snippets = data.snippets || [];
  if (include.tunnels) out.tunnels = (data.tunnels || []).filter((t) => (out.servers || data.servers).some((s) => s.id === t.serverId && pids.has(s.profileId)));
  if (include.settings) out.settings = data.settings?.app || null;
  return out;
}

// Añade lo importado sin borrar nada. Lo que ya existe (mismo id; en claves, misma huella) se deja como está,
// salvo replace = true para servidores. Devuelve un resumen.
function importData(inc, { replace = false, settings = false } = {}) {
  const data = readData();
  const sum = { profiles: 0, servers: 0, replaced: 0, keys: 0, snippets: 0, tunnels: 0, skipped: [], settings: false };
  data.keys = data.keys || [];
  data.snippets = data.snippets || [];
  data.tunnels = data.tunnels || [];
  data.hostKeys = data.hostKeys || {};
  // Perfiles: mismo id o mismo nombre = el mismo perfil (así «Principal» de un Mac nuevo recibe los servidores)
  const fresh = !data.servers.length;
  const profMap = {};
  for (const p of inc.profiles || []) {
    const name = String(p.name || _t('Importado')).slice(0, 40);
    const same = data.profiles.find((x) => x.id === p.id) || data.profiles.find((x) => x.name.toLowerCase() === name.toLowerCase());
    if (same) {
      profMap[p.id] = same.id;
      if (!same.pin && p.pin?.salt && p.pin?.hash) same.pin = p.pin; // el PIN viaja con el perfil
      continue;
    }
    profMap[p.id] = p.id;
    data.profiles.push({ id: p.id, name, color: PROFILE_COLORS.includes(p.color) ? p.color : 'blue', ...(p.pin?.salt && p.pin?.hash ? { pin: p.pin } : {}) });
    sum.profiles++;
  }
  const mapP = (id) => profMap[id] || id;
  if (fresh && inc.activeProfile && profMap[inc.activeProfile]) data.activeProfile = profMap[inc.activeProfile];
  const pids = new Set(data.profiles.map((p) => p.id));
  // claves: misma huella = la misma clave (se reutiliza la que ya hay)
  const keyMap = {};
  for (const k of inc.keys || []) {
    const same = data.keys.find((x) => x.fingerprint === k.fingerprint);
    if (same) {
      keyMap[k.id] = same.id;
      if (Array.isArray(same.profiles) && Array.isArray(k.profiles)) same.profiles = [...new Set([...same.profiles, ...k.profiles.map(mapP).filter((p) => pids.has(p))])];
      else if (Array.isArray(same.profiles) && !k.profiles) same.profiles = null;
      continue;
    }
    const id = data.keys.some((x) => x.id === k.id) ? crypto.randomUUID() : k.id;
    keyMap[k.id] = id;
    data.keys.push({ ...k, id, profiles: Array.isArray(k.profiles) ? k.profiles.map(mapP).filter((p) => pids.has(p)) : null, privateKey: encrypt(k.privateKey), passphrase: encrypt(k.passphrase || '') });
    sum.keys++;
  }
  for (const s of inc.servers || []) {
    const pid = mapP(s.profileId);
    const next = mapSecrets({ ...s, profileId: pids.has(pid) ? pid : data.activeProfile }, (v) => encrypt(v || ''));
    if (next.ssh?.keyId) next.ssh.keyId = keyMap[next.ssh.keyId] || next.ssh.keyId;
    const i = data.servers.findIndex((x) => x.id === s.id);
    if (i >= 0) {
      if (!replace) { sum.skipped.push(s.name); continue; }
      data.servers[i] = next;
      sum.replaced++;
    } else {
      data.servers.push(next);
      sum.servers++;
    }
    if (inc.hostKeys?.[s.id]) data.hostKeys[s.id] = inc.hostKeys[s.id];
  }
  data.desktops = data.desktops || [];
  for (const d of inc.desktops || []) {
    if (data.desktops.some((x) => x.id === d.id)) continue;
    data.desktops.push({ ...d, profileId: pids.has(mapP(d.profileId)) ? mapP(d.profileId) : data.activeProfile, password: d.password ? encrypt(d.password) : '' });
  }
  for (const sn of inc.snippets || []) {
    if (data.snippets.some((x) => x.id === sn.id || (x.name === sn.name && x.command === sn.command))) continue;
    data.snippets.push(sn);
    sum.snippets++;
  }
  for (const t of inc.tunnels || []) {
    if (data.tunnels.some((x) => x.id === t.id) || !data.servers.some((s) => s.id === t.serverId)) continue;
    if (data.tunnels.some((x) => x.localPort === t.localPort)) { sum.skipped.push(_t('túnel {0}', t.name || t.localPort)); continue; }
    data.tunnels.push(t);
    sum.tunnels++;
  }
  if (settings && inc.settings) {
    data.settings = { ...(data.settings || {}), app: inc.settings };
    sum.settings = true;
  }
  writeRaw(data);
  return sum;
}

// Servidor con secretos en claro (solo para el proceso principal).
function getServer(id) {
  const s = readRaw().servers.find((x) => x.id === id);
  if (!s) throw new Error(_t('Servidor no encontrado'));
  return mapSecrets(s, decrypt);
}

// Lista para la interfaz (solo el perfil activo): los secretos se sustituyen por un indicador.
function listServers() {
  const data = readData();
  return data.servers.filter((s) => s.profileId === data.activeProfile).map((s) =>
    mapSecrets(s, (v) => (v ? '__saved__' : ''))
  );
}

// Todos los servidores de todos los perfiles (llavero, anonimizador de reportes).
function listAllServers() {
  return readData().servers.map((s) => mapSecrets(s, (v) => (v ? '__saved__' : '')));
}

function saveServer(input) {
  const data = readData();
  const id = input.id || crypto.randomUUID();
  const existing = data.servers.find((x) => x.id === id);
  const next = mapSecrets({ ...input, id }, (v) => v);
  delete next.paused; // guardar la configuración = volver a conectar
  // perfil: el elegido en el formulario, el que ya tenía o el activo
  const pids = new Set(data.profiles.map((p) => p.id));
  next.profileId = pids.has(input.profileId) ? input.profileId : existing?.profileId || data.activeProfile;
  checkServerKey(data, next, next.profileId);
  // salto: tiene que existir y no puede ser él mismo
  if (next.ssh?.jumpId && (next.ssh.jumpId === id || !data.servers.some((x) => x.id === next.ssh.jumpId))) delete next.ssh.jumpId;
  // '__saved__' significa "mantener el secreto que ya estaba guardado".
  for (const [section, key] of SECRET_FIELDS) {
    if (!next[section]) continue;
    const v = next[section][key];
    if (v === '__saved__') next[section][key] = existing?.[section]?.[key] || '';
    else next[section][key] = encrypt(v || '');
  }
  // el formulario no trae la configuración del escritorio remoto: se conserva la que había (ya cifrada)
  if (next.vnc === undefined && existing?.vnc) next.vnc = existing.vnc;
  if (existing) {
    // Si cambió el host o puerto, olvidar la huella guardada.
    if (existing.ssh.host !== next.ssh.host || existing.ssh.port !== next.ssh.port) delete data.hostKeys[id];
    data.servers[data.servers.indexOf(existing)] = next;
  } else {
    data.servers.push(next);
  }
  writeRaw(data);
  return id;
}

function deleteServer(id) {
  const data = readRaw();
  data.servers = data.servers.filter((x) => x.id !== id);
  delete data.hostKeys[id];
  data.tunnels = (data.tunnels || []).filter((x) => x.serverId !== id);
  // los que saltaban por él pasan a conexión directa
  for (const x of data.servers) if (x.ssh?.jumpId === id) delete x.ssh.jumpId;
  for (const d of data.desktops || []) if (d.viaServerId === id) d.viaServerId = null;
  data.backupJobs = (data.backupJobs || []).filter((j) => j.serverId !== id && j.dest?.serverId !== id);
  writeRaw(data);
}

function getHostKey(id) {
  return readRaw().hostKeys?.[id];
}

function setHostKey(id, fingerprint) {
  const data = readRaw();
  data.hostKeys = data.hostKeys || {};
  data.hostKeys[id] = fingerprint;
  writeRaw(data);
}

function forgetHostKey(id) {
  const data = readRaw();
  if (data.hostKeys) delete data.hostKeys[id];
  writeRaw(data);
}

function getSettings() {
  return readRaw().settings || {};
}

function saveSettings(settings) {
  const data = readRaw();
  data.settings = settings;
  writeRaw(data);
}

// ---------- Llavero SSH: claves guardadas una vez y reutilizadas por varios servidores ----------
// { id, name, type, bits, fingerprint, publicKey, comment, created, privateKey (cifrada), passphrase (cifrada) }

// Cada clave puede estar disponible en todos los perfiles (profiles = null) o solo en algunos (lista de ids).
// profileId: solo las disponibles en ese perfil.
function listKeys(profileId) {
  return (readRaw().keys || [])
    .filter((k) => !profileId || keyAvailable(k, profileId))
    .map((k) => ({ ...k, profiles: Array.isArray(k.profiles) ? k.profiles : null, privateKey: k.privateKey ? '__saved__' : '', passphrase: k.passphrase ? '__saved__' : '' }));
}

function getKey(id, profileId) {
  const k = (readRaw().keys || []).find((x) => x.id === id);
  if (!k) throw new Error(_t('La clave ya no está en el llavero. Elige otra en Configurar.'));
  if (profileId && !keyAvailable(k, profileId)) throw new Error(_t('La clave «{0}» no está disponible en este perfil. Compártela con él en el Llavero SSH.', k.name));
  return { ...k, privateKey: decrypt(k.privateKey), passphrase: decrypt(k.passphrase) };
}

// scope: 'all' (todos los perfiles) o 'profile' (solo el activo)
function addKey({ scope, ...key }) {
  const data = readData();
  data.keys = data.keys || [];
  const same = data.keys.find((k) => k.fingerprint === key.fingerprint);
  if (same) {
    // ya estaba, pero quizá solo en otros perfiles: que también esté en este
    if (Array.isArray(same.profiles) && !same.profiles.includes(data.activeProfile)) { same.profiles.push(data.activeProfile); writeRaw(data); }
    return { id: same.id, existed: true };
  }
  const id = crypto.randomUUID();
  data.keys.push({ ...key, id, created: Date.now(), profiles: scope === 'profile' ? [data.activeProfile] : null,
    privateKey: encrypt(key.privateKey), passphrase: encrypt(key.passphrase || '') });
  writeRaw(data);
  return { id, existed: false };
}

// En qué perfiles está disponible una clave (null = todos). No se puede quitar de un perfil donde algún servidor la usa.
function setKeyProfiles(id, profiles, nameOf = (sv) => sv.name) {
  const data = readData();
  const k = (data.keys || []).find((x) => x.id === id);
  if (!k) throw new Error(_t('La clave ya no existe'));
  let list = null;
  if (Array.isArray(profiles)) {
    const ok = new Set(data.profiles.map((p) => p.id));
    list = [...new Set(profiles.filter((x) => ok.has(x)))];
    if (!list.length) throw new Error(_t('Elige al menos un perfil'));
    const blocked = data.servers.filter((sv) => sv.ssh?.auth === 'key' && sv.ssh.keyId === id && !list.includes(sv.profileId));
    if (blocked.length) {
      throw new Error(_t('La usan servidores de otros perfiles: {0}. Cambia su autenticación o deja la clave disponible en esos perfiles.', blocked.map(nameOf).join(', ')));
    }
  }
  k.profiles = list;
  writeRaw(data);
}

function renameKey(id, name) {
  const data = readRaw();
  const k = (data.keys || []).find((x) => x.id === id);
  if (!k) throw new Error(_t('La clave ya no existe'));
  k.name = name;
  writeRaw(data);
}

function deleteKey(id) {
  const data = readRaw();
  const users = data.servers.filter((s) => s.ssh?.keyId === id).map((s) => s.name);
  if (users.length) throw new Error(_t('La usan: {0}. Cambia su autenticación antes de borrarla.', users.join(', ')));
  data.keys = (data.keys || []).filter((x) => x.id !== id);
  writeRaw(data);
}

// Claves importadas antes de existir el llavero (guardadas dentro de cada servidor) → llavero.
function migrateInlineKeys(describe) {
  const data = readRaw();
  let changed = false;
  for (const s of data.servers) {
    if (!s.ssh?.privateKey || s.ssh.keyId) continue;
    try {
      const priv = decrypt(s.ssh.privateKey);
      const pass = decrypt(s.ssh.passphrase || '');
      const info = describe(priv, pass);
      data.keys = data.keys || [];
      let k = data.keys.find((x) => x.fingerprint === info.fingerprint);
      if (!k) {
        k = { ...info, id: crypto.randomUUID(), name: (s.ssh.keyPath || '').split('/').pop() || _t('Clave de {0}', s.name), created: Date.now(),
          privateKey: encrypt(priv), passphrase: encrypt(pass) };
        data.keys.push(k);
      }
      s.ssh.keyId = k.id;
      s.ssh.privateKey = '';
      s.ssh.passphrase = '';
      changed = true;
    } catch { /* se deja como estaba */ }
  }
  if (changed) writeRaw(data);
}

module.exports = {
  setServerPaused,
  getSettings, saveSettings, listServers, getServer, saveServer, deleteServer, getHostKey, setHostKey, forgetHostKey,
  listKeys, getKey, addKey, renameKey, deleteKey, migrateInlineKeys,
  exportData, importData, getVnc, setVnc, listBackupJobs, allBackupJobs, getBackupJob, saveBackupJob, deleteBackupJob, listDesktops, getDesktop, saveDesktop, setDesktopPassword, touchDesktop, deleteDesktop,
  listSnippets, saveSnippet, deleteSnippet, listTunnels, saveTunnel, deleteTunnel,
  listAllServers, listProfiles, setKeyProfiles, profileHasPin, verifyPin, setPin, activeProfileId, saveProfile, deleteProfile, reorderProfiles, setActiveProfile, moveServer, copyServer,
  PROFILE_COLORS,
};
