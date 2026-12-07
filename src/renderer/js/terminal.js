/* Terminales SSH con xterm.js.
   Las sesiones viven aunque cambies de pestaña, servidor o vista. Una misma sesión se puede ver en la
   pestaña Terminal de su servidor o en el hub «Terminales» (todas las de todos los servidores).
   Las de la parte inferior del explorador de archivos van aparte (scope 'dock').
   Cada vista tiene 1, 2 o 4 paneles; el elemento de la sesión se mueve al panel donde se muestra. */
// Temas de color de la terminal (Ajustes → Terminal). Paletas públicas conocidas.
const P = (bg, fg, cursor, sel, n, b) => ({
  background: bg, foreground: fg, cursor, cursorAccent: bg, selectionBackground: sel,
  black: n[0], red: n[1], green: n[2], yellow: n[3], blue: n[4], magenta: n[5], cyan: n[6], white: n[7],
  brightBlack: b[0], brightRed: b[1], brightGreen: b[2], brightYellow: b[3], brightBlue: b[4], brightMagenta: b[5], brightCyan: b[6], brightWhite: b[7],
});
const TERM_THEMES = {
  raxoshell: { name: 'RaxoShell', theme: P('#0b0d11', '#e6e8ee', '#5b8cff', '#3d6fe666',
    ['#1c202a', '#f2545b', '#3ecf8e', '#f5b942', '#5b8cff', '#b07cff', '#4cc9f0', '#e6e8ee'],
    ['#6d7486', '#ff7a80', '#6be3ab', '#ffd27a', '#8fb0ff', '#c9a7ff', '#82d9ef', '#ffffff']) },
  onedark: { name: 'One Dark', theme: P('#282c34', '#abb2bf', '#528bff', '#3e4451',
    ['#3f4451', '#e06c75', '#98c379', '#e5c07b', '#61afef', '#c678dd', '#56b6c2', '#d7dae0'],
    ['#4f5666', '#be5046', '#a5e075', '#f0a45d', '#4dc4ff', '#de73ff', '#4cd1e0', '#e6e6e6']) },
  dracula: { name: 'Dracula', theme: P('#282a36', '#f8f8f2', '#f8f8f2', '#44475a',
    ['#21222c', '#ff5555', '#50fa7b', '#f1fa8c', '#bd93f9', '#ff79c6', '#8be9fd', '#f8f8f2'],
    ['#6272a4', '#ff6e6e', '#69ff94', '#ffffa5', '#d6acff', '#ff92df', '#a4ffff', '#ffffff']) },
  tokyonight: { name: 'Tokyo Night', theme: P('#1a1b26', '#c0caf5', '#c0caf5', '#33467c',
    ['#15161e', '#f7768e', '#9ece6a', '#e0af68', '#7aa2f7', '#bb9af7', '#7dcfff', '#a9b1d6'],
    ['#414868', '#f7768e', '#9ece6a', '#e0af68', '#7aa2f7', '#bb9af7', '#7dcfff', '#c0caf5']) },
  nord: { name: 'Nord', theme: P('#2e3440', '#d8dee9', '#d8dee9', '#434c5e',
    ['#3b4252', '#bf616a', '#a3be8c', '#ebcb8b', '#81a1c1', '#b48ead', '#88c0d0', '#e5e9f0'],
    ['#4c566a', '#bf616a', '#a3be8c', '#ebcb8b', '#81a1c1', '#b48ead', '#8fbcbb', '#eceff4']) },
  gruvbox: { name: 'Gruvbox', theme: P('#282828', '#ebdbb2', '#ebdbb2', '#504945',
    ['#282828', '#cc241d', '#98971a', '#d79921', '#458588', '#b16286', '#689d6a', '#a89984'],
    ['#928374', '#fb4934', '#b8bb26', '#fabd2f', '#83a598', '#d3869b', '#8ec07c', '#ebdbb2']) },
  monokai: { name: 'Monokai', theme: P('#272822', '#f8f8f2', '#f8f8f0', '#49483e',
    ['#272822', '#f92672', '#a6e22e', '#f4bf75', '#66d9ef', '#ae81ff', '#a1efe4', '#f8f8f2'],
    ['#75715e', '#f92672', '#a6e22e', '#f4bf75', '#66d9ef', '#ae81ff', '#a1efe4', '#f9f8f5']) },
  solarizeddark: { name: 'Solarized Dark', theme: P('#002b36', '#839496', '#93a1a1', '#073642',
    ['#073642', '#dc322f', '#859900', '#b58900', '#268bd2', '#d33682', '#2aa198', '#eee8d5'],
    ['#586e75', '#cb4b16', '#859900', '#b58900', '#268bd2', '#6c71c4', '#2aa198', '#fdf6e3']) },
  solarizedlight: { name: 'Solarized Light', light: true, theme: P('#fdf6e3', '#657b83', '#586e75', '#eee8d5',
    ['#073642', '#dc322f', '#859900', '#b58900', '#268bd2', '#d33682', '#2aa198', '#eee8d5'],
    ['#586e75', '#cb4b16', '#859900', '#b58900', '#268bd2', '#6c71c4', '#2aa198', '#002b36']) },
  githublight: { name: 'GitHub Light', light: true, theme: P('#ffffff', '#24292f', '#0969da', '#b6e3ff',
    ['#24292f', '#cf222e', '#116329', '#4d2d00', '#0969da', '#8250df', '#1b7c83', '#6e7781'],
    ['#57606a', '#a40e26', '#1a7f37', '#633c01', '#218bff', '#a475f9', '#3192aa', '#8c959f']) },
};
const TERM_FONTS = IS_LINUX ? [['DejaVu Sans Mono', "'DejaVu Sans Mono', monospace"], ['Ubuntu Mono', "'Ubuntu Mono', 'DejaVu Sans Mono', monospace"],
  ['Liberation Mono', "'Liberation Mono', monospace"], ['JetBrains Mono', "'JetBrains Mono', 'DejaVu Sans Mono', monospace"], ['Fira Code', "'Fira Code', 'DejaVu Sans Mono', monospace"]]
  : IS_WIN ? [['Cascadia Mono', "'Cascadia Mono', Consolas, monospace"], ['Consolas', 'Consolas, monospace'],
  ['JetBrains Mono', "'JetBrains Mono', 'Cascadia Mono', Consolas, monospace"], ['Fira Code', "'Fira Code', 'Cascadia Mono', Consolas, monospace"],
  ['Courier New', "'Courier New', monospace"]] : [['SF Mono', "'SF Mono', Menlo, monospace"], ['Menlo', 'Menlo, monospace'], ['Monaco', 'Monaco, monospace'],
  ['JetBrains Mono', "'JetBrains Mono', 'SF Mono', Menlo, monospace"], ['Fira Code', "'Fira Code', 'SF Mono', Menlo, monospace"],
  ['Courier New', "'Courier New', monospace"]];
