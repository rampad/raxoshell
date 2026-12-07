// Destinos de las copias, todos con la misma forma:
//   writer(ruta) → flujo de escritura · reader(ruta) → flujo de lectura · list(carpeta) · removeDir · putText · getText · test
// Estructura: <raíz>/<servidor>/<copia>/<fecha>/{archivos…, manifest.json}
const fs = require('fs');
const path = require('path');
const { PassThrough } = require('stream');
const { _t } = require('../../i18n/i18n');
const ssh = require('../ssh');
const s3 = require('./s3');

const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
const safeRel = (p) => {
  const n = path.posix.normalize(String(p)).replace(/^\/+/, '');
  if (n.startsWith('..') || n.includes('/../')) throw new Error(_t('Ruta no válida'));
  return n;
};

function local(cfg) {
  const root = cfg.path;
  const abs = (p) => path.join(root, safeRel(p));
  return {
    describe: () => root.replace(/^\/Users\/[^/]+/, '~'),
    async test() {
      fs.mkdirSync(root, { recursive: true });
      const t = path.join(root, '.raxoshell-test');
      fs.writeFileSync(t, 'ok');
      fs.unlinkSync(t);
    },
    writer(p) { fs.mkdirSync(path.dirname(abs(p)), { recursive: true }); return fs.createWriteStream(abs(p), { mode: 0o600 }); },
    async reader(p) { return fs.createReadStream(abs(p)); },
    async list(dir) {
      const base = abs(dir);
      const out = [];
      const walk = (d, rel) => {
        let ents = [];
        try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
        for (const e of ents) {
          const r = rel ? `${rel}/${e.name}` : e.name;
          if (e.isDirectory()) walk(path.join(d, e.name), r);
          else out.push({ key: r, size: fs.statSync(path.join(d, e.name)).size });
        }
      };
      walk(base, '');
      return out;
    },
    async removeDir(p) { fs.rmSync(abs(p), { recursive: true, force: true }); },
    async putText(p, text) { fs.mkdirSync(path.dirname(abs(p)), { recursive: true }); fs.writeFileSync(abs(p), text, { mode: 0o600 }); },
    async getText(p) { return fs.readFileSync(abs(p), 'utf8'); },
  };
}

function bucket(cfg) {
  const c = s3.client(cfg);
  return {
    describe: () => `s3://${cfg.bucket}/${cfg.prefix || ''}`.replace(/\/$/, ''),
    test: () => c.test(),
    writer: (p) => c.writer(safeRel(p)),
    reader: async (p) => c.get(safeRel(p)),
    async list(dir) {
      const pre = safeRel(dir).replace(/\/?$/, '/');
      return (await c.list(pre)).map((o) => ({ key: o.key.slice(pre.length), size: o.size }));
    },
    async removeDir(dir) {
      const pre = safeRel(dir).replace(/\/?$/, '/');
      for (const o of await c.list(pre)) await c.remove(o.key);
    },
    putText: (p, text) => c.putSmall(safeRel(p), text),
    async getText(p) {
      const res = await c.get(safeRel(p));
      const chunks = [];
      for await (const ch of res) chunks.push(ch);
      return Buffer.concat(chunks).toString('utf8');
    },
  };
}

// Otro servidor tuyo, por SSH (sin instalar nada: mkdir, cat, find, rm)
function server(cfg) {
  const root = String(cfg.dir || '').replace(/\/+$/, '');
  if (!root.startsWith('/') && !root.startsWith('~')) throw new Error(_t('La carpeta del servidor de destino tiene que ser una ruta absoluta'));
  const abs = (p) => `${root}/${safeRel(p)}`;
  const sh = (p) => (p.startsWith('~') ? `"$HOME"${q(p.slice(1))}` : q(p));
  const run = async (cmd, ms = 60000) => {
    const r = await ssh.run(cfg.serverId, cmd, ms);
    if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim().split('\n').pop() || _t('Falló en el servidor de destino'));
    return r.stdout;
  };
  return {
    describe: () => root,
    async test() { await run(`mkdir -p ${sh(root)} && t=${sh(root)}/.raxoshell-test && echo ok > "$t" && rm -f "$t"`); },
    writer(p) {
      const out = new PassThrough();
      const dir = path.posix.dirname(abs(p));
      out.done = (async () => {
        const st = await ssh.execStream(cfg.serverId, `mkdir -p ${sh(dir)} && umask 077 && cat > ${sh(abs(p))}`);
        let err = '';
        st.stderr.on('data', (d) => { err += d; });
        st.resume(); // sin leer la salida, el canal no llega a cerrarse
        out.pipe(st);
        await new Promise((resolve, reject) => st.on('close', (code) => (code === 0 ? resolve() : reject(new Error(err.trim() || _t('Falló en el servidor de destino'))))));
      })();
      // el que escribe espera a «finish» del flujo: lo retrasamos hasta que el servidor termine
      const origEnd = out.end.bind(out);
      out.end = (...a) => { origEnd(...a); return out; };
      return out;
    },
    async reader(p) { const st = await ssh.execStream(cfg.serverId, `cat ${sh(abs(p))}`); st.end(); return st; },
    async list(dir) {
      const out = await run(`d=${sh(abs(dir))}; [ -d "$d" ] && cd "$d" && find . -type f -printf '%P\\t%s\\n' || true`);
      return out.split('\n').filter(Boolean).map((l) => { const [key, size] = l.split('\t'); return { key, size: Number(size) }; });
    },
    async removeDir(dir) { await run(`rm -rf -- ${sh(abs(dir))}`); },
    async putText(p, text) {
      const st = await ssh.execStream(cfg.serverId, `mkdir -p ${sh(path.posix.dirname(abs(p)))} && umask 077 && cat > ${sh(abs(p))}`);
      st.resume(); st.stderr.resume();
      await new Promise((resolve, reject) => { st.on('close', (c) => (c === 0 ? resolve() : reject(new Error(_t('Falló en el servidor de destino'))))); st.end(text); });
    },
    async getText(p) { return run(`cat ${sh(abs(p))}`); },
  };
}

function open(dest) {
  if (dest.kind === 'local') return local(dest);
  if (dest.kind === 's3') return bucket(dest);
  if (dest.kind === 'server') return server(dest);
  throw new Error(_t('Destino no válido'));
}

module.exports = { open };
