// Importar servidores desde ~/.ssh/config (Host, HostName, User, Port, IdentityFile, ProxyJump).
// Sigue las reglas de ssh: el primer valor que se encuentra para cada opción es el que vale, y los bloques
// con comodines (Host *) aportan valores por defecto. No se modifica el archivo.
const fs = require('fs');
const os = require('os');
const path = require('path');

const realHome = () => os.homedir().replace(/\/Library\/Containers\/[^/]+\/Data$/, '');
const expand = (p) => p.replace(/^~(?=$|\/)/, realHome());

function glob(pattern, text) {
  const re = new RegExp('^' + pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i');
  return re.test(text);
}
function matches(patterns, alias) {
  let ok = false;
  for (const p of patterns) {
    if (p.startsWith('!')) { if (glob(p.slice(1), alias)) return false; } else if (glob(p, alias)) ok = true;
  }
  return ok;
}

// Lee el archivo (y los Include) en bloques { patterns, opts: [[clave, valor]] }
function readBlocks(file, depth = 0, out = [{ patterns: ['*'], opts: [] }]) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return out; }
  let cur = out[out.length - 1];
  for (const raw of text.split('\n')) {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) continue;
    const m = line.match(/^(\S+)\s*=?\s*(.*)$/);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const val = m[2].trim().replace(/^"(.*)"$/, '$1');
    if (key === 'host') { cur = { patterns: val.split(/\s+/).filter(Boolean), opts: [] }; out.push(cur); }
    else if (key === 'match') { cur = { patterns: [], opts: [] }; out.push(cur); } // Match no se interpreta: se ignora su bloque
    else if (key === 'include' && depth < 4) {
      for (const pat of val.split(/\s+/)) {
        const abs = expand(pat).startsWith('/') ? expand(pat) : path.join(realHome(), '.ssh', pat);
        const dir = path.dirname(abs);
        let files = [];
        try { files = fs.readdirSync(dir).filter((f) => glob(path.basename(abs), f)).map((f) => path.join(dir, f)); } catch { /* no existe */ }
        for (const f of files.sort()) readBlocks(f, depth + 1, out);
      }
      cur = out[out.length - 1];
    } else cur.opts.push([key, val]);
  }
  return out;
}

function parse(file) {
  const blocks = readBlocks(file);
  const aliases = [];
  for (const b of blocks) for (const p of b.patterns) if (!/[*?!]/.test(p) && !aliases.includes(p)) aliases.push(p);
  return aliases.map((alias) => {
    const o = {};
    for (const b of blocks) {
      if (!matches(b.patterns, alias)) continue;
      for (const [k, v] of b.opts) if (!(k in o)) o[k] = v;
    }
    const host = (o.hostname || alias).replace(/%h/g, alias);
    const ident = o.identityfile && o.identityfile.toLowerCase() !== 'none' ? expand(o.identityfile.replace(/%d/g, realHome()).replace(/%u/g, os.userInfo().username)) : null;
    return {
      alias, host, port: Number(o.port) || 22, user: o.user || os.userInfo().username,
      identityFile: ident, proxyJump: o.proxyjump && o.proxyjump.toLowerCase() !== 'none' ? o.proxyjump.split(',')[0].trim() : null,
    };
  });
}

module.exports = { parse, defaultPath: () => path.join(realHome(), '.ssh', 'config') };