// «auto»: sigue la apariencia de la app (oscura → RaxoShell, clara → GitHub Light).
const termTheme = (key) => {
  if (!key || key === 'auto') return document.documentElement.dataset.theme === 'light' ? TERM_THEMES.githublight : TERM_THEMES.raxoshell;
  return TERM_THEMES[key] || TERM_THEMES.raxoshell;
};
const termFont = (name) => (TERM_FONTS.find((f) => f[0] === name) || TERM_FONTS[0])[1];
// El fondo de los paneles sigue al tema (sin franjas de otro color alrededor de la terminal).
function applyTermColors(key) {
  const t = termTheme(key).theme;
  document.documentElement.style.setProperty('--term-bg', t.background);
}

// Distribuciones rápidas (columnas × filas); con el selector de cuadrícula se puede elegir cualquiera hasta 4 × 3.
const TERM_LAYOUTS = [[1, 1, 'layout1', _t('Un panel')], [2, 1, 'layout2', _t('Dos paneles lado a lado')], [2, 2, 'layout4', _t('Cuatro paneles')]];
const GRID_MAX = { c: 4, r: 3 };
// Valor guardado: «CxR» (antes era 1, 2 o 4 paneles).
function parseGrid(v) {
  if (v === 2) return { c: 2, r: 1 };
  if (v === 4) return { c: 2, r: 2 };
  const m = /^(\d)x(\d)$/.exec(String(v));
  if (!m) return { c: 1, r: 1 };
  return { c: Math.min(GRID_MAX.c, Math.max(1, +m[1])), r: Math.min(GRID_MAX.r, Math.max(1, +m[2])) };
}

const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
// cd a una carpeta remota; «~» y «~/x» se dejan sin comillas para que el shell los expanda.
// Línea para ir a una carpeta en la terminal del servidor (PowerShell si es Windows)
function cdLine(id, dir, clear = false) {
  if (isWinServer(id)) {
    let target = '~';
    if (dir && dir !== '~') target = dir.startsWith('~/') ? `(Join-Path ~ '${dir.slice(2).replace(/'/g, "''")}')` : `'${winPath(dir).replace(/'/g, "''")}'`;
    return ` Set-Location ${target}${clear ? '; Clear-Host' : ''}\r`;
  }
  return ` ${cdCommand(dir)}${clear ? ' && clear' : ''}\r`;
}

function cdCommand(dir) {
  if (!dir || dir === '~') return 'cd';
  if (dir.startsWith('~/')) return `cd -- ~/${shq(dir.slice(2))}`;
  return `cd -- ${shq(dir)}`;
}

