#!/usr/bin/env node
// Genera src/renderer/licenses.json: los componentes de código abierto que van dentro de RaxoShell
// (dependencias de producción, el visor noVNC empaquetado, Electron/Chromium y los iconos) con su licencia.
// Se ejecuta al compilar (scripts/build-*.sh) y con `npm run licenses`.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const nm = path.join(root, 'node_modules');
const out = path.join(root, 'src', 'renderer', 'licenses.json');

const LICENSE_FILES = /^(licen[cs]e|copying|notice)(\.(md|txt|markdown))?$/i;
function licenseText(dir) {
  try {
    const f = fs.readdirSync(dir).find((x) => LICENSE_FILES.test(x));
    return f ? fs.readFileSync(path.join(dir, f), 'utf8').trim() : '';
  } catch { return ''; }
}
function repoUrl(pkg) {
  let r = pkg.repository;
  if (r && typeof r === 'object') r = r.url;
  if (!r) return pkg.homepage || '';
  r = String(r).replace(/^git\+/, '').replace(/\.git$/, '').replace(/^git:\/\//, 'https://');
  if (/^github:/.test(r)) r = 'https://github.com/' + r.slice(7);
  if (/^[\w.-]+\/[\w.-]+$/.test(r)) r = 'https://github.com/' + r;
  return r;
}
function fromDir(dir) {
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  const lic = typeof pkg.license === 'string' ? pkg.license : pkg.license?.type || (pkg.licenses || []).map((l) => l.type).join(' OR ') || '';
  return { name: pkg.name, version: pkg.version, license: lic || '?', url: repoUrl(pkg), text: licenseText(dir) };
}

// Dependencias de producción (las que se empaquetan)
// (en Windows npm es npm.cmd y solo se puede lanzar con shell)
const dirs = execFileSync('npm', ['ls', '--omit=dev', '--all', '--parseable'], { cwd: root, encoding: 'utf8', shell: process.platform === 'win32' })
  .split('\n').map((l) => l.trim()).filter((l) => l && l !== root && l.startsWith(nm));
const seen = new Map();
for (const d of new Set(dirs)) {
  try { const p = fromDir(d); seen.set(`${p.name}@${p.version}`, p); } catch { /* sin package.json */ }
}
// noVNC: es una dependencia de desarrollo, pero se empaqueta dentro de src/renderer/vendor/novnc.js
if (fs.existsSync(path.join(nm, '@novnc', 'novnc'))) { const p = fromDir(path.join(nm, '@novnc', 'novnc')); seen.set(`${p.name}@${p.version}`, p); }

// Electron (y Chromium, que lleva dentro)
const ePkg = path.join(nm, 'electron');
if (fs.existsSync(ePkg)) {
  const p = fromDir(ePkg);
  if (!p.text && fs.existsSync(path.join(ePkg, 'dist', 'LICENSE'))) p.text = fs.readFileSync(path.join(ePkg, 'dist', 'LICENSE'), 'utf8').trim();
  seen.set(`electron@${p.version}`, p);
}
const extra = [
  {
    name: 'Chromium', version: '', license: 'BSD-3-Clause y otras', url: 'https://www.chromium.org/',
    text: 'Electron incluye Chromium y sus componentes, cada uno con su propia licencia (principalmente BSD-3-Clause).\n'
      + 'La lista completa va dentro de la app, en el archivo LICENSES.chromium.html junto al ejecutable.',
  },
  {
    name: 'Lucide / Feather (iconos)', version: '', license: 'ISC', url: 'https://lucide.dev/',
    text: 'ISC License\n\nCopyright (c) for portions of Lucide are held by Cole Bemis 2013-2022 as part of Feather (MIT). '
      + 'All other copyright (c) for Lucide are held by Lucide Contributors 2022.\n\n'
      + 'Permission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby granted, '
      + 'provided that the above copyright notice and this permission notice appear in all copies.\n\n'
      + 'THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING ALL '
      + 'IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT, '
      + 'INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN '
      + 'ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF '
      + 'THIS SOFTWARE.',
  },
];

const list = [...seen.values(), ...extra].sort((a, b) => a.name.localeCompare(b.name));
fs.writeFileSync(out, JSON.stringify(list, null, 1) + '\n');
const missing = list.filter((p) => !p.text).map((p) => p.name);
console.log(`licencias: ${list.length} componentes → ${path.relative(root, out)}` + (missing.length ? ` · sin texto de licencia: ${missing.join(', ')}` : ''));
