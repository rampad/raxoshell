/* Editor de texto ligero: textarea con números de línea, resaltado simple para archivos de configuración,
   sangría automática, Tab, buscar (⌘F) y guardar (⌘S). Sin dependencias. */
const HL_LIMIT = 300 * 1024; // por encima, sin resaltado (para que escribir siga siendo fluido)

function editorLang(name) {
  const n = name.toLowerCase();
  const ext = n.includes('.') ? n.split('.').pop() : '';
  if (/^(dockerfile|makefile|caddyfile|\.bashrc|\.profile|\.bash_profile|\.zshrc|crontab|hosts|fstab|sshd_config|ssh_config)$/.test(n)) return 'hash';
  if (n === '.env' || n.startsWith('.env.') || ext === 'env') return 'env';
  if (['ini', 'cfg', 'conf', 'cnf', 'toml', 'service', 'socket', 'timer', 'mount', 'target', 'network', 'desktop', 'properties'].includes(ext)) return 'ini';
  if (['yml', 'yaml'].includes(ext)) return 'yaml';
  if (['js', 'mjs', 'cjs', 'ts', 'json', 'jsonc', 'go', 'rs', 'java', 'c', 'h', 'cpp', 'php', 'css', 'scss'].includes(ext)) return 'slash';
  if (['sh', 'bash', 'zsh', 'py', 'rb', 'pl', 'r', 'tf', 'nix'].includes(ext)) return 'hash';
  if (['md', 'markdown'].includes(ext)) return 'md';
  if (ext === 'sql') return 'sql';
  if (['log', 'txt', 'csv'].includes(ext)) return 'plain';
  return 'hash'; // la mayoría de archivos de /etc usan # para comentarios
}

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const span = (cls, s) => `<span class="${cls}">${esc(s)}</span>`;

const SQL_KW = new Set('select from where and or not in is null as on join left right inner outer full cross group by order having limit offset insert into values update set delete create table view index unique primary key foreign references alter drop add column if exists distinct union all case when then else end with returning begin commit rollback asc desc nulls first last like ilike between default true false explain analyze vacuum grant revoke cascade constraint check truncate schema database sequence function returns language trigger over partition window count sum avg min max coalesce now interval filter using lateral materialized refresh conflict do nothing'.split(' '));

function hlSql(line) {
  const re = /(--.*$)|('(?:''|[^'])*'?)|("(?:""|[^"])*"?)|(\b[a-z_]+\b)|(\b\d+(?:\.\d+)?\b)|(\$\d+|::\w+)/gi;
  let out = '';
  let last = 0;
  let m;
  while ((m = re.exec(line))) {
    out += esc(line.slice(last, m.index));
    if (m[1]) out += span('h-com', m[0]);
    else if (m[2]) out += span('h-str', m[0]);
    else if (m[3]) out += span('h-key', m[0]);
    else if (m[4]) out += SQL_KW.has(m[0].toLowerCase()) ? span('h-kw', m[0]) : esc(m[0]);
    else if (m[5]) out += span('h-num', m[0]);
    else out += span('h-sec', m[0]);
    last = m.index + m[0].length;
  }
  return out + esc(line.slice(last));
}