const Terms = {
  sessions: [], // todas las sesiones
  byTermId: {}, // termId -> sesión
  views: {}, // clave -> vista
  seq: 0,

  init() {
    api.term.onData((termId, data) => {
      const s = this.byTermId[termId];
      if (!s) return;
      s.pred.onOutput(data);
      s.term.write(data, () => s.pred.render());
    });
    // Predicciones sin confirmar + indicador de latencia
    setInterval(() => {
      for (const s of this.sessions) s.pred.tick();
      for (const v of this.mounted()) this.renderInfo(v);
    }, 150);
    api.term.onExit((termId) => {
      const s = this.byTermId[termId];
      if (!s) return;
      s.closed = true;
      s.termId = null;
      s.term.write(`\r\n\x1b[90m[${_t('sesión cerrada · pulsa Enter para reconectar')}]\x1b[0m\r\n`);
      delete this.byTermId[termId];
      this.refreshLabels();
    });
    this.ro = new ResizeObserver((entries) => { for (const e of entries) this.fitBody(e.target); });
    // ⌘T nueva terminal · ⌘⇧[ / ⌘⇧] pestaña anterior / siguiente
    window.addEventListener('keydown', (e) => {
      const which = Keys.is(e, 'newTerminal') ? 'new' : Keys.is(e, 'nextTerminal') ? 1 : Keys.is(e, 'prevTerminal') ? -1 : null;
      if (!which) return;
      const v = this.mounted().find((x) => x.kind !== 'dock');
      if (!v) return;
      e.preventDefault();
      if (which === 'new') this.newIn(v);
      else this.cycle(v, which);
    }, true);
  },

  // Ajustes → Terminal: se aplica también a las sesiones abiertas.
  applySettings(s) {
    applyTermColors(s.termTheme);
    const theme = termTheme(s.termTheme).theme;
    for (const x of this.sessions) {
      x.term.options.theme = theme;
      x.term.options.fontFamily = termFont(s.termFontFamily);
      x.term.options.cursorStyle = s.termCursorStyle || 'block';
      x.term.options.fontSize = s.termFontSize || 13;
      x.term.options.cursorBlink = s.termCursorBlink !== false;
      x.term.options.scrollback = s.termScrollback || 5000;
    }
    for (const v of this.mounted()) for (const p of v.paneEls) this.fitBody(p.body);
  },

  // ---------- Vistas ----------

  view(key, opts) {
    if (this.views[key]) return this.views[key];
    const grid = opts.split ? parseGrid(lsGet(`term.layout.${opts.kind}`, '1x1')) : { c: 1, r: 1 };
    const v = { key, ...opts, grid, layout: grid.c * grid.r, panes: [], focus: 0, paneEls: [], built: null };
    v.tabsEl = h('div', { class: 'term-tabs-list' });
    v.info = h('span', { class: 'term-info' });
    v.tools = h('div', { class: 'term-tools' });
    v.bar = h('div', { class: 'term-tabs' + (opts.kind === 'dock' ? ' compact' : '') }, v.tabsEl, v.tools);
    v.host = h('div', { class: 'term-host' });
    v.root = h('div', { class: 'term-wrap' }, v.bar, v.host);
    this.views[key] = v;
    return v;
  },

  serverView(id) {
    return this.view('srv:' + id, { kind: 'server', serverId: id, split: true, filter: (s) => s.scope === 'tab' && s.serverId === id });
  },
  hubView() {
    return this.view('hub', { kind: 'hub', split: true, multi: true, filter: (s) => s.scope === 'tab' });
  },
  dockView(id) {
    return this.view('dock:' + id, { kind: 'dock', serverId: id, filter: (s) => s.scope === 'dock' && s.serverId === id });
  },

  list(v) { return this.sessions.filter(v.filter); },
  mounted() { return Object.values(this.views).filter((v) => v.root.isConnected); },
  focused(v) { return this.sessions.find((s) => s.key === v.panes[v.focus]); },

  // Pestaña Terminal de un servidor
  mount(root, id) {
    const v = this.serverView(id);
    root.append(v.root);
    if (v.pendingCmd) {
      const cmd = v.pendingCmd;
      v.pendingCmd = null;
      this.newSession(id, 'tab', cmd, v);
    } else if (!this.list(v).length) this.newSession(id, 'tab', null, v);
    else this.render(v, true);
  },

  unmount() {},

  // Hub con las terminales de todos los servidores
  mountHub(root) {
    const v = this.hubView();
    root.append(v.root);
    this.render(v, true);
  },

  // Panel inferior del explorador de archivos. dir: abrir una sesión nueva situada ahí.
  mountDock(root, id, { dir = null, cwd, onHide }) {
    const v = this.dockView(id);
    v.cwd = cwd;
    v.onHide = onHide;
    if (v.root.parentNode !== root) root.replaceChildren(v.root);
    if (dir || !this.list(v).length) this.newSession(id, 'dock', cdLine(id, dir || cwd(), true), v);
    else this.render(v, true);
  },

  // Abre una terminal nueva ya situada en una carpeta, en la pestaña Terminal.
  openAt(id, dir) {
    this.serverView(id).pendingCmd = cdLine(id, dir);
    App.go({ view: 'server', id, tab: 'terminal' });
  },

  // Desde la paleta: pestaña Terminal del servidor con una sesión nueva (o la primera).
  newTab(id) {
    const v = this.serverView(id);
    const had = this.list(v).length > 0;
    App.go({ view: 'server', id, tab: 'terminal' });
    if (had) this.newSession(id, 'tab', null, v);
  },

  // Nueva sesión en una vista: mismo servidor que la sesión enfocada (en el hub, si no hay, pregunta).
  newIn(v, anchor) {
    if (v.kind === 'dock') return this.newSession(v.serverId, 'dock', cdLine(v.serverId, v.cwd?.(), true), v);
    if (v.kind === 'server') return this.newSession(v.serverId, 'tab', null, v);
    const cur = this.focused(v);
    if (cur && !anchor) return this.newSession(cur.serverId, 'tab', null, v);
    if (State.servers.length === 1) return this.newSession(State.servers[0].id, 'tab', null, v);
    if (anchor) return;
    const first = State.servers.find((s) => State.status[s.id]?.state === 'online') || State.servers[0];
    if (first) this.newSession(first.id, 'tab', null, v);
  },

  serverItems(v) {
    return [
      { header: _t('Abrir terminal en') },
      ...State.servers.map((s) => ({
        icon: 'server', label: s.name, hint: STATE_LABEL[State.status[s.id]?.state || 'connecting'],
        run: () => this.newSession(s.id, 'tab', null, v),
      })),
    ];
  },

  // ---------- Sesiones ----------

  newSession(id, scope, initCmd, v) {
    const term = new Terminal({
      fontFamily: termFont(State.appSettings?.termFontFamily),
      fontSize: State.appSettings?.termFontSize || 13,
      lineHeight: 1.15,
      cursorBlink: State.appSettings?.termCursorBlink !== false,
      cursorStyle: State.appSettings?.termCursorStyle || 'block',
      allowProposedApi: true,
      scrollback: State.appSettings?.termScrollback || 5000, // ~12 bytes por celda (Ajustes → Terminal)
      macOptionIsMeta: true,
      theme: termTheme(State.appSettings?.termTheme).theme,
    });
    const fit = new FitAddon.FitAddon();
    term.loadAddon(fit);
    // Atajos de la app fuera de la terminal; en Windows, copiar y pegar como en Windows Terminal:
    // Ctrl+C copia si hay selección (si no, interrumpe), Ctrl+V pega, Ctrl+Mayús+C / Ctrl+Mayús+V siempre.
    term.attachCustomKeyEventHandler((e) => {
      if (Keys.isAny(e)) return false;
      if (IS_MAC || e.type !== 'keydown' || !e.ctrlKey || e.altKey) return true;
      if (e.code === 'KeyC' && (e.shiftKey || term.hasSelection())) {
        e.preventDefault();
        if (term.hasSelection()) { api.clip.write(term.getSelection()); term.clearSelection(); }
        return false;
      }
      if (e.code === 'KeyV') {
        e.preventDefault();
        api.clip.read().then((t) => { if (t) term.paste(t); }).catch(() => {});
        return false;
      }
      return true;
    });
    const el = h('div', { class: 'term-sess' });
    const n = this.sessions.filter((x) => x.serverId === id && x.scope === scope).length + 1;
    const s = { key: ++this.seq, serverId: id, scope, term, fit, el, termId: null, closed: false, title: _t('Terminal {0}', n), initCmd };
    s.pred = new Predictor(s);
    this.sessions.push(s);
    // xterm necesita estar en el documento para medir: se abre dentro del panel enfocado.
    if (v) {
      if (v.panes.length < v.layout) v.panes.length = v.layout;
      v.panes[v.focus] = s.key;
    }
    const tmp = v && v.root.isConnected ? null : h('div', { style: { position: 'absolute', left: '-9999px', width: '800px', height: '400px' } }, el);
    if (tmp) document.body.append(tmp);
    else this.render(v);
    term.open(el);
    if (tmp) { el.remove(); tmp.remove(); }

    term.onData((data) => {
      if (s.termId) {
        s.pred.onInput(data);
        api.term.write(s.termId, data);
        // Hub en «Escribir en todas»: lo mismo va a las demás terminales visibles
        const hub = this.views.hub;
        if (this.broadcast && hub?.root.isConnected && hub.panes.includes(s.key)) {
          for (const k of hub.panes) {
            const o = k !== s.key && this.sessions.find((x) => x.key === k);
            if (o?.termId) api.term.write(o.termId, data);
          }
        }
      } else if (s.closed && data === '\r') this.connect(s);
    });
    term.onScroll(() => s.pred.render());
    term.onResize(() => s.pred.render());
    term.onResize(({ cols, rows }) => s.termId && api.term.resize(s.termId, cols, rows));
    term.onTitleChange((t) => {
      s.title = t.length > 32 ? t.slice(0, 32) + '…' : t;
      this.refreshLabels();
    });
    el.addEventListener('focusin', () => {
      for (const x of this.mounted()) {
        const i = x.panes.indexOf(s.key);
        if (i >= 0 && x.focus !== i) this.setFocus(x, i);
      }
    });

    if (v) this.render(v);
    this.changed();
    this.connect(s);
    requestAnimationFrame(() => term.focus());
    return s;
  },

  async connect(s) {
    s.closed = false;
    s.pred.newEpoch();
    s.term.write(`\x1b[90m${_t('Conectando…')}\x1b[0m\r\n`);
    try {
      try { s.fit.fit(); } catch { /* aún sin tamaño */ }
      s.termId = await api.term.open(s.serverId, s.term.cols, s.term.rows);
      this.byTermId[s.termId] = s;
      if (s.initCmd) { // el espacio inicial evita que quede en el historial de bash
        api.term.write(s.termId, s.initCmd);
        s.initCmd = null;
      }
    } catch (err) {
      s.closed = true;
      s.term.write(`\x1b[31m${err.message}\x1b[0m\r\n\x1b[90m[${_t('pulsa Enter para reintentar')}]\x1b[0m\r\n`);
    }
    this.refreshLabels();
  },

  close(key) {
    const i = this.sessions.findIndex((s) => s.key === key);
    if (i < 0) return;
    const [s] = this.sessions.splice(i, 1);
    if (s.termId) {
      api.term.close(s.termId);
      delete this.byTermId[s.termId];
    }
    s.term.dispose();
    s.el.remove();
    for (const v of Object.values(this.views)) {
      const j = v.panes.indexOf(key);
      if (j < 0) continue;
      // el panel que queda libre muestra la pestaña vecina
      const rest = this.list(v).filter((x) => !v.panes.includes(x.key));
      v.panes[j] = rest.length ? rest[Math.max(0, Math.min(rest.length - 1, i - 1))]?.key ?? rest[0].key : null;
    }
    for (const v of this.mounted()) {
      if (this.dying === v.serverId) continue;
      if (!this.list(v).length && v.kind === 'server') { this.newSession(v.serverId, 'tab', null, v); continue; }
      if (!this.list(v).length && v.kind === 'dock') { v.onHide?.(); continue; }
      this.render(v);
      this.focused(v)?.term.focus();
    }
    this.changed();
  },

  // Al borrar un servidor
  destroy(id) {
    this.dying = id;
    for (const s of this.sessions.filter((x) => x.serverId === id)) this.close(s.key);
    this.dying = null;
    for (const k of ['srv:' + id, 'dock:' + id]) {
      const v = this.views[k];
      if (!v) continue;
      for (const p of v.paneEls) this.ro.unobserve(p.body);
      delete this.views[k];
    }
  },

  // Muestra una sesión en el panel enfocado (o enfoca el panel donde ya está).
  show(v, key) {
    const i = v.panes.indexOf(key);
    if (i >= 0) v.focus = i;
    else v.panes[v.focus] = key;
    this.render(v);
    requestAnimationFrame(() => this.focused(v)?.term.focus());
  },

  cycle(v, dir) {
    const list = this.list(v);
    if (list.length < 2) return;
    const i = list.findIndex((s) => s.key === v.panes[v.focus]);
    this.show(v, list[(i + dir + list.length) % list.length].key);
  },

  setFocus(v, i) {
    v.focus = i;
    v.paneEls.forEach((p, j) => p.el.classList.toggle('focus', v.layout > 1 && j === i));
    this.renderTabs(v);
    this.renderInfo(v);
  },

  setLayout(v, c, r) {
    v.grid = { c, r };
    v.layout = c * r;
    lsSet(`term.layout.${v.kind}`, `${c}x${r}`);
    if (v.focus >= v.layout) v.focus = 0;
    this.render(v, true);
  },

  // Selector de cuadrícula: pasa el ratón para elegir columnas × filas (como al insertar una tabla).
  gridPicker(v, btn) {
    FilesView.init(); // cierra el menú al hacer clic fuera
    FilesView.closeMenu();
    const cells = [];
    const label = h('div', { class: 'gp-label' });
    const mark = (c, r) => {
      for (const x of cells) x.el.classList.toggle('on', x.c <= c && x.r <= r);
      label.textContent = _t('{0} × {1} · {2} paneles', c, r, c * r);
    };
    const grid = h('div', { class: 'gp-grid', style: { gridTemplateColumns: `repeat(${GRID_MAX.c}, 22px)` } });
    for (let r = 1; r <= GRID_MAX.r; r++) {
      for (let c = 1; c <= GRID_MAX.c; c++) {
        const el = h('div', { class: 'gp-cell', onmouseenter: () => mark(c, r), onclick: () => { this.setLayout(v, c, r); FilesView.closeMenu(); } });
        cells.push({ el, c, r });
        grid.append(el);
      }
    }
    const m = h('div', { class: 'ctx-menu grid-picker', onclick: (e) => e.stopPropagation(), onmouseleave: () => mark(v.grid.c, v.grid.r) },
      h('div', { class: 'menu-header' }, _t('Paneles en la ventana')), grid, label);
    mark(v.grid.c, v.grid.r);
    document.body.append(m);
    const r = btn.getBoundingClientRect();
    m.style.left = Math.max(8, r.right - m.offsetWidth) + 'px';
    m.style.top = r.bottom + 6 + 'px';
    FilesView.menuEl = m;
    FilesView.menuAnchor = btn;
    btn.classList.add('open');
  },

  // ---------- Reordenar (arrastrar) ----------
  // Pestañas: arrastrar sobre otra pestaña la coloca antes o después. Sobre un panel: la muestra ahí
  // (si ya estaba en otro panel, se intercambian).

  dragKey: null,

  moveTab(key, targetKey, after) {
    if (key === targetKey) return;
    const from = this.sessions.findIndex((s) => s.key === key);
    const [s] = this.sessions.splice(from, 1);
    let to = this.sessions.findIndex((x) => x.key === targetKey);
    if (after) to++;
    this.sessions.splice(to, 0, s);
    for (const v of this.mounted()) this.renderTabs(v);
  },

  dropOnPane(v, i, key) {
    if (!this.list(v).some((s) => s.key === key)) return;
    const j = v.panes.indexOf(key);
    if (j === i) return;
    if (j >= 0) v.panes[j] = v.panes[i]; // intercambiar
    v.panes[i] = key;
    v.focus = i;
    this.render(v, true);
  },

  bindPaneDrop(v, p, i) {
    p.el.addEventListener('dragover', (e) => {
      if (this.dragKey == null) return;
      e.preventDefault();
      p.el.classList.add('drop');
    });
    p.el.addEventListener('dragleave', (e) => { if (!p.el.contains(e.relatedTarget)) p.el.classList.remove('drop'); });
    p.el.addEventListener('drop', (e) => {
      e.preventDefault();
      p.el.classList.remove('drop');
      if (this.dragKey != null) this.dropOnPane(v, i, this.dragKey);
    });
  },

  // ---------- Dibujo ----------

  render(v, refocus = false) {
    const list = this.list(v);
    if (!list.length && v.kind === 'hub') return this.renderEmptyHub(v);
    const n = v.layout;
    const keys = new Set(list.map((s) => s.key));
    let panes = [];
    for (let i = 0; i < n; i++) {
      const k = v.panes[i];
      panes.push(keys.has(k) && !panes.includes(k) ? k : null);
    }
    for (let i = 0; i < n; i++) {
      if (panes[i] != null) continue;
      const free = list.find((s) => !panes.includes(s.key));
      if (free) panes[i] = free.key;
    }
    v.panes = panes;
    if (v.focus >= n || panes[v.focus] == null) v.focus = Math.max(0, panes.findIndex((k) => k != null));
    this.buildPanes(v);
    v.paneEls.forEach((p, i) => {
      const s = list.find((x) => x.key === panes[i]);
      p.el.classList.toggle('focus', n > 1 && i === v.focus);
      p.body._sess = s || null;
      if (s) {
        if (s.el.parentNode !== p.body) p.body.replaceChildren(s.el);
      } else {
        p.body.replaceChildren(h('div', { class: 'term-empty' }, _t('Panel libre · elige una pestaña o abre otra terminal')));
      }
    });
    this.renderTabs(v);
    this.renderHeads(v);
    requestAnimationFrame(() => {
      for (const p of v.paneEls) this.fitBody(p.body);
      if (refocus) this.focused(v)?.term.focus();
    });
  },

  buildPanes(v) {
    const key = `${v.grid.c}x${v.grid.r}`;
    if (v.built === key && v.paneEls.length && v.paneEls[0].el.isConnected && v.host.contains(v.paneEls[0].el)) return;
    for (const p of v.paneEls) this.ro.unobserve(p.body);
    v.paneEls = Array.from({ length: v.layout }, (_, i) => {
      const p = { head: h('div', { class: 'term-pane-head' }), body: h('div', { class: 'term-pane-body' }) };
      p.el = h('div', { class: 'term-pane', onmousedown: () => { if (v.focus !== i) this.setFocus(v, i); } },
        v.layout > 1 ? p.head : null, p.body);
      if (v.layout > 1) {
        // la cabecera del panel se arrastra para moverlo a otro panel
        p.head.draggable = true;
        p.head.addEventListener('dragstart', (e) => {
          const s = p.body._sess;
          if (!s) return e.preventDefault();
          this.dragKey = s.key;
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', s.title);
        });
        p.head.addEventListener('dragend', () => { this.dragKey = null; });
      }
      this.bindPaneDrop(v, p, i);
      this.ro.observe(p.body);
      return p;
    });
    v.host.replaceChildren(h('div', {
      class: 'term-grid' + (v.layout > 1 ? ' multi' : ''),
      style: { gridTemplateColumns: `repeat(${v.grid.c}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${v.grid.r}, minmax(0, 1fr))` },
    }, ...v.paneEls.map((p) => p.el)));
    v.built = key;
  },

  renderEmptyHub(v) {
    for (const p of v.paneEls) this.ro.unobserve(p.body);
    v.paneEls = [];
    v.panes = [];
    v.built = null;
    v.host.replaceChildren(h('div', { class: 'term-hub-empty' },
      h('div', { class: 'big' }, icon('terminal')),
      h('h3', {}, _t('Todas tus terminales en un solo lugar')),
      h('p', { class: 'muted' }, _t('Abre sesiones SSH de cualquier servidor y velas en pestañas o lado a lado. Las que abras en la pestaña Terminal de cada servidor también aparecen aquí.')),
      State.servers.length
        ? h('div', { class: 'srv-pick' }, ...State.servers.map((s) =>
          h('button', { class: 'btn', onclick: () => this.newSession(s.id, 'tab', null, v) },
            h('span', { class: 'dot ' + (State.status[s.id]?.state || 'connecting') }), s.name)))
        : h('p', { class: 'muted' }, _t('Aún no has añadido servidores.'))));
    this.renderTabs(v);
  },

  stateDot(s) {
    return h('span', { class: 'dot ' + (s.termId ? 'online' : s.closed ? 'error' : 'connecting'), style: { width: '6px', height: '6px' } });
  },

  renderTabs(v) {
    const list = this.list(v);
    const active = v.panes[v.focus];
    const add = h('button', { class: 'btn ghost small icon', title: _t('Nueva terminal') + (Keys.get('newTerminal') ? ` (${Keys.label('newTerminal')})` : '') }, icon('plus'));
    if (v.kind === 'hub' && State.servers.length > 1) FilesView.dropdown(add, () => this.serverItems(v));
    else add.onclick = () => this.newIn(v, add);
    v.tabsEl.replaceChildren(
      ...list.map((s) => {
        const shown = v.panes.includes(s.key);
        const tab = h('div', {
          class: 'term-tab' + (s.key === active ? ' active' : shown && v.layout > 1 ? ' shown' : ''),
          title: (v.multi ? server(s.serverId)?.name + ' · ' : '') + s.title,
          draggable: 'true',
          onclick: () => this.show(v, s.key),
          onauxclick: (e) => { if (e.button === 1) this.close(s.key); },
          ondragstart: (e) => {
            this.dragKey = s.key;
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', s.title);
            tab.classList.add('dragging');
          },
          ondragend: () => { this.dragKey = null; tab.classList.remove('dragging'); v.tabsEl.querySelectorAll('.drop-l, .drop-r').forEach((x) => x.classList.remove('drop-l', 'drop-r')); },
          ondragover: (e) => {
            if (this.dragKey == null || this.dragKey === s.key) return;
            e.preventDefault();
            const r = tab.getBoundingClientRect();
            const after = e.clientX > r.left + r.width / 2;
            tab.classList.toggle('drop-r', after);
            tab.classList.toggle('drop-l', !after);
          },
          ondragleave: () => tab.classList.remove('drop-l', 'drop-r'),
          ondrop: (e) => {
            e.preventDefault();
            const after = tab.classList.contains('drop-r');
            tab.classList.remove('drop-l', 'drop-r');
            if (this.dragKey != null) this.moveTab(this.dragKey, s.key, after);
          },
        },
        this.stateDot(s),
        v.multi ? h('span', { class: 'term-srv' }, server(s.serverId)?.name || '?') : null,
        h('span', { class: 'term-title' }, s.title),
        h('button', { class: 'x', title: _t('Cerrar'), onclick: (e) => { e.stopPropagation(); this.close(s.key); } }, '×'));
        return tab;
      }),
      add);

    const tools = [h('span', { class: 'spacer' }), v.info];
    if (v.split && list.length) {
      const custom = !TERM_LAYOUTS.some(([c, r]) => c === v.grid.c && r === v.grid.r);
      const pick = h('button', { class: 'seg-btn' + (custom ? ' on' : ''), title: _t('Elegir cuántos paneles (hasta 4 × 3)') },
        custom ? h('span', { class: 'gp-cur' }, `${v.grid.c}×${v.grid.r}`) : icon('grid'), icon('chevDown'));
      pick.onclick = (e) => { e.stopPropagation(); if (FilesView.menuAnchor === pick) FilesView.closeMenu(); else this.gridPicker(v, pick); };
      tools.push(h('div', { class: 'seg term-layout' }, ...TERM_LAYOUTS.map(([c, r, ic, label]) =>
        h('button', { class: 'seg-btn' + (v.grid.c === c && v.grid.r === r ? ' on' : ''), title: label, onclick: () => this.setLayout(v, c, r) }, icon(ic))), pick));
    }
    if (v.kind === 'dock') {
      tools.push(
        h('button', { class: 'btn ghost small', title: _t('Hace cd en la terminal a la carpeta que estás viendo en el explorador'), onclick: () => {
          const s = this.focused(v);
          if (!s?.termId) return;
          api.term.write(s.termId, cdLine(v.serverId, v.cwd?.()));
          s.term.focus();
        } }, icon('folder'), _t('Ir a la carpeta actual')),
        h('button', { class: 'btn ghost small icon', title: _t('Ocultar el panel ({0}) · las sesiones siguen abiertas', Keys.label('filesTerminal') || '—'), onclick: () => v.onHide?.() }, icon('chevDown')));
    }
    // abrir en una ventana aparte (no desde la propia ventana aparte)
    if (v.kind !== 'dock' && !App.termWindow) {
      tools.push(h('button', { class: 'btn ghost small icon', title: _t('Abrir en una ventana aparte') + (Keys.get('newTermWindow') ? ` (${Keys.label('newTermWindow')})` : ''),
        onclick: () => api.win.openTerminals(v.kind === 'server' ? v.serverId : null) }, icon('layout2')));
    }
    v.tools.replaceChildren(...tools);
    this.renderInfo(v);
  },

  renderHeads(v) {
    if (v.layout < 2) return;
    v.paneEls.forEach((p) => {
      const s = p.body._sess;
      p.head.replaceChildren(...(s ? [
        this.stateDot(s),
        v.multi ? h('span', { class: 'term-srv' }, server(s.serverId)?.name || '?') : null,
        h('span', { class: 'term-title' }, s.title),
        h('span', { class: 'spacer' }),
        h('button', { class: 'x', title: _t('Cerrar sesión'), onclick: (e) => { e.stopPropagation(); this.close(s.key); } }, '×'),
      ] : [h('span', { class: 'faint' }, _t('Panel libre'))]).filter(Boolean));
    });
  },

  // Títulos y estados (sin mover nada)
  refreshLabels() {
    for (const v of this.mounted()) {
      if (!this.list(v).length && v.kind === 'hub') continue;
      this.renderTabs(v);
      this.renderHeads(v);
    }
    App.updateTermCount?.();
  },

  changed() {
    App.updateTermCount?.();
    if (App.current === TermHub) TermHub.updateSub();
  },

  fitBody(body) {
    const s = body._sess;
    if (!s || !body.isConnected || s.el.parentNode !== body) return;
    try { s.fit.fit(); } catch { /* aún sin tamaño */ }
  },

  // Indicador: latencia medida y si el eco predictivo está actuando.
  renderInfo(v) {
    const s = this.focused(v);
    if (!s) { v.info.textContent = ''; return; }
    const on = s.pred.enabled();
    const rtt = s.pred.srtt;
    let text;
    let cls = 'term-info';
    if (v.kind === 'dock') text = rtt == null ? '' : `${Math.round(rtt)} ms`;
    else if (!on) text = _t('Eco predictivo desactivado');
    else if (rtt == null) text = _t('Eco predictivo · midiendo latencia…');
    else if (rtt > PREDICT_MIN_RTT) { text = _t('Eco predictivo activo · {0} ms', Math.round(rtt)); cls += ' on'; }
    else text = _t('Latencia {0} ms · eco predictivo en espera', Math.round(rtt));
    if (on && rtt > PREDICT_MIN_RTT && v.kind === 'dock') cls += ' on';
    if (v.info.textContent !== text) v.info.textContent = text;
    v.info.className = cls;
    v.info.title = on
      ? _t('Muestra al instante lo que escribes (atenuado) mientras llega la respuesta del servidor. Se desactiva en Configurar.')
      : _t('Actívalo en Configurar → SSH');
  },
};

