// Errores, sugerencias y solicitudes: se guardan en una bandeja local y se envían al portal (POST JSON).
// Mientras no haya portal configurado quedan «pendientes» y se envían solos cuando lo esté.
// Formato documentado en docs/feedback-api.md.
const { app, net } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const store = require('./store');
const config = require('./config');
const { _t } = require('../i18n/i18n');

const MAX_ERRORS = 40;
const errors = []; // [{ t, source, message }] ya anonimizados

// ---------- Anonimizar ----------
// Los datos de tus servidores (nombre, host, IP, usuario) nunca salen tal cual: se sustituyen por «servidor1»…
function sanitizer() {
  const pairs = [];
  store.listAllServers().forEach((s, i) => {
    const tag = `servidor${i + 1}`;
    for (const v of [s.ssh?.host, s.name, s.ssh?.username === 'root' ? null : s.ssh?.username]) {
      if (v && String(v).length >= 3) pairs.push([String(v), v === s.ssh?.username ? 'usuario' : tag]);
    }
  });
  pairs.sort((a, b) => b[0].length - a[0].length);
  const home = os.homedir();
  return (text) => {
    let out = String(text ?? '').split(home).join('~');
    for (const [v, tag] of pairs) out = out.split(v).join(tag);
    return out
      .replace(/\b(\d{1,3}\.){3}\d{1,3}\b/g, 'x.x.x.x')
      .replace(/\b[0-9a-f]{0,4}(:[0-9a-f]{0,4}){3,7}\b/gi, (m) => (m.includes('::') || m.split(':').length > 4 ? 'x:x::x' : m))
      .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]')
      .replace(/SHA256:[A-Za-z0-9+/=]{20,}/g, 'SHA256:…')
      .slice(0, 2000);
  };
}

function recordError(source, err) {
  const msg = err && err.message ? err.message : String(err);
  if (!msg || /^Cancel/i.test(msg)) return;
  const clean = sanitizer()(msg);
  const last = errors[errors.length - 1];
  if (last && last.message === clean && last.source === source) { last.t = Date.now(); last.n = (last.n || 1) + 1; return; }
  errors.push({ t: Date.now(), source, message: clean });
  if (errors.length > MAX_ERRORS) errors.shift();
}

// ---------- Diagnóstico (solo si el usuario lo acepta; se le muestra antes de enviar) ----------
function diagnostics(lang) {
  const servers = store.listAllServers();
  const st = store.getSettings().app || {};
  return {
    os: `macOS ${process.getSystemVersion ? process.getSystemVersion() : os.release()}`,
    arch: process.arch,
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    channel: process.mas ? 'app-store' : 'direct',
    lang,
    servers: {
      count: servers.length,
      profiles: store.listProfiles().length,
      postgres: servers.filter((s) => s.postgres?.enabled).length,
      redis: servers.filter((s) => s.redis?.enabled).length,
      auth: servers.reduce((a, s) => { const k = s.ssh?.auth || 'auto'; a[k] = (a[k] || 0) + 1; return a; }, {}),
    },
    settings: { pollSeconds: st.pollSeconds, termTheme: st.termTheme, termNewConnection: st.termNewConnection, language: st.language },
    keys: (store.listKeys() || []).length,
    recentErrors: errors.slice(-20).map((e) => ({ at: new Date(e.t).toISOString(), source: e.source, message: e.message, count: e.n || 1 })),
  };
}

// ---------- Bandeja ----------
function file() { return path.join(app.getPath('userData'), 'feedback.json'); }
function load() { try { return JSON.parse(fs.readFileSync(file(), 'utf8')); } catch { return []; } }
function save(list) { fs.writeFileSync(file(), JSON.stringify(list, null, 2), { mode: 0o600 }); }

function list() {
  return load().map(({ payload, ...r }) => ({ ...r, title: payload.title, type: payload.type }));
}

function submit(input, lang) {
  const type = ['bug', 'idea', 'request'].includes(input.type) ? input.type : 'bug';
  const clip = (v, n) => String(v || '').trim().slice(0, n);
  const payload = {
    schema: 1,
    id: crypto.randomUUID(),
    type,
    title: clip(input.title, 200),
    description: clip(input.description, 10000),
    steps: type === 'bug' ? clip(input.steps, 5000) || undefined : undefined,
    expected: type === 'bug' ? clip(input.expected, 3000) || undefined : undefined,
    email: clip(input.email, 200) || undefined,
    createdAt: new Date().toISOString(),
    app: { name: 'RaxoShell', version: require('../../package.json').version, channel: process.mas ? 'app-store' : 'direct', lang },
    diagnostics: input.includeDiagnostics ? diagnostics(lang) : undefined,
  };
  if (!payload.title) throw new Error(_t('Escribe un título'));
  if (!payload.description) throw new Error(_t('Describe el problema o la idea'));
  const all = load();
  all.unshift({ id: payload.id, created: Date.now(), status: 'pending', payload });
  save(all);
  return payload.id;
}

let flushing = null;
// Envía lo pendiente. Error de red o 5xx: sigue pendiente (se reintenta). 4xx: queda en error con el motivo.
function flush() {
  if (flushing) return flushing;
  flushing = (async () => {
    const url = config.feedbackUrl;
    if (!url) return { configured: false };
    const all = load();
    let sent = 0;
    for (const r of all) {
      if (r.status !== 'pending') continue;
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 15000);
        const res = await net.fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'User-Agent': `RaxoShell/${r.payload.app.version}` },
          body: JSON.stringify(r.payload),
          signal: ctrl.signal,
        });
        clearTimeout(timer);
        if (res.ok) {
          let body = {};
          try { body = await res.json(); } catch { /* sin cuerpo */ }
          Object.assign(r, { status: 'sent', sentAt: Date.now(), remoteId: body.id || null, remoteUrl: body.url || null, error: null });
          sent++;
        } else if (res.status >= 400 && res.status < 500) {
          Object.assign(r, { status: 'error', error: `HTTP ${res.status}` });
        } else {
          r.error = `HTTP ${res.status}`;
        }
      } catch (e) {
        r.error = e.name === 'AbortError' ? 'timeout' : e.message;
      }
    }
    save(all);
    return { configured: true, sent };
  })().finally(() => { flushing = null; });
  return flushing;
}

function retry(id) {
  const all = load();
  const r = all.find((x) => x.id === id);
  if (r) { r.status = 'pending'; r.error = null; save(all); }
  return flush();
}

function remove(id) {
  save(load().filter((x) => x.id !== id));
}

// Lo que se enviaría (para mostrarlo antes de enviar).
function preview(input, lang) {
  return input.includeDiagnostics ? diagnostics(lang) : null;
}

// Copia en texto (para pegarla en otro sitio mientras no hay portal).
function asText(id) {
  const r = load().find((x) => x.id === id);
  return r ? JSON.stringify(r.payload, null, 2) : '';
}

module.exports = { recordError, diagnostics, preview, submit, flush, retry, remove, list, asText, config };