function hlLine(line, lang) {
  if (lang === 'plain') return esc(line);
  if (lang === 'sql') return hlSql(line);
  if (lang === 'md') {
    if (/^\s{0,3}#{1,6}\s/.test(line)) return span('h-sec', line);
    if (/^\s*```/.test(line)) return span('h-com', line);
    return esc(line);
  }
  // Línea completa de comentario o sección
  if (/^\s*#/.test(line) || ((lang === 'ini') && /^\s*;/.test(line))) return span('h-com', line);
  if ((lang === 'ini' || lang === 'hash') && /^\s*\[[^\]]*\]\s*$/.test(line)) return span('h-sec', line);
  let out = '';
  let rest = line;
  // Clave al principio:  clave = valor  /  clave: valor  /  export CLAVE=valor
  const km = lang !== 'slash' && rest.match(/^(\s*(?:export\s+|-\s+)?)([A-Za-z_][\w.\-/]*)(\s*(?:=|:(?=\s|$)))/);
  if (km) {
    out += esc(km[1]) + span('h-key', km[2]) + esc(km[3]);
    rest = rest.slice(km[0].length);
  }
  const re = lang === 'slash'
    ? /(\/\/.*$|\/\*.*?(?:\*\/|$))|("(?:\\.|[^"\\])*"?|'(?:\\.|[^'\\])*'?|`(?:\\.|[^`\\])*`?)|(\b(?:true|false|null|undefined|const|let|var|function|return|if|else|for|while|import|export|from|class|new|async|await|def|func|package)\b)|(\b\d+(?:\.\d+)?\b)/g
    : /((?:^|\s)#.*$)|("(?:\\.|[^"\\])*"?|'[^']*'?)|(\$\{?[A-Za-z_]\w*\}?|\b(?:true|false|yes|no|on|off|null)\b)|(\b\d+(?:\.\d+)?[kKmMgGsh%]?\b)/g;
  let last = 0;
  let m;
  while ((m = re.exec(rest))) {
    if (!m[0]) { re.lastIndex++; continue; }
    out += esc(rest.slice(last, m.index));
    const cls = m[1] ? 'h-com' : m[2] ? 'h-str' : m[3] ? 'h-kw' : 'h-num';
    out += span(cls, m[0]);
    last = m.index + m[0].length;
  }
  return out + esc(rest.slice(last));
}

function createEditor({ text, name, readOnly = false, onChange, onSave, onCursor, onRun, placeholder }) {
  const lang = editorLang(name);
  const gutter = h('pre', { class: 'ed-gutter' });
  const hl = h('pre', { class: 'ed-hl', 'aria-hidden': 'true' });
  const ta = h('textarea', { class: 'ed-ta', spellcheck: false, autocapitalize: 'off', autocomplete: 'off', readOnly });
  ta.setAttribute('autocorrect', 'off');
  ta.value = text;
  if (placeholder) ta.placeholder = placeholder;
  const findIn = h('input', { type: 'text', class: 'ed-find-in', placeholder: _t('Buscar…') });
  const findInfo = h('span', { class: 'faint ed-find-info' });
  const findBar = h('div', { class: 'ed-find', style: { display: 'none' } }, icon('search'), findIn, findInfo,
    h('button', { class: 'btn ghost small icon', title: _t('Cerrar (Esc)'), onclick: () => closeFind() }, icon('x')));
  const area = h('div', { class: 'ed-area' }, hl, ta);
  const el = h('div', { class: 'ed' }, findBar, h('div', { class: 'ed-body' }, h('div', { class: 'ed-gwrap' }, gutter), area));
  const indentUnit = /^\t/m.test(text) ? '\t' : lang === 'yaml' || /\.(json|js|ts|ya?ml)$/i.test(name) ? '  ' : '    ';

  let lines = -1;
  let queued = false;
  const paint = () => {
    queued = false;
    const v = ta.value;
    const n = v.split('\n').length;
    if (n !== lines) {
      lines = n;
      let g = '';
      for (let i = 1; i <= n; i++) g += i + '\n';
      gutter.textContent = g;
    }
    if (v.length <= HL_LIMIT) {
      el.classList.remove('no-hl');
      hl.innerHTML = v.split('\n').map((l) => hlLine(l, lang)).join('\n') + '\n';
    } else {
      el.classList.add('no-hl');
      hl.textContent = '';
    }
    sync();
  };
  const schedule = () => { if (!queued) { queued = true; requestAnimationFrame(paint); } };
  const sync = () => {
    hl.style.transform = `translate(${-ta.scrollLeft}px, ${-ta.scrollTop}px)`;
    gutter.style.transform = `translateY(${-ta.scrollTop}px)`;
  };
  const cursor = () => {
    if (!onCursor) return;
    const before = ta.value.slice(0, ta.selectionStart);
    const line = before.split('\n').length;
    onCursor(line, ta.selectionStart - before.lastIndexOf('\n'));
  };

  ta.addEventListener('scroll', sync);
  ta.addEventListener('input', () => { schedule(); onChange && onChange(); cursor(); });
  ta.addEventListener('keyup', cursor);
  ta.addEventListener('click', cursor);
  ta.addEventListener('keydown', (e) => {
    if (Keys.is(e, 'save')) { e.preventDefault(); onSave && onSave(); return; }
    if (Keys.is(e, 'runSql') && onRun) { e.preventDefault(); onRun(); return; }
    if (Keys.is(e, 'find')) { e.preventDefault(); openFind(); return; }
    if (Keys.is(e, 'findNext')) { e.preventDefault(); find(1); return; }
    if (Keys.is(e, 'findPrev')) { e.preventDefault(); find(-1); return; }
    if (readOnly) return;
    if (e.key === 'Tab' && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      if (e.shiftKey) return outdent();
      document.execCommand('insertText', false, indentUnit); // mantiene ⌘Z
    } else if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const v = ta.value;
      const start = v.lastIndexOf('\n', ta.selectionStart - 1) + 1;
      const indent = v.slice(start, ta.selectionStart).match(/^[ \t]*/)[0];
      if (indent) {
        e.preventDefault();
        document.execCommand('insertText', false, '\n' + indent);
      }
    }
  });

  function outdent() {
    const v = ta.value;
    const start = v.lastIndexOf('\n', ta.selectionStart - 1) + 1;
    const lead = v.slice(start).match(/^(\t| {1,4})/);
    if (!lead) return;
    const pos = ta.selectionStart;
    ta.setSelectionRange(start, start + lead[0].length);
    document.execCommand('delete');
    ta.setSelectionRange(Math.max(start, pos - lead[0].length), Math.max(start, pos - lead[0].length));
  }

  // Buscar
  function openFind() {
    findBar.style.display = '';
    const sel = ta.value.slice(ta.selectionStart, ta.selectionEnd);
    if (sel && !sel.includes('\n')) findIn.value = sel;
    findIn.focus();
    findIn.select();
  }
  function closeFind() {
    findBar.style.display = 'none';
    findInfo.textContent = '';
    ta.focus();
  }
  function find(dir = 1) {
    const needle = findIn.value;
    if (!needle) return;
    const hay = ta.value.toLowerCase();
    const n = needle.toLowerCase();
    let i = dir > 0 ? hay.indexOf(n, ta.selectionEnd) : hay.lastIndexOf(n, Math.max(0, ta.selectionStart - 1));
    if (i < 0) i = dir > 0 ? hay.indexOf(n) : hay.lastIndexOf(n); // dar la vuelta
    if (i < 0) { findInfo.textContent = _t('Sin resultados'); return; }
    let count = 0;
    for (let p = hay.indexOf(n); p >= 0 && count < 10000; p = hay.indexOf(n, p + n.length)) count++;
    findInfo.textContent = tn(count, '{0} coincidencia', '{0} coincidencias');
    ta.setSelectionRange(i, i + needle.length);
    const line = ta.value.slice(0, i).split('\n').length - 1;
    const lh = parseFloat(getComputedStyle(ta).lineHeight) || 18;
    ta.scrollTop = Math.max(0, line * lh - ta.clientHeight / 2);
    cursor();
  }
  findIn.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); find(e.shiftKey ? -1 : 1); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeFind(); }
    else if (Keys.is(e, 'findNext')) { e.preventDefault(); find(1); }
    else if (Keys.is(e, 'findPrev')) { e.preventDefault(); find(-1); }
    else if (Keys.is(e, 'save')) { e.preventDefault(); onSave && onSave(); }
  });

  paint();
  return {
    el,
    lang,
    getValue: () => ta.value,
    setValue(v) { ta.value = v; lines = -1; paint(); },
    focus: () => ta.focus(),
    selection: () => ta.value.slice(ta.selectionStart, ta.selectionEnd),
    textarea: ta,
    gotoLine(n) {
      const lines = ta.value.split('\n');
      const line = Math.max(1, Math.min(n, lines.length));
      let pos = 0;
      for (let i = 0; i < line - 1; i++) pos += lines[i].length + 1;
      ta.focus();
      ta.setSelectionRange(pos, pos + lines[line - 1].length);
      const lh = parseFloat(getComputedStyle(ta).lineHeight) || 19;
      ta.scrollTop = Math.max(0, (line - 1) * lh - ta.clientHeight / 3);
      sync();
      cursor();
    },
    refresh: () => { lines = -1; paint(); },
  };
}
