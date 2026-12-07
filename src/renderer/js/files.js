/* Pestaña Archivos: explorador remoto con editor, subidas/descargas y sudo opcional. */
const FILE_FAVS = [
  ['~', _t('Inicio'), 'home'],
  ['/', _t('Raíz /'), 'folder'],
  ['/etc', '/etc', 'folder'],
  ['/etc/nginx', '/etc/nginx', 'folder'],
  ['/etc/systemd/system', 'systemd', 'folder'],
  ['/var/log', '/var/log', 'folder'],
  ['/var/www', '/var/www', 'folder'],
  ['/opt', '/opt', 'folder'],
  ['/srv', '/srv', 'folder'],
  ['/tmp', '/tmp', 'folder'],
];
// Servidores Windows (por SFTP): carpetas del usuario y unidades
const FILE_FAVS_WIN = [
  ['~', _t('Inicio'), 'home'],
  ['~/Desktop', _t('Escritorio'), 'folder'],
  ['~/Documents', _t('Documentos'), 'folder'],
  ['~/Downloads', _t('Descargas'), 'folder'],
  ['/', _t('Unidades'), 'disk'],
  ['/C:/', 'C:\\', 'disk'],
  ['/D:/', 'D:\\', 'disk'],
  ['/C:/inetpub', 'inetpub (IIS)', 'folder'],
  ['/C:/ProgramData', 'ProgramData', 'folder'],
];
const favsFor = (id) => (isWinServer(id) ? FILE_FAVS_WIN : FILE_FAVS);
const MAX_ROWS_FILES = 3000;

const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sin almacenamiento */ } };
const joinPath = (dir, name) => (dir === '/' ? '' : dir) + '/' + name;
const parentPath = (p) => (p === '/' ? '/' : p.replace(/\/[^/]+\/?$/, '') || '/');

const within = (p, base) => p === base || p.startsWith(base === '/' ? '/' : base + '/');

// «/home/ben/proyecto/config» → «…/proyecto/config» (o «~/config» dentro de la carpeta personal)
function shortDir(dir, home) {
  if (home && (dir === home || dir.startsWith(home + '/'))) dir = '~' + dir.slice(home.length);
  const parts = dir.split('/');
  return parts.length > 3 ? '…/' + parts.slice(-2).join('/') : dir;
}

function permString(type, mode) {
  const m = parseInt(mode, 8);
  const t = type === 'dir' ? 'd' : type === 'link' ? 'l' : '-';
  let s = '';
  for (const shift of [6, 3, 0]) {
    const b = (m >> shift) & 7;
    s += (b & 4 ? 'r' : '-') + (b & 2 ? 'w' : '-') + (b & 1 ? 'x' : '-');
  }
  return t + s;
}

function fmtWhen(ms) {
  const d = new Date(ms);
  const now = new Date();
  const hm = d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return _t('hoy {0}', hm);
  const opts = { day: 'numeric', month: 'short' };
  if (d.getFullYear() !== now.getFullYear()) opts.year = 'numeric';
  return `${d.toLocaleDateString(locale(), opts)} ${hm}`;
}

// Diálogo con un campo de texto (Electron no implementa window.prompt).
function askText({ title, label, value = '', ok = _t('Aceptar'), select = null }) {
  return new Promise((resolve) => {
    const dlg = h('dialog', { class: 'small-dialog' });
    const input = h('input', { type: 'text', value, spellcheck: false });
    const done = (v) => { dlg.close(); dlg.remove(); resolve(v); };
    dlg.append(h('form', { onsubmit: (e) => { e.preventDefault(); done(input.value.trim() || null); } },
      h('div', { class: 'm-head' }, title),
      h('div', { class: 'm-body' }, label ? h('p', { class: 'muted', style: { marginTop: 0 } }, label) : null, input),
      h('div', { class: 'm-foot' }, h('span', { class: 'spacer' }),
        h('button', { type: 'button', class: 'btn', onclick: () => done(null) }, _t('Cancelar')),
        h('button', { type: 'submit', class: 'btn primary' }, ok))));
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); done(null); });
    document.body.append(dlg);
    dlg.showModal();
    input.focus();
    if (select) input.setSelectionRange(...select);
    else input.select();
  });
}