// Vista «Terminales» de la barra lateral
const TermHub = {
  mount(root) {
    this.sub = h('div', { class: 'sub' });
    root.append(
      h('div', { class: 'header' },
        h('div', {}, h('h1', {}, _t('Terminales')), this.sub),
        h('span', { class: 'spacer' }),
        (this.bcBtn = h('button', { class: 'btn' + (Terms.broadcast ? ' bc-on' : ''), title: _t('Lo que escribas en una terminal visible se escribe también en las demás terminales visibles del hub'),
          onclick: () => this.toggleBroadcast() }, icon('zap'), _t('Escribir en todas')))),
      h('div', { class: 'tab-body', style: { overflow: 'hidden' } }, (this.body = h('div', { style: { height: '100%' } }))));
    Terms.mountHub(this.body);
    this.updateSub();
  },
  unmount() {
    // al salir del hub se apaga, para no escribir en varios servidores sin darse cuenta
    if (Terms.broadcast) this.toggleBroadcast();
  },
  toggleBroadcast() {
    Terms.broadcast = !Terms.broadcast;
    this.bcBtn?.classList.toggle('bc-on', Terms.broadcast);
    Terms.hubView().root.classList.toggle('broadcast', Terms.broadcast);
    if (Terms.broadcast) toast(_t('Escribir en todas: activado · lo que escribas va a todas las terminales visibles'));
  },
  update() {
    const v = Terms.hubView();
    if (!Terms.list(v).length) Terms.renderEmptyHub(v); // estados de los servidores en los botones
  },
  updateSub() {
    if (!this.sub) return;
    const list = Terms.list(Terms.hubView());
    const srv = new Set(list.map((s) => s.serverId)).size;
    this.sub.textContent = list.length
      ? `${tn(list.length, '{0} sesión', '{0} sesiones')} · ${tn(srv, '{0} servidor', '{0} servidores')} · ${_t('{0} nueva · {1} {2} cambiar', Keys.label('newTerminal') || '—', Keys.label('prevTerminal'), Keys.label('nextTerminal'))}`
      : _t('Ninguna sesión abierta');
  },
};