const FilesView = {
  ctxs: {},
  xfers: {}, // xid -> { server, label, done, total, state, error, el }
  inited: false,

  init() {
    if (this.inited) return;
    this.inited = true;
    api.files.onProgress((xid, d) => this.onProgress(xid, d));
    // Soltar un archivo fuera de la zona de subida no debe abrirlo en la ventana.
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', (e) => e.preventDefault());
    document.addEventListener('click', () => this.closeMenu());
    // ⌃` muestra u oculta la terminal integrada (como en VS Code). En captura para que no llegue a xterm.
    window.addEventListener('keydown', (e) => {
      if (!Keys.is(e, 'filesTerminal')) return;
      const r = State.route;
      if (r.view !== 'server' || r.tab !== 'archivos') return;
      e.preventDefault();
      e.stopPropagation();
      const c = this.ctx(r.id);
      this.toggleDock(r.id, !c.dockOpen);
    }, true);
  },

  ctx(id) {
    if (this.ctxs[id]) return this.ctxs[id];
    this.init();
    const c = {
      id, cwd: lsGet(`files.cwd.${id}`, null) || lsGet(`files.root.${id}`, null) || '~', entries: [], sel: null, loaded: false, sort: { key: 'name', dir: 1 },
      showHidden: lsGet('files.hidden', false), sudo: false, back: [], fwd: [], editor: null, editingPath: false,
    };
    c.crumbs = h('div', { class: 'crumbs', onclick: (e) => { if (e.target === c.crumbs) this.editPath(id); } });
    c.filter = h('input', { type: 'text', class: 'search', placeholder: _t('Filtrar…'), oninput: () => this.render(id) });
    c.btnBack = h('button', { class: 'btn icon small ghost', title: _t('Atrás'), onclick: () => this.history(id, -1) }, icon('chevLeft'));
    c.btnFwd = h('button', { class: 'btn icon small ghost', title: _t('Adelante'), onclick: () => this.history(id, 1) }, icon('chevRight'));
    c.btnUp = h('button', { class: 'btn icon small ghost', title: IS_MAC ? _t('Carpeta superior (⌘↑)') : _t('Carpeta superior') + ' (Alt+↑)', onclick: () => this.goUp(id) }, icon('arrowUp'));
    c.btnStar = h('button', { class: 'btn icon small ghost', title: _t('Añadir a favoritos'), onclick: () => this.toggleBookmark(id) }, icon('star'));
    c.btnSudo = h('button', { class: 'btn small sudo-btn', title: _t('Ver y editar como administrador'), onclick: () => this.setSudo(id, !c.sudo) }, icon('lock'), 'sudo');
    c.rootDir = lsGet(`files.root.${id}`, null);
    c.searchContent = false;
    c.searchIn = h('input', { type: 'text', class: 'side-search-in', spellcheck: false, oninput: () => this.onSearchInput(id),
      onkeydown: (e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); c.searchIn.value = ''; this.onSearchInput(id); }
        if (e.key === 'Enter') { e.preventDefault(); clearTimeout(c.searchTimer); this.search(id); }
      } });
    c.searchModeBtn = h('button', { class: 'icon-btn mode', title: _t('Buscar también dentro de los archivos (contenido)'), onclick: () => {
      c.searchContent = !c.searchContent;
      c.searchModeBtn.classList.toggle('on', c.searchContent);
      c.searchModeBtn.title = c.searchContent ? _t('Buscando dentro de los archivos · clic para buscar por nombre') : _t('Buscar también dentro de los archivos (contenido)');
      if (c.searchIn.value.trim().length >= 2) this.search(id);
      c.searchIn.focus();
    } }, 'Aa');
    c.sideTop = h('div', { class: 'side-top' });
    c.sideBody = h('div', { class: 'side-body' });
    c.side = h('div', { class: 'files-side' }, c.sideTop, c.sideBody);
    c.tree = {}; // ruta -> { open, dirs, loading, error }
    c.sideWidth = lsGet('files.sideWidth', 210);
    c.sideHidden = lsGet('files.sideHidden', false);
    c.resizer = h('div', { class: 'side-resizer', title: _t('Arrastra para cambiar el ancho') });
    c.sideWrap = h('div', { class: 'files-sidewrap', style: { width: c.sideWidth + 'px' } }, c.side, c.resizer);
    this.bindResizer(c);
    c.list = h('div', { class: 'files-list', tabindex: 0 });
    c.note = h('div', { class: 'files-note' });
    c.pane = h('div', { class: 'files-pane' });
    c.xferEl = h('div', { class: 'xfers' });
    c.listWrap = h('div', { class: 'files-listwrap' }, c.note, c.list);
    c.dockOpen = false;
    c.dockH = lsGet('files.dockH', 260);
    c.dockResizer = h('div', { class: 'dock-resizer', title: _t('Arrastra para cambiar la altura') });
    c.dockBody = h('div', { class: 'files-dock-body' });
    c.dock = h('div', { class: 'files-dock', style: { height: c.dockH + 'px', display: 'none' } }, c.dockResizer, c.dockBody);
    c.main = h('div', { class: 'files-main' + (c.sideHidden ? ' no-side' : '') }, c.sideWrap, c.listWrap, c.pane);
    const btnNew = h('button', { class: 'btn dd', title: _t('Crear o subir') }, icon('plus'), _t('Nuevo'), icon('chevDown'));
    this.dropdown(btnNew, () => this.newItems(id));
    const btnMore = h('button', { class: 'btn icon', title: _t('Más opciones') }, icon('more'));
    this.dropdown(btnMore, () => this.moreItems(id));
    c.root = h('div', { class: 'ops files' + (isWinServer(id) ? ' files-win' : '') },
      h('div', { class: 'ops-bar files-bar' },
        h('div', { class: 'nav-btns' }, c.btnBack, c.btnFwd, c.btnUp),
        c.crumbs, c.btnStar,
        c.filter, isWinServer(id) ? null : c.btnSudo, btnNew,
        isWinServer(id) ? null : h('button', { class: 'btn icon', title: _t('Uso del disco de esta carpeta'), onclick: () => DiskUsage.open(id, c.cwd === '~' ? '~' : c.cwd) }, icon('pie')),
        (c.btnTerm = h('button', { class: 'btn icon', title: _t('Terminal aquí abajo') + (Keys.get('filesTerminal') ? ` (${Keys.label('filesTerminal')})` : ''), onclick: () => this.toggleDock(id, !c.dockOpen) }, icon('terminal'))),
        h('button', { class: 'btn icon', title: _t('Actualizar'), onclick: () => this.load(id) }, icon('refresh')),
        btnMore),
      c.main, c.dock, c.xferEl);
    this.bindList(c);
    this.bindDock(c);
    this.ctxs[id] = c;
    return c;
  },

  mount(root, id) {
    const c = this.ctx(id);
    root.append(c.root);
    this.renderSideTop(id);
    this.renderSide(id);
    this.renderCrumbs(id);
    this.renderXfers(id);
    if (c.loaded) this.render(id);
    else c.list.replaceChildren(h('div', { class: 'empty' }, _t('Cargando…')));
    this.load(id, { quiet: c.loaded });
    if (c.editor?.ed) requestAnimationFrame(() => c.editor.ed.refresh());
    if (c.dockOpen) this.toggleDock(id, true);
  },

  // ---------- Terminal integrada (panel inferior) ----------

  toggleDock(id, open, dir = null) {
    const c = this.ctx(id);
    c.dockOpen = open;
    c.dock.style.display = open ? '' : 'none';
    c.btnTerm.classList.toggle('on', open);
    if (open) {
      Terms.mountDock(c.dockBody, id, { dir, cwd: () => c.cwd, onHide: () => this.toggleDock(id, false) });
    } else if (c.root.contains(document.activeElement)) c.list.focus();
  },

  bindDock(c) {
    c.dockResizer.addEventListener('mousedown', (e) => {
      e.preventDefault();
      const y0 = e.clientY;
      const h0 = c.dock.offsetHeight;
      document.body.classList.add('resizing-v');
      const move = (ev) => {
        const max = Math.max(160, c.root.clientHeight - 180);
        c.dockH = Math.round(Math.min(max, Math.max(120, h0 - (ev.clientY - y0))));
        c.dock.style.height = c.dockH + 'px';
      };
      const up = () => {
        document.body.classList.remove('resizing-v');
        window.removeEventListener('mousemove', move);
        window.removeEventListener('mouseup', up);
        lsSet('files.dockH', c.dockH);
      };
      window.addEventListener('mousemove', move);
      window.addEventListener('mouseup', up);
    });
    c.dockResizer.addEventListener('dblclick', () => {
      c.dockH = c.dockH > 300 ? 260 : Math.max(160, c.root.clientHeight - 180);
      c.dock.style.height = c.dockH + 'px';
      lsSet('files.dockH', c.dockH);
    });
  },

  unmount() { this.closeMenu(); },

  prefetch(id) {
    const c = this.ctx(id);
    if (!c.loaded && !c.loading) this.load(id, { quiet: true, silent: true });
  },

  // Ejecuta fn(sudo). Si falla por permisos, ofrece reintentar con sudo.
  async withPerm(id, fn) {
    const c = this.ctx(id);
    if (c.sudo) return Sudo.run(id, () => fn(true));
    try {
      return await fn(false);
    } catch (err) {
      if (err.code !== 'EACCES') throw err;
      if (!confirm(_t('Permiso denegado en {0}.\n\n¿Reintentar como administrador (sudo)?', server(id).name))) throw Object.assign(new Error(_t('Cancelado')), { code: 'CANCELLED' });
      this.setSudo(id, true, false);
      return Sudo.run(id, () => fn(true));
    }
  },

  setSudo(id, on, reload = true) {
    const c = this.ctx(id);
    c.sudo = on;
    c.btnSudo.classList.toggle('on', on);
    c.root.classList.toggle('as-root', on);
    if (reload) this.load(id);
  },

  fail(err) {
    if (err && err.code !== 'CANCELLED') toast(err.message, true);
  },

  // ---------- Navegación ----------

  async load(id, { quiet = false, silent = false, path } = {}) {
    const c = this.ctx(id);
    const target = path || c.cwd;
    const seq = (c.seq = (c.seq || 0) + 1);
    if (!quiet) c.list.classList.add('loading');
    c.loading = true;
    try {
      const r = await this.withPerm(id, (sudo) => api.files.list(id, target, sudo));
      if (seq !== c.seq) return false;
      c.cwd = r.path;
      if (target === '~') c.homeDir = r.path;
      c.entries = r.entries;
      c.partial = r.partial;
      c.loaded = true;
      lsSet(`files.cwd.${id}`, c.cwd);
      // El árbol lateral reutiliza este listado (sin otra consulta).
      if (c.tree[c.cwd]) Object.assign(c.tree[c.cwd], { items: this.childItems(c.entries), error: null });
      if (c.rootDir) this.reveal(id, c.cwd);
      if (c.sel && !c.entries.some((e) => e.name === c.sel)) c.sel = null;
      if (c.root.isConnected) { this.render(id); this.renderCrumbs(id); this.renderSide(id); }
      return true;
    } catch (err) {
      if (seq !== c.seq) return false;
      if (!c.loaded && c.rootDir && err.code === 'ENOENT' && target === c.rootDir) { // la raíz ya no existe
        c.rootDir = null;
        lsSet(`files.root.${id}`, null);
        this.renderSideTop(id);
      }
      if (!c.loaded && target !== '~' && err.code !== 'CANCELLED') { // la carpeta recordada ya no existe
        c.cwd = '~';
        return this.load(id, { quiet, silent });
      }
      if (!silent) this.fail(err);
      if (!c.loaded) c.list.replaceChildren(h('div', { class: 'empty err' }, err.message));
      return false;
    } finally {
      if (seq === c.seq) { c.loading = false; c.list.classList.remove('loading'); }
    }
  },

  async go(id, path, { record = true } = {}) {
    const c = this.ctx(id);
    const prev = c.cwd;
    if (await this.load(id, { path })) {
      if (record && prev !== c.cwd) { c.back.push(prev); c.fwd = []; }
      c.sel = null;
      c.filter.value = '';
      this.render(id);
      c.list.scrollTop = 0;
    }
  },

  history(id, dir) {
    const c = this.ctx(id);
    const from = dir < 0 ? c.back : c.fwd;
    const to = dir < 0 ? c.fwd : c.back;
    if (!from.length) return;
    const p = from.pop();
    to.push(c.cwd);
    this.go(id, p, { record: false });
  },

  editPath(id) {
    const c = this.ctx(id);
    const input = h('input', { type: 'text', class: 'path-in', value: c.cwd, spellcheck: false });
    const finish = (goTo) => {
      if (goTo && input.value.trim()) this.go(id, input.value.trim());
      this.renderCrumbs(id);
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    });
    input.addEventListener('blur', () => finish(false));
    c.crumbs.replaceChildren(input);
    input.focus();
    input.select();
  },

  goUp(id) {
    const c = this.ctx(id);
    if (c.rootDir && c.cwd === c.rootDir) return;
    this.go(id, parentPath(c.cwd));
  },

  renderCrumbs(id) {
    const c = this.ctx(id);
    const inRoot = c.rootDir && within(c.cwd, c.rootDir);
    const base = inRoot ? c.rootDir : '';
    const parts = (inRoot ? c.cwd.slice(base.length) : c.cwd).split('/').filter(Boolean);
    const out = [inRoot
      ? h('button', { class: 'crumb root' + (parts.length ? '' : ' last'), title: c.rootDir, onclick: () => this.go(id, c.rootDir) }, icon('folderOpen'), c.rootDir.split('/').pop() || '/')
      : h('button', { class: 'crumb', onclick: () => this.go(id, '/') }, '/')];
    parts.forEach((p, i) => {
      const full = (base === '/' ? '' : base) + '/' + parts.slice(0, i + 1).join('/');
      if (i || inRoot) out.push(h('span', { class: 'crumb-sep' }, '/'));
      out.push(h('button', { class: 'crumb' + (i === parts.length - 1 ? ' last' : ''), onclick: () => this.go(id, full) }, p));
    });
    if (c.rootDir && !inRoot) out.push(h('span', { class: 'crumb-out', title: _t('Estás fuera de la carpeta raíz') }, _t('fuera de la raíz')));
    out.push(h('button', { class: 'crumb-edit', title: _t('Escribir ruta') + (Keys.get('filesPath') ? ` (${Keys.label('filesPath')})` : ''), onclick: () => this.editPath(id) }, icon('edit')));
    c.crumbs.replaceChildren(...out);
    c.btnBack.disabled = !c.back.length;
    c.btnFwd.disabled = !c.fwd.length;
    c.btnUp.disabled = c.cwd === '/' || c.cwd === c.rootDir;
    const marked = this.bookmarks(id).includes(c.cwd);
    c.btnStar.classList.toggle('on', marked);
    c.btnStar.title = marked ? _t('Quitar de favoritos') : _t('Añadir a favoritos');
  },

  bookmarks(id) { return lsGet(`files.bookmarks.${id}`, []); },

  toggleBookmark(id) {
    const c = this.ctx(id);
    this.setBookmark(id, c.cwd, !this.bookmarks(id).includes(c.cwd));
  },

  // ---------- Panel lateral ----------

  // Hijos para el árbol: carpetas primero; los archivos solo se muestran dentro de la carpeta raíz.
  childItems(entries) {
    const isDir = (e) => e.type === 'dir' || e.target === 'dir';
    return entries.map((e) => ({ name: e.name, dir: isDir(e), link: e.type === 'link' }))
      .sort((a, b) => (a.dir !== b.dir ? (a.dir ? -1 : 1) : a.name.localeCompare(b.name, 'es', { numeric: true, sensitivity: 'base' })));
  },

  // Ruta real de los accesos con ~ (para resaltar y para el árbol).
  realPath(c, p) {
    return p === '~' && c.homeDir ? c.homeDir : p;
  },

  async loadTree(id, p) {
    const c = this.ctx(id);
    const t = (c.tree[p] = c.tree[p] || { open: false, items: null });
    if (t.loading) return t.loading;
    t.loading = (async () => {
      try {
        const r = await api.files.list(id, p, c.sudo);
        t.items = this.childItems(r.entries);
        t.error = null;
      } catch (err) {
        t.error = err.code === 'EACCES' ? _t('Sin permiso') : err.message;
      } finally {
        t.loading = null;
      }
    })();
    this.renderSide(id);
    await t.loading;
    this.renderSide(id);
  },

  async toggleTree(id, p, force) {
    const c = this.ctx(id);
    const t = (c.tree[p] = c.tree[p] || { open: false, items: null });
    t.open = force ?? !t.open;
    if (t.open && !t.items) await this.loadTree(id, p);
    else this.renderSide(id);
  },

  // Despliega en el árbol las carpetas entre la raíz y `p`.
  reveal(id, p) {
    const c = this.ctx(id);
    if (!c.rootDir || !within(p, c.rootDir)) return;
    let cur = p;
    const chain = [];
    while (cur !== c.rootDir && cur !== '/') { chain.unshift(cur); cur = parentPath(cur); }
    chain.unshift(c.rootDir);
    for (const d of chain) {
      const t = (c.tree[d] = c.tree[d] || { open: false, items: null });
      t.open = true;
      if (!t.items && !t.loading) this.loadTree(id, d);
    }
  },

  collapseAll(id) {
    const c = this.ctx(id);
    for (const [p, t] of Object.entries(c.tree)) if (p !== c.rootDir) t.open = false;
    this.renderSide(id);
  },

  async checkAccess(id) {
    const c = this.ctx(id);
    if (c.existing || c.checkingAccess) return;
    c.checkingAccess = true;
    try {
      c.existing = new Set(await api.files.exists(id, favsFor(id).map(([p]) => p).filter((p) => p !== '~')));
      this.renderSide(id);
    } catch { /* se muestran todos */ } finally {
      c.checkingAccess = false;
    }
  },

  recents(id) { return lsGet(`files.recent.${id}`, []); },

  pushRecent(id, full) {
    lsSet(`files.recent.${id}`, [full, ...this.recents(id).filter((x) => x !== full)].slice(0, 8));
  },

  // ---------- Carpeta raíz ----------

  async setRoot(id, p) {
    const c = this.ctx(id);
    c.rootDir = p;
    lsSet(`files.root.${id}`, p);
    c.searchIn.value = '';
    c.results = null;
    if (p) {
      c.tree[p] = { ...(c.tree[p] || {}), open: true };
      if (!within(c.cwd, p)) await this.go(id, p);
      this.reveal(id, c.cwd);
      if (!c.tree[p].items) this.loadTree(id, p);
      toast(_t('Carpeta raíz: {0}', p.split('/').pop() || '/'));
    }
    this.renderSideTop(id);
    this.render(id);
    this.renderSide(id);
    this.renderCrumbs(id);
  },

  renderSideTop(id) {
    const c = this.ctx(id);
    const base = c.rootDir;
    c.searchIn.placeholder = base ? _t('Buscar en {0}…', base.split('/').pop() || '/') : _t('Buscar en esta carpeta…');
    c.sideTop.replaceChildren(...[
      base ? h('div', { class: 'root-head', title: base },
        icon('folderOpen'),
        h('div', { class: 'root-name' }, h('b', { class: 'ellipsis' }, base.split('/').pop() || '/'), h('span', { class: 'ellipsis faint' }, shortDir(base, c.homeDir))),
        h('button', { class: 'icon-btn', title: _t('Plegar todo'), onclick: () => this.collapseAll(id) }, icon('collapse')),
        h('button', { class: 'icon-btn', title: _t('Actualizar árbol'), onclick: () => {
          for (const t of Object.values(c.tree)) t.items = null;
          this.reveal(id, c.cwd); this.loadTree(id, base);
        } }, icon('refresh')),
        h('button', { class: 'icon-btn', title: _t('Cerrar carpeta raíz'), onclick: () => this.setRoot(id, null) }, icon('x'))) : null,
      h('div', { class: 'fside-search' + (c.searchContent ? ' content' : '') },
        icon('search'), c.searchIn, c.searchModeBtn),
    ].filter(Boolean));
  },

  // ---------- Búsqueda ----------

  onSearchInput(id) {
    const c = this.ctx(id);
    clearTimeout(c.searchTimer);
    const q = c.searchIn.value.trim();
    if (q.length < 2) {
      c.results = null;
      c.searchSeq = (c.searchSeq || 0) + 1;
      this.renderSide(id);
      return;
    }
    c.searchTimer = setTimeout(() => this.search(id), 350);
  },

  async search(id) {
    const c = this.ctx(id);
    const q = c.searchIn.value.trim();
    if (q.length < 2) return;
    const base = c.rootDir || c.cwd;
    const seq = (c.searchSeq = (c.searchSeq || 0) + 1);
    c.results = { q, base, loading: true, items: c.results?.items || [] };
    this.renderSide(id);
    try {
      const r = await api.files.search(id, base, q, { content: !!c.searchContent, sudo: c.sudo });
      if (seq !== c.searchSeq) return;
      c.results = { q, base, items: r.items, truncated: r.truncated, content: !!c.searchContent };
    } catch (err) {
      if (seq !== c.searchSeq) return;
      c.results = { q, base, items: [], error: err.message };
    }
    this.renderSide(id);
  },

  renderResults(id) {
    const c = this.ctx(id);
    const R = c.results;
    const mark = (text) => {
      const i = text.toLowerCase().indexOf(R.q.toLowerCase());
      return i < 0 ? [text] : [text.slice(0, i), h('mark', {}, text.slice(i, i + R.q.length)), text.slice(i + R.q.length)];
    };
    const out = [h('div', { class: 'res-head' },
      R.loading ? h('span', { class: 'spin' }, icon('refresh')) : null,
      R.loading ? _t('Buscando…') : R.error ? h('span', { class: 'err' }, R.error)
        : (R.content ? tn(R.items.length, _t('{0}{1} resultado en el contenido'), _t('{0}{1} resultados en el contenido'), R.truncated ? '+' : '') : tn(R.items.length, '{0}{1} resultado', '{0}{1} resultados', R.truncated ? '+' : '')),
      h('span', { class: 'spacer' }),
      h('button', { class: 'icon-btn', title: _t('Limpiar búsqueda'), onclick: () => { c.searchIn.value = ''; this.onSearchInput(id); c.searchIn.focus(); } }, icon('x')))];
    if (!R.loading && !R.error && !R.items.length) out.push(h('div', { class: 'side-hint' }, _t('Sin coincidencias. Prueba con el contenido (botón Aa) o con otra palabra.')));
    if (R.content) {
      // Agrupar por archivo
      const groups = new Map();
      for (const it of R.items) {
        if (!groups.has(it.path)) groups.set(it.path, []);
        groups.get(it.path).push(it);
      }
      for (const [rel, hits] of groups) {
        const full = joinPath(R.base, rel);
        out.push(h('div', { class: 'tree-row res-file', title: full, onclick: () => this.openPath(id, full, { line: hits[0].line }) },
          icon('file'), h('span', { class: 'ellipsis' }, rel.split('/').pop()),
          h('span', { class: 'faint tree-dir ellipsis' }, parentPath('/' + rel).slice(1))));
        for (const hit of hits) {
          out.push(h('div', { class: 'res-line', title: _t('Línea {0}', hit.line), onclick: () => this.openPath(id, full, { line: hit.line }) },
            h('span', { class: 'ln' }, hit.line), h('span', { class: 'ellipsis mono' }, ...mark(hit.text.trim()))));
        }
      }
    } else {
      for (const it of R.items) {
        const full = joinPath(R.base, it.path);
        const name = it.path.split('/').pop();
        out.push(h('div', {
          class: 'tree-row res-file' + (c.editor?.path === full || c.cwd === full ? ' on' : ''), title: full,
          onclick: () => (it.dir ? this.go(id, full).then(() => this.reveal(id, full)) : this.openPath(id, full)),
          oncontextmenu: (ev) => { if (it.dir) { ev.preventDefault(); this.openMenu(this.folderItems(id, full), ev.clientX, ev.clientY); } },
        }, icon(it.dir ? 'folder' : 'file'), h('span', { class: 'ellipsis' }, ...mark(name)),
        h('span', { class: 'faint tree-dir ellipsis' }, parentPath('/' + it.path).slice(1))));
      }
    }
    if (R.truncated) out.push(h('div', { class: 'side-hint' }, _t('Hay más resultados: afina la búsqueda.')));
    return out;
  },

  // ---------- Árbol ----------

  renderSide(id) {
    const c = this.ctx(id);
    if (!c.existing) this.checkAccess(id);
    const scroll = c.sideBody.scrollTop;
    c.sideBody.replaceChildren(...(c.results ? this.renderResults(id) : c.rootDir ? this.rootTree(id) : this.sections(id)));
    c.sideBody.scrollTop = scroll;
  },

  treeRow(id, p, label, ic, depth, opts = {}) {
    const c = this.ctx(id);
    const real = this.realPath(c, p);
    const t = c.tree[real];
    const open = t && t.open;
    const on = c.cwd === real && !opts.files;
    const showFiles = !!opts.files;
    const kids = t && t.items ? t.items.filter((x) => (showFiles || x.dir) && (c.showHidden || !x.name.startsWith('.'))) : null;
    const pad = (d) => ({ paddingLeft: `${4 + d * 14}px` });
    const msg = (text) => h('div', { class: 'tree-msg', style: { paddingLeft: `${36 + depth * 14}px` } }, text);
    const row = h('div', {
      class: 'tree-row' + (on || (opts.files && c.cwd === real) ? ' on' : '') + (opts.cls ? ' ' + opts.cls : ''), title: real,
      style: pad(depth),
      onclick: () => { this.go(id, real); if (opts.files && !open) this.toggleTree(id, real, true); },
      oncontextmenu: (ev) => { ev.preventDefault(); ev.stopPropagation(); this.openMenu(this.folderItems(id, real), ev.clientX, ev.clientY); },
    },
    h('button', { class: 'twisty' + (open ? ' open' : '') + (kids && !kids.length ? ' none' : ''), tabindex: -1,
      onclick: (ev) => { ev.stopPropagation(); this.toggleTree(id, real); } }, icon('chevRight')),
    icon(open && ic === 'folder' ? 'folderOpen' : ic),
    h('span', { class: 'ellipsis' }, label),
    opts.onRemove ? h('button', { class: 'rm', title: _t('Quitar'), tabindex: -1, onclick: (ev) => { ev.stopPropagation(); opts.onRemove(); } }, icon('x')) : null);
    const out = [row];
    if (!open) return out;
    if (!t.items && t.loading) out.push(msg(_t('Cargando…')));
    else if (t.error) out.push(msg(t.error));
    else if (kids) {
      if (!kids.length) out.push(msg(showFiles ? _t('Vacía') : _t('Sin subcarpetas')));
      for (const k of kids.slice(0, 500)) {
        const full = joinPath(real, k.name);
        if (k.dir) out.push(...this.treeRow(id, full, k.name, 'folder', depth + 1, { files: showFiles }));
        else {
          out.push(h('div', {
            class: 'tree-row file' + (c.editor?.path === full ? ' on' : '') + (k.name.startsWith('.') ? ' dim' : ''), title: full,
            style: { paddingLeft: `${4 + (depth + 1) * 14 + 18}px` },
            onclick: () => this.openPath(id, full),
            oncontextmenu: (ev) => {
              ev.preventDefault(); ev.stopPropagation();
              this.openMenu([
                { icon: 'edit', label: _t('Abrir en el editor'), run: () => this.openPath(id, full) },
                { icon: 'download', label: _t('Descargar'), run: () => this.downloadPath(id, full, false, 0) },
                '-',
                { icon: 'copy', label: _t('Copiar ruta'), run: () => this.copy(full) },
                { icon: 'copy', label: _t('Copiar ruta relativa'), run: () => this.copy(full.slice(c.rootDir.length + 1)) },
              ], ev.clientX, ev.clientY);
            },
          }, icon(k.link ? 'link' : 'file'), h('span', { class: 'ellipsis' }, k.name)));
        }
      }
      if (kids.length > 500) out.push(msg(_t('y {0} más…', kids.length - 500)));
    }
    return out;
  },

  rootTree(id) {
    const c = this.ctx(id);
    const t = c.tree[c.rootDir];
    if (!t || (!t.items && !t.loading && !t.error)) this.loadTree(id, c.rootDir);
    if (t) t.open = true;
    // Los hijos de la raíz se muestran directamente (sin repetir la fila de la raíz).
    const rows = this.treeRow(id, c.rootDir, '', 'folder', -1, { files: true });
    return rows.slice(1);
  },

  sections(id) {
    const c = this.ctx(id);
    const state = lsGet('files.sections', { acc: true, fav: true, rec: true });
    const toggleSec = (k) => { state[k] = !state[k]; lsSet('files.sections', state); this.renderSide(id); };
    const section = (k, title, body, extra = null) => [
      h('div', { class: 'sec-head' },
        h('button', { class: 'sec-toggle' + (state[k] ? ' open' : ''), onclick: () => toggleSec(k) }, icon('chevRight'), title),
        extra),
      state[k] ? h('div', { class: 'sec-body' }, ...body) : null,
    ];
    const favs = favsFor(id).filter(([p]) => p === '~' || !c.existing || c.existing.has(p));
    const marks = this.bookmarks(id);
    const recents = this.recents(id);
    const inMarks = marks.includes(c.cwd);
    return [
      ...section('acc', _t('Accesos'), favs.flatMap(([p, l, ic]) => this.treeRow(id, p, l, ic, 0))),
      ...section('fav', _t('Favoritos'),
        marks.length
          ? marks.flatMap((p) => this.treeRow(id, p, p.split('/').pop() || '/', 'star', 0, {
            cls: 'mark',
            onRemove: () => { lsSet(`files.bookmarks.${id}`, this.bookmarks(id).filter((x) => x !== p)); this.renderSide(id); this.renderCrumbs(id); },
          }))
          : [h('div', { class: 'side-hint' }, _t('Guarda aquí las carpetas que más usas con ☆ o con clic derecho → Añadir a favoritos.'))],
        h('button', { class: 'sec-add' + (inMarks ? ' on' : ''), title: inMarks ? _t('Esta carpeta ya está en favoritos') : _t('Añadir la carpeta actual'), onclick: () => this.toggleBookmark(id) }, icon(inMarks ? 'star' : 'plus'))),
      ...(recents.length ? section('rec', _t('Recientes'), recents.map((f) =>
        h('div', { class: 'tree-row file' + (c.editor?.path === f ? ' on' : ''), title: f, style: { paddingLeft: '22px' }, onclick: () => this.openPath(id, f) },
          icon('file'), h('span', { class: 'ellipsis' }, f.split('/').pop()),
          h('span', { class: 'faint tree-dir ellipsis' }, shortDir(parentPath(f), c.homeDir)),
          h('button', { class: 'rm', title: _t('Quitar de recientes'), tabindex: -1, onclick: (ev) => {
            ev.stopPropagation(); lsSet(`files.recent.${id}`, this.recents(id).filter((x) => x !== f)); this.renderSide(id);
          } }, icon('x')))),
      h('button', { class: 'sec-add', title: _t('Vaciar recientes'), onclick: () => { lsSet(`files.recent.${id}`, []); this.renderSide(id); } }, icon('trash'))) : []),
      h('div', { class: 'side-tip' }, icon('folderOpen'), h('span', {}, _t('Clic derecho en una carpeta → '), h('b', {}, _t('Usar como carpeta raíz')), _t(' para trabajar solo dentro de ella.'))),
    ];
  },

  // Abre un archivo cualquiera: navega a su carpeta y lo abre en el editor (opcionalmente en una línea).
  async openPath(id, full, { line = null } = {}) {
    const c = this.ctx(id);
    const dir = parentPath(full);
    if (c.cwd !== dir && !(await this.load(id, { path: dir }))) return;
    const name = full.split('/').pop();
    this.select(id, name);
    this.reveal(id, dir);
    await this.openFile(id, full, name);
    if (line && c.editor?.ed) c.editor.ed.gotoLine(line);
  },

  toggleSide(id) {
    const c = this.ctx(id);
    c.sideHidden = !c.sideHidden;
    lsSet('files.sideHidden', c.sideHidden);
    c.main.classList.toggle('no-side', c.sideHidden);
  },

  bindResizer(c) {
    c.resizer.addEventListener('mousedown', (e) => {
      e.preventDefault();
      const x0 = e.clientX;
      const w0 = c.sideWrap.offsetWidth;
      document.body.classList.add('resizing');
      const move = (ev) => {
        c.sideWidth = Math.max(150, Math.min(420, w0 + ev.clientX - x0));
        c.sideWrap.style.width = c.sideWidth + 'px';
      };
      const up = () => {
        document.removeEventListener('mousemove', move);
        document.removeEventListener('mouseup', up);
        document.body.classList.remove('resizing');
        lsSet('files.sideWidth', c.sideWidth);
      };
      document.addEventListener('mousemove', move);
      document.addEventListener('mouseup', up);
    });
  },

  // ---------- Listado ----------

  visible(c) {
    const f = c.filter.value.trim().toLowerCase();
    const isDir = (e) => e.type === 'dir' || e.target === 'dir';
    const { key, dir } = c.sort;
    return c.entries
      .filter((e) => (c.showHidden || !e.name.startsWith('.') || f.startsWith('.')) && (!f || e.name.toLowerCase().includes(f)))
      .sort((a, b) => {
        if (isDir(a) !== isDir(b)) return isDir(a) ? -1 : 1;
        let r = 0;
        if (key === 'size') r = a.size - b.size;
        else if (key === 'mtime') r = a.mtime - b.mtime;
        if (!r) r = a.name.localeCompare(b.name, 'es', { numeric: true, sensitivity: 'base' });
        return r * dir;
      });
  },

  render(id) {
    const c = this.ctx(id);
    c.main.classList.toggle('editing', !!c.editor);
    c.main.classList.toggle('has-root', !!c.rootDir);
    const rows = this.visible(c);
    c.rows = rows;
    const hiddenCount = c.entries.filter((e) => e.name.startsWith('.')).length;
    c.note.replaceChildren(...[
      c.partial ? h('span', { class: 'warn-text' }, icon('alert'), _t('Algunos elementos no se pudieron leer por permisos.')) : null,
      rows.length > MAX_ROWS_FILES ? h('span', {}, _t('Mostrando {0} de {1}. Usa el filtro.', MAX_ROWS_FILES, rows.length)) : null,
    ].filter(Boolean));
    if (!rows.length) {
      c.list.replaceChildren(this.dropHint(), h('div', { class: 'empty' },
        c.filter.value ? _t('Sin resultados') : hiddenCount && !c.showHidden ? _t('Carpeta vacía ({0} ocultos)', hiddenCount) : _t('Carpeta vacía')));
      return;
    }
    const th = (key, label, cls = '') => h('th', {
      class: cls + ' sortable' + (c.sort.key === key ? ' on' : ''),
      onclick: () => { c.sort = { key, dir: c.sort.key === key ? -c.sort.dir : key === 'name' ? 1 : -1 }; this.render(id); },
    }, label, c.sort.key === key ? (c.sort.dir > 0 ? ' ↑' : ' ↓') : '');
    c.list.replaceChildren(this.dropHint(), h('table', { class: 'data ops-table files-table' },
      h('thead', {}, h('tr', {}, th('name', _t('Nombre')), th('size', _t('Tamaño'), 'num'), th('mtime', _t('Modificado'), 'c-mtime'),
        h('th', { class: 'c-perm' }, _t('Permisos')), h('th', { class: 'c-owner' }, _t('Dueño')), h('th', { class: 'c-act' }))),
      h('tbody', {}, rows.slice(0, MAX_ROWS_FILES).map((e) => this.row(id, e)))));
  },

  dropHint() {
    return h('div', { class: 'drop-hint' }, icon('upload'), _t('Suelta para subir a esta carpeta'));
  },

  entryIcon(e) {
    if (e.type === 'dir' || e.target === 'dir') return h('span', { class: 'f-ic dir' }, icon('folder'));
    if (e.type === 'link') return h('span', { class: 'f-ic link' }, icon(e.target === 'broken' ? 'alert' : 'file'));
    return h('span', { class: 'f-ic' }, icon('file'));
  },

  row(id, e) {
    const c = this.ctx(id);
    const isDir = e.type === 'dir' || e.target === 'dir';
    const full = joinPath(c.cwd, e.name);
    const open = c.editor && c.editor.path === full;
    const tr = h('tr', {
      class: (c.sel === e.name ? 'sel' : '') + (open ? ' open' : '') + (e.name.startsWith('.') ? ' hidden-f' : ''),
      ondblclick: () => this.open(id, e),
      onclick: (ev) => { if (!ev.target.closest('.btn')) this.select(id, e.name); },
      oncontextmenu: (ev) => { ev.preventDefault(); ev.stopPropagation(); this.select(id, e.name); this.openMenu(this.entryItems(id, e), ev.clientX, ev.clientY); },
    },
    h('td', {}, h('div', { class: 'f-name' }, this.entryIcon(e), h('span', { class: 'n' }, e.name),
      e.link ? h('span', { class: 'faint f-link', title: e.link }, '→ ' + e.link) : null)),
    h('td', { class: 'num faint' }, isDir ? '—' : fmtBytes(e.size)),
    h('td', { class: 'faint nowrap c-mtime', title: new Date(e.mtime).toLocaleString(locale()) }, fmtWhen(e.mtime)),
    h('td', { class: 'mono faint c-perm', title: e.mode }, permString(e.type, e.mode)),
    h('td', { class: 'faint c-owner' }, e.user === e.group ? e.user : `${e.user}:${e.group}`),
    h('td', { class: 'actions c-act' },
      h('button', { class: 'btn ghost small icon', title: _t('Descargar'), onclick: () => this.download(id, e) }, icon('download')),
      this.dropdown(h('button', { class: 'btn ghost small icon', title: _t('Más…') }, icon('more')), () => { this.select(id, e.name); return this.entryItems(id, e); })));
    e._tr = tr;
    return tr;
  },

  select(id, name) {
    const c = this.ctx(id);
    c.sel = name;
    for (const e of c.rows || []) e._tr?.classList.toggle('sel', e.name === name);
  },

  bindList(c) {
    const id = c.id;
    c.list.addEventListener('keydown', (e) => {
      if (e.target.tagName === 'INPUT') return;
      const rows = (c.rows || []).slice(0, MAX_ROWS_FILES);
      const i = rows.findIndex((x) => x.name === c.sel);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if ((IS_MAC ? e.metaKey : e.altKey) && e.key === 'ArrowUp') return this.goUp(id);
        const n = rows[Math.max(0, Math.min(rows.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
        if (n) { this.select(id, n.name); n._tr?.scrollIntoView({ block: 'nearest' }); }
      } else if (e.key === 'Enter' && i >= 0) {
        e.preventDefault();
        this.open(id, rows[i]);
      } else if (Keys.is(e, 'filesDelete')) {
        e.preventDefault();
        if (i >= 0) this.remove(id, rows[i]);
      } else if (e.key === 'Backspace' && !e.metaKey && !e.altKey && !e.ctrlKey) {
        e.preventDefault();
        this.goUp(id);
      }
    });
    c.root.addEventListener('keydown', (e) => {
      if (Keys.is(e, 'filesPath')) { e.preventDefault(); this.editPath(id); }
      if (Keys.is(e, 'filesSearch')) { e.preventDefault(); if (c.sideHidden) this.toggleSide(id); c.searchIn.focus(); c.searchIn.select(); }
      if (Keys.is(e, 'filesHidden')) { e.preventDefault(); this.toggleHidden(id); }
    });
    // Clic derecho en el espacio libre: acciones de la carpeta actual
    c.listWrap.addEventListener('contextmenu', (e) => {
      if (e.target.closest('tbody tr')) return;
      e.preventDefault();
      this.openMenu([...this.newItems(id), '-', ...this.folderItems(id, c.cwd, { here: true })], e.clientX, e.clientY);
    });
    // Arrastrar desde Finder para subir
    let depth = 0;
    const isFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
    c.listWrap.addEventListener('dragenter', (e) => { if (isFiles(e)) { depth++; c.listWrap.classList.add('drop'); } });
    c.listWrap.addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; c.listWrap.classList.remove('drop'); } });
    c.listWrap.addEventListener('dragover', (e) => { if (isFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
    c.listWrap.addEventListener('drop', (e) => {
      e.preventDefault();
      depth = 0;
      c.listWrap.classList.remove('drop');
      const paths = [...e.dataTransfer.files].map((f) => api.files.localPath(f)).filter(Boolean);
      if (paths.length) this.upload(id, paths);
    });
  },

  // ---------- Menús ----------
  // items: [{ icon, label, run, hint, danger, disabled, check }] | '-' | { header }

  openMenu(items, x, y, { alignRight = false, anchor = null } = {}) {
    this.closeMenu();
    const btns = [];
    const m = h('div', { class: 'ctx-menu', role: 'menu', tabindex: -1, onclick: (ev) => ev.stopPropagation() });
    let lastSep = true;
    for (const it of items) {
      if (!it) continue;
      if (it === '-') { if (!lastSep) m.append(h('div', { class: 'menu-sep' })); lastSep = true; continue; }
      lastSep = false;
      if (it.header) { m.append(h('div', { class: 'menu-header' }, it.header)); continue; }
      const b = h('button', {
        class: 'menu-item' + (it.danger ? ' danger' : ''), role: 'menuitem', disabled: !!it.disabled,
        onclick: (ev) => { ev.stopPropagation(); this.closeMenu(); it.run(); },
      },
      it.check !== undefined ? h('span', { class: 'menu-check' }, it.check ? icon('check') : null) : icon(it.icon || 'blank'),
      h('span', { class: 'menu-label' }, it.label),
      it.hint ? h('span', { class: 'menu-hint' }, it.hint) : null);
      b.addEventListener('mouseenter', () => b.focus({ preventScroll: true }));
      btns.push(b);
      m.append(b);
    }
    if (m.lastChild?.classList.contains('menu-sep')) m.lastChild.remove();
    m.addEventListener('keydown', (ev) => {
      const live = btns.filter((b) => !b.disabled);
      const i = live.indexOf(document.activeElement);
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
        ev.preventDefault();
        const n = live.length;
        live[(i + (ev.key === 'ArrowDown' ? 1 : n - 1) + (i < 0 && ev.key === 'ArrowUp' ? 1 : 0)) % n]?.focus();
      } else if (ev.key === 'Escape') {
        ev.preventDefault(); ev.stopPropagation();
        this.closeMenu();
        anchor?.focus();
      } else if (ev.key === 'Tab') ev.preventDefault();
    });
    document.body.append(m);
    const r = m.getBoundingClientRect();
    const left = alignRight ? x - r.width : x;
    m.style.left = `${Math.max(8, Math.min(left, innerWidth - r.width - 8))}px`;
    m.style.top = `${Math.max(8, y + r.height > innerHeight - 8 && anchor ? y - r.height - anchor.offsetHeight - 8 : Math.min(y, innerHeight - r.height - 8))}px`;
    this.menuEl = m;
    this.menuAnchor = anchor;
    anchor?.classList.add('open');
    m.focus({ preventScroll: true });
  },

  closeMenu() {
    this.menuEl?.remove();
    this.menuAnchor?.classList.remove('open');
    this.menuEl = null;
    this.menuAnchor = null;
  },

  // Convierte un botón en desplegable: clic abre/cierra el menú debajo.
  dropdown(btn, itemsFn) {
    btn.setAttribute('aria-haspopup', 'menu');
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (this.menuAnchor === btn) return this.closeMenu();
      const r = btn.getBoundingClientRect();
      const right = r.left > innerWidth / 2;
      this.openMenu(itemsFn(), right ? r.right : r.left, r.bottom + 6, { alignRight: right, anchor: btn });
    });
    btn.addEventListener('keydown', (ev) => {
      if (ev.key === 'ArrowDown') { ev.preventDefault(); btn.click(); this.menuEl?.querySelector('.menu-item:not([disabled])')?.focus(); }
    });
    return btn;
  },

  copy(text, what = _t('Ruta copiada')) {
    navigator.clipboard.writeText(text);
    toast(what);
  },

  toggleHidden(id) {
    const c = this.ctx(id);
    c.showHidden = !c.showHidden;
    lsSet('files.hidden', c.showHidden);
    for (const x of Object.values(this.ctxs)) x.showHidden = c.showHidden;
    this.render(id);
    this.renderSide(id);
    toast(c.showHidden ? _t('Mostrando archivos ocultos') : _t('Archivos ocultos escondidos'));
  },

  newItems(id) {
    return [
      { icon: 'filePlus', label: _t('Nuevo archivo…'), run: () => this.newItem(id, false) },
      { icon: 'folderPlus', label: _t('Nueva carpeta…'), run: () => this.newItem(id, true) },
      '-',
      { icon: 'upload', label: _t('Subir archivos o carpetas…'), hint: _t('o arrástralos'), run: () => this.pickUpload(id) },
    ];
  },

  moreItems(id) {
    const c = this.ctx(id);
    return [
      { header: _t('Vista') },
      { check: c.showHidden, label: _t('Mostrar archivos ocultos'), hint: Keys.label('filesHidden'), run: () => this.toggleHidden(id) },
      { check: !c.sideHidden, label: _t('Panel lateral'), run: () => this.toggleSide(id) },
      isWinServer(id) ? null : { check: c.sudo, label: _t('Modo administrador (sudo)'), run: () => this.setSudo(id, !c.sudo) },
      '-',
      isWinServer(id) ? null : { icon: 'pie', label: _t('Uso del disco de esta carpeta…'), run: () => DiskUsage.open(id, c.cwd) },
      isWinServer(id) ? null : { icon: 'pie', label: _t('Uso del disco de todo el servidor…'), run: () => DiskUsage.open(id, '/') },
      { icon: 'search', label: _t('Buscar archivos…'), hint: Keys.label('filesSearch'), run: () => { if (c.sideHidden) this.toggleSide(id); c.searchIn.focus(); } },
      '-',
      { header: _t('Esta carpeta') },
      ...this.folderItems(id, c.cwd, { here: true }),
    ];
  },

  // Acciones sobre una carpeta (actual, del árbol o de favoritos).
  folderItems(id, p, { here = false } = {}) {
    const c = this.ctx(id);
    const marked = this.bookmarks(id).includes(p);
    return [
      here ? null : { icon: 'folderOpen', label: _t('Abrir'), run: () => this.go(id, p) },
      here ? { icon: 'refresh', label: _t('Actualizar'), run: () => this.load(id) } : null,
      { icon: 'terminal', label: _t('Abrir terminal aquí'), hint: 'abajo', run: () => this.toggleDock(id, true, p) },
      { icon: 'terminal', label: _t('Abrir en la pestaña Terminal'), run: () => Terms.openAt(id, p) },
      { icon: 'star', label: marked ? _t('Quitar de favoritos') : _t('Añadir a favoritos'), run: () => this.setBookmark(id, p, !marked) },
      c.rootDir === p
        ? { icon: 'x', label: _t('Cerrar carpeta raíz'), run: () => this.setRoot(id, null) }
        : { icon: 'folderOpen', label: _t('Usar como carpeta raíz'), run: () => this.setRoot(id, p) },
      '-',
      { icon: 'copy', label: _t('Copiar ruta'), run: () => this.copy(p) },
      { icon: 'download', label: here ? _t('Descargar esta carpeta') : _t('Descargar'), run: () => this.downloadPath(id, p, true, 0) },
      !here && c.tree[p]?.open ? { icon: 'chevRight', label: _t('Plegar'), run: () => this.toggleTree(id, p, false) } : null,
      !here && !c.tree[p]?.open ? { icon: 'chevDown', label: _t('Desplegar'), run: () => this.toggleTree(id, p, true) } : null,
    ];
  },

  entryItems(id, e) {
    const c = this.ctx(id);
    const isDir = e.type === 'dir' || e.target === 'dir';
    const full = joinPath(c.cwd, e.name);
    const marked = this.bookmarks(id).includes(full);
    return [
      isDir
        ? { icon: 'folderOpen', label: _t('Abrir'), hint: '↵', run: () => this.open(id, e) }
        : { icon: 'edit', label: _t('Abrir en el editor'), hint: '↵', run: () => this.open(id, e), disabled: e.target === 'broken' },
      isDir ? { icon: 'terminal', label: _t('Abrir terminal aquí'), hint: 'abajo', run: () => this.toggleDock(id, true, full) } : null,
      isDir ? { icon: 'star', label: marked ? _t('Quitar de favoritos') : _t('Añadir a favoritos'), run: () => this.setBookmark(id, full, !marked) } : null,
      isDir ? { icon: 'folderOpen', label: _t('Usar como carpeta raíz'), run: () => this.setRoot(id, full) } : null,
      { icon: 'download', label: _t('Descargar'), run: () => this.download(id, e) },
      '-',
      { icon: 'edit', label: _t('Renombrar…'), run: () => this.rename(id, e) },
      isWinServer(id) ? null : { icon: 'lock', label: _t('Permisos y dueño…'), run: () => this.permissions(id, e) },
      { icon: 'copy', label: _t('Copiar ruta'), run: () => this.copy(full) },
      { icon: 'copy', label: _t('Copiar nombre'), run: () => this.copy(e.name, _t('Nombre copiado')) },
      e.link ? { icon: 'arrowUp', label: _t('Ir al destino del enlace'), run: () => this.goToTarget(id, e) } : null,
      '-',
      { icon: 'trash', label: _t('Borrar…'), hint: Keys.label('filesDelete'), danger: true, run: () => this.remove(id, e) },
    ];
  },

  goToTarget(id, e) {
    const c = this.ctx(id);
    const target = e.link.startsWith('/') ? e.link : joinPath(c.cwd, e.link);
    if (e.target === 'dir') return this.go(id, target);
    const dir = parentPath(target);
    this.go(id, dir).then(() => this.select(id, target.split('/').pop()));
  },

  setBookmark(id, p, on) {
    const b = this.bookmarks(id).filter((x) => x !== p);
    if (on) b.push(p);
    lsSet(`files.bookmarks.${id}`, b);
    toast(on ? _t('Añadido a favoritos') : _t('Quitado de favoritos'));
    this.renderCrumbs(id);
    this.renderSide(id);
  },

  // ---------- Acciones ----------

  open(id, e) {
    const c = this.ctx(id);
    const full = joinPath(c.cwd, e.name);
    if (e.type === 'dir' || e.target === 'dir') return this.go(id, full);
    if (e.target === 'broken') return toast(_t('El enlace apunta a un archivo que no existe'), true);
    return this.openFile(id, full, e.name);
  },

  async newItem(id, isDir) {
    const c = this.ctx(id);
    const name = await askText({ title: isDir ? _t('Nueva carpeta') : _t('Nuevo archivo'), label: _t('En {0}', c.cwd), ok: _t('Crear') });
    if (!name) return;
    if (name.includes('/')) return toast(_t('El nombre no puede contener /'), true);
    const full = joinPath(c.cwd, name);
    try {
      await this.withPerm(id, (sudo) => (isDir ? api.files.mkdir(id, full, sudo) : api.files.touch(id, full, sudo)));
      await this.load(id, { quiet: true });
      this.select(id, name);
      if (!isDir) this.openFile(id, full, name);
    } catch (err) { this.fail(err); }
  },

  async rename(id, e) {
    const c = this.ctx(id);
    const dot = e.name.lastIndexOf('.');
    const name = await askText({ title: _t('Renombrar'), value: e.name, ok: _t('Renombrar'), select: [0, dot > 0 && e.type !== 'dir' ? dot : e.name.length] });
    if (!name || name === e.name) return;
    if (name.includes('/')) return toast(_t('El nombre no puede contener /'), true);
    const from = joinPath(c.cwd, e.name);
    const to = joinPath(c.cwd, name);
    try {
      await this.withPerm(id, (sudo) => api.files.rename(id, from, to, sudo));
      if (c.editor && c.editor.path === from) { c.editor.path = to; c.editor.name = name; this.renderPane(id); }
      await this.load(id, { quiet: true });
      this.select(id, name);
    } catch (err) { this.fail(err); }
  },

  async remove(id, e) {
    const c = this.ctx(id);
    const isDir = e.type === 'dir';
    const full = joinPath(c.cwd, e.name);
    const msg = isDir
      ? _t('¿Borrar la carpeta «{0}» y TODO su contenido en {1}?\n\n{2}\n\nNo se puede deshacer.', e.name, server(id).name, full)
      : _t('¿Borrar «{0}» en {1}?\n\n{2}\n\nNo se puede deshacer.', e.name, server(id).name, full);
    if (!confirm(msg)) return;
    try {
      await this.withPerm(id, (sudo) => api.files.remove(id, full, sudo));
      if (c.editor && (c.editor.path === full || c.editor.path.startsWith(full + '/'))) this.closeEditor(id, true);
      toast(`«${e.name}» borrado`);
      await this.load(id, { quiet: true });
    } catch (err) { this.fail(err); }
  },

  permissions(id, e) {
    const c = this.ctx(id);
    const full = joinPath(c.cwd, e.name);
    const isDir = e.type === 'dir';
    let mode = parseInt(e.mode, 8) & 0o7777;
    const octal = h('input', { type: 'text', class: 'mono', style: { width: '80px' }, maxlength: 4 });
    const boxes = [];
    const grid = h('div', { class: 'perm-grid' }, h('span'), h('b', {}, _t('Leer')), h('b', {}, _t('Escribir')), h('b', {}, _t('Ejecutar')));
    [[_t('Dueño'), 6], [_t('Grupo'), 3], [_t('Otros'), 0]].forEach(([label, shift]) => {
      grid.append(h('span', { class: 'muted' }, label));
      [4, 2, 1].forEach((bit) => {
        const cb = h('input', { type: 'checkbox', onchange: () => {
          mode = cb.checked ? mode | (bit << shift) : mode & ~(bit << shift);
          sync();
        } });
        boxes.push([cb, bit << shift]);
        grid.append(h('label', { class: 'perm-cb' }, cb));
      });
    });
    const sync = (fromInput = false) => {
      for (const [cb, m] of boxes) cb.checked = !!(mode & m);
      if (!fromInput) octal.value = (mode & 0o7777).toString(8).padStart(3, '0');
    };
    octal.addEventListener('input', () => {
      if (/^[0-7]{3,4}$/.test(octal.value)) { mode = parseInt(octal.value, 8); sync(true); }
    });
    sync();
    const owner = h('input', { type: 'text', value: e.user === e.group ? e.user : `${e.user}:${e.group}`, spellcheck: false });
    const rec = h('input', { type: 'checkbox' });
    const dlg = h('dialog', { class: 'small-dialog' });
    const close = () => { dlg.close(); dlg.remove(); };
    const origMode = (parseInt(e.mode, 8) & 0o7777).toString(8).padStart(3, '0');
    const origOwner = owner.value;
    dlg.append(h('form', {
      onsubmit: async (ev) => {
        ev.preventDefault();
        const m = octal.value;
        const o = owner.value.trim();
        try {
          if (m !== origMode || rec.checked) await this.withPerm(id, (sudo) => api.files.chmod(id, full, m, rec.checked, sudo));
          if (o && (o !== origOwner || rec.checked)) await this.withPerm(id, (sudo) => api.files.chown(id, full, o, rec.checked, sudo));
          close();
          toast(_t('Permisos actualizados'));
          this.load(id, { quiet: true });
        } catch (err) { this.fail(err); }
      },
    },
      h('div', { class: 'm-head' }, _t('Permisos · '), h('span', { class: 'mono' }, e.name)),
      h('div', { class: 'm-body' }, grid,
        h('div', { class: 'perm-row' }, h('span', { class: 'muted' }, _t('Octal')), octal),
        h('div', { class: 'perm-row' }, h('span', { class: 'muted' }, _t('Dueño')), owner),
        isDir ? h('label', { class: 'perm-row check' }, rec, _t('Aplicar también a todo el contenido')) : null,
        h('p', { class: 'faint', style: { fontSize: '12px', marginBottom: 0 } }, _t('Cambiar el dueño normalmente necesita sudo.'))),
      h('div', { class: 'm-foot' }, h('span', { class: 'spacer' }),
        h('button', { type: 'button', class: 'btn', onclick: close }, _t('Cancelar')),
        h('button', { type: 'submit', class: 'btn primary' }, _t('Aplicar')))));
    dlg.addEventListener('cancel', (ev) => { ev.preventDefault(); close(); });
    document.body.append(dlg);
    dlg.showModal();
  },

  // ---------- Transferencias ----------

  download(id, e) {
    const c = this.ctx(id);
    return this.downloadPath(id, joinPath(c.cwd, e.name), e.type === 'dir' || e.target === 'dir', e.size);
  },

  async downloadPath(id, full, isDir, size) {
    try {
      await this.withPerm(id, (sudo) => api.files.download(id, full, { isDir, size, sudo }));
    } catch (err) { this.fail(err); }
  },

  async pickUpload(id) {
    const paths = await api.files.pickUpload();
    if (paths.length) this.upload(id, paths);
  },

  async upload(id, paths) {
    const c = this.ctx(id);
    const dest = c.cwd;
    const names = paths.map((p) => p.split('/').pop());
    const clash = names.filter((n) => c.entries.some((e) => e.name === n));
    if (clash.length && !confirm(_t('Ya existe{0} en {1}:\n\n{2}{3}\n\n¿Sobrescribir?', clash.length > 1 ? 'n' : '', dest, clash.slice(0, 8).join('\n'), clash.length > 8 ? '\n…' : ''))) return;
    let ok = 0;
    for (const p of paths) {
      try {
        await this.withPerm(id, (sudo) => api.files.upload(id, p, dest, sudo));
        ok++;
      } catch (err) {
        this.fail(err);
        if (err.code === 'CANCELLED') break;
      }
    }
    if (ok) {
      toast(ok === 1 ? `«${names[0]}» subido` : `${ok} elementos subidos`);
      if (c.cwd === dest) this.load(id, { quiet: true });
    }
  },

  onProgress(xid, d) {
    const x = (this.xfers[xid] = { ...this.xfers[xid], ...d, xid });
    if (d.state !== 'running') {
      clearTimeout(x.timer);
      x.timer = setTimeout(() => { delete this.xfers[xid]; this.renderXfers(d.server); }, d.state === 'done' ? 6000 : 15000);
    }
    this.renderXfers(d.server);
  },

  renderXfers(id) {
    const c = this.ctxs[id];
    if (!c) return;
    const list = Object.values(this.xfers).filter((x) => x.server === id);
    c.xferEl.replaceChildren(...list.map((x) => {
      const pct = x.total ? Math.min(100, (x.done / x.total) * 100) : null;
      const txt = x.state === 'running'
        ? (x.total ? _t('{0} de {1}', fmtBytes(x.done), fmtBytes(x.total)) : fmtBytes(x.done || 0))
        : x.state === 'done' ? _t('Listo') : x.error;
      return h('div', { class: 'xfer ' + x.state },
        h('span', { class: 'xfer-name ellipsis' }, x.label),
        h('div', { class: 'bar' + (x.state === 'error' ? ' bad' : '') }, h('i', { style: { width: `${x.state === 'done' ? 100 : pct ?? 30}%` }, class: pct === null && x.state === 'running' ? 'indet' : '' })),
        h('span', { class: 'xfer-txt faint nowrap' }, txt),
        x.state === 'done' && x.local ? h('button', { class: 'btn ghost small', onclick: () => api.files.reveal(x.local) }, _t('Mostrar en Finder')) : null,
        x.state === 'running'
          ? h('button', { class: 'btn ghost small icon', title: _t('Cancelar'), onclick: () => api.files.cancel(x.xid) }, icon('x'))
          : h('button', { class: 'btn ghost small icon', title: _t('Quitar'), onclick: () => { delete this.xfers[x.xid]; this.renderXfers(id); } }, icon('x')));
    }));
  },

  // ---------- Editor ----------

  async openFile(id, full, name) {
    const c = this.ctx(id);
    if (c.editor && c.editor.path === full) return c.editor.ed?.focus();
    if (!this.confirmDiscard(c)) return;
    c.editor = { path: full, name, loading: true };
    this.render(id);
    this.renderPane(id);
    try {
      const r = await this.withPerm(id, async (sudo) => ({ ...(await api.files.read(id, full, sudo)), sudo }));
      if (!c.editor || c.editor.path !== full) return;
      Object.assign(c.editor, r, { loading: false, orig: r.text, dirty: false });
      this.pushRecent(id, full);
      this.renderSide(id);
    } catch (err) {
      if (!c.editor || c.editor.path !== full) return;
      if (err.code === 'CANCELLED') return this.closeEditor(id, true);
      Object.assign(c.editor, { loading: false, error: err.message });
    }
    this.renderPane(id);
  },

  confirmDiscard(c) {
    return !c.editor || !c.editor.dirty || confirm(_t('«{0}» tiene cambios sin guardar.\n\n¿Descartarlos?', c.editor.name));
  },

  closeEditor(id, force = false) {
    const c = this.ctx(id);
    if (!force && !this.confirmDiscard(c)) return;
    c.editor = null;
    c.pane.replaceChildren();
    this.render(id);
    this.renderSide(id);
    c.list.focus();
  },

  async reloadFile(id) {
    const c = this.ctx(id);
    const e = c.editor;
    if (!e) return;
    if (e.dirty && !confirm(_t('¿Descartar tus cambios y recargar desde el servidor?'))) return;
    e.dirty = false;
    const { path: p, name } = e;
    c.editor = null;
    this.openFile(id, p, name);
  },

  async save(id, force = false) {
    const c = this.ctx(id);
    const e = c.editor;
    if (!e || e.kind !== 'text' || e.saving) return;
    const text = e.ed.getValue();
    e.saving = true;
    this.renderStatus(id);
    try {
      const r = await this.withPerm(id, (sudo) => api.files.write(id, e.path, text, { expectMtime: force ? null : e.mtime, crlf: e.crlf, sudo }));
      e.mtime = r.mtime;
      e.size = r.size;
      e.orig = text;
      e.dirty = e.ed.getValue() !== text;
      toast(`«${e.name}» guardado`);
      this.load(id, { quiet: true });
    } catch (err) {
      if (err.code === 'CHANGED') {
        e.saving = false;
        if (confirm(_t('«{0}» se modificó en el servidor desde que lo abriste.\n\n¿Sobrescribir con tu versión?', e.name))) return this.save(id, true);
      } else this.fail(err);
    } finally {
      e.saving = false;
      this.renderStatus(id);
    }
  },

  renderPane(id) {
    const c = this.ctx(id);
    const e = c.editor;
    if (!e) { c.pane.replaceChildren(); return; }
    e.statusEl = h('div', { class: 'ed-status' });
    e.dirtyEl = h('span', { class: 'dirty-dot', title: _t('Cambios sin guardar') });
    const isText = e.kind === 'text';
    const head = h('div', { class: 'pane-head' },
      h('span', { class: 'f-ic' }, icon('file')),
      h('div', { class: 'pane-title' }, h('span', { class: 'n' }, e.name, e.dirtyEl), h('span', { class: 'faint mono ellipsis', title: e.path }, e.path)),
      e.sudo ? h('span', { class: 'chip warn', title: _t('Abierto como administrador') }, icon('lock'), 'sudo') : null,
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn ghost small icon', title: _t('Recargar del servidor'), onclick: () => this.reloadFile(id) }, icon('refresh')),
      h('button', { class: 'btn ghost small icon', title: _t('Descargar'), onclick: () => this.download(id, { name: e.name, type: 'file', size: e.size }) }, icon('download')),
      isText ? (e.saveBtn = h('button', { class: 'btn primary small', title: Keys.label('save'), onclick: () => this.save(id) }, _t('Guardar'))) : null,
      h('button', { class: 'btn ghost small icon', title: _t('Cerrar'), onclick: () => this.closeEditor(id) }, icon('x')));
    let body;
    if (e.loading) body = h('div', { class: 'empty' }, _t('Abriendo…'));
    else if (e.error) body = h('div', { class: 'empty err' }, e.error);
    else if (e.kind === 'image') body = h('div', { class: 'img-view' }, h('img', { src: e.dataUrl, alt: e.name }));
    else if (e.kind === 'binary' || e.kind === 'large') {
      body = h('div', { class: 'empty' },
        h('h2', {}, e.kind === 'large' ? _t('Archivo demasiado grande para el editor') : _t('Archivo binario')),
        h('p', {}, _t('{0} · descárgalo para abrirlo en tu Mac.', fmtBytes(e.size))),
        h('button', { class: 'btn primary', onclick: () => this.download(id, { name: e.name, type: 'file', size: e.size }) }, icon('download'), _t('Descargar')));
    } else {
      e.ed = createEditor({
        text: e.text, name: e.name,
        onChange: () => {
          const d = e.ed.getValue() !== e.orig;
          if (d !== e.dirty) { e.dirty = d; this.renderStatus(id); }
        },
        onSave: () => this.save(id),
        onCursor: (line, col) => { e.line = line; e.col = col; this.renderStatus(id); },
      });
      body = e.ed.el;
      e.text = null; // el contenido vive en el editor
    }
    c.pane.replaceChildren(head, body, e.statusEl);
    this.renderStatus(id);
    if (e.ed) requestAnimationFrame(() => e.ed.focus());
  },

  renderStatus(id) {
    const c = this.ctx(id);
    const e = c.editor;
    if (!e || !e.statusEl) return;
    e.dirtyEl.style.display = e.dirty ? '' : 'none';
    if (e.saveBtn) { e.saveBtn.disabled = !e.dirty || e.saving; e.saveBtn.textContent = e.saving ? _t('Guardando…') : _t('Guardar'); }
    const bits = [];
    if (e.kind === 'text') bits.push(`Lín ${e.line || 1}, col ${e.col || 1}`, e.crlf ? 'CRLF' : 'LF', 'UTF-8', e.ed?.lang === 'plain' ? _t('Texto') : null);
    if (e.size != null) bits.push(fmtBytes(e.size));
    if (e.mtime) bits.push('modificado ' + fmtWhen(e.mtime * 1000)); // el servidor da segundos
    e.statusEl.textContent = bits.filter(Boolean).join('  ·  ');
  },

  destroy(id) {
    delete this.ctxs[id];
  },
};
