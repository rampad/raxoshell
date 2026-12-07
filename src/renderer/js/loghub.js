/* Hub de logs: varios logs en vivo de cualquier servidor (servicios, contenedores, journal o archivos),
   en paneles o unificados en una sola línea de tiempo. Filtro global, «solo errores» y conjuntos guardados.
   Los logs siguen abiertos aunque cambies de vista. */
const LOG_COLORS = ['#5b8cff', '#3ecf8e', '#f5b942', '#c9a7ff', '#4cc9f0', '#ff8a8f', '#9be7c4', '#ffd27a'];
const LOGHUB_MAX = 5000; // líneas guardadas por log
const LOGHUB_MERGED_MAX = 20000; // líneas en la vista unificada
const LOGHUB_SHOW = 2000; // líneas dibujadas por vista
const LOGHUB_ERR = /\b(error|err|fail(ed|ure)?|fatal|panic|exception|crit(ical)?|emerg|denied|refused|timed? ?out)\b/i;
const LOGHUB_WARN = /\bwarn(ing)?\b/i;
const LOGHUB_TS = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:?\d\d))\s?/;
const LOGHUB_NGINX_TS = /\[(\d\d)\/(\w{3})\/(\d{4}):(\d\d:\d\d:\d\d) ([+-]\d\d)(\d\d)\]/;
const MONTHS = { Jan: '01', Feb: '02', Mar: '03', Apr: '04', May: '05', Jun: '06', Jul: '07', Aug: '08', Sep: '09', Oct: '10', Nov: '11', Dec: '12' };
const LOG_KINDS = [['service', _t('Servicio'), 'services'], ['docker', _t('Contenedor'), 'box'], ['journal', _t('Journal'), 'logs'], ['file', _t('Archivo'), 'file']];
const LOG_FILE_SUGGEST = ['/var/log/syslog', '/var/log/auth.log', '/var/log/nginx/access.log', '/var/log/nginx/error.log',
  '/var/log/apache2/error.log', '/var/log/postgresql/postgresql-16-main.log', '/var/log/redis/redis-server.log', '/var/log/kern.log'];

const LogHub = {
  streams: [],
  merged: [],
  seq: 0,
  inited: false,
  mode: 'panels',
  filter: '',
  errorsOnly: false,
  paused: false,

  init() {
    if (this.inited) return;
    this.inited = true;
    this.mode = lsGet('loghub.mode', 'panels');
    this.filterIn = h('input', { type: 'text', class: 'lh-filter', placeholder: _t('Filtrar todos los logs…') + (Keys.get('find') ? `  (${Keys.label('find')})` : ''), spellcheck: false,
      oninput: () => { this.filter = this.filterIn.value.trim().toLowerCase(); this.renderAll(); },
      onkeydown: (e) => { if (e.key === 'Escape') { this.filterIn.value = ''; this.filter = ''; this.renderAll(); } } });
    this.errBtn = h('button', { class: 'btn small', title: _t('Mostrar solo líneas con error, fail, fatal, panic…'), onclick: () => {
      this.errorsOnly = !this.errorsOnly;
      this.errBtn.classList.toggle('on', this.errorsOnly);
      this.renderAll();
    } }, icon('alert'), _t('Solo errores'));
    this.pauseBtn = h('button', { class: 'btn small', onclick: () => this.setPaused(!this.paused) }, icon('pause'), _t('Pausar'));
    this.modeSeg = h('div', { class: 'seg' });
    const addBtn = h('button', { class: 'btn small primary', onclick: () => this.addDialog() }, icon('plus'), _t('Añadir log'));
    const setsBtn = h('button', { class: 'btn small dd', title: _t('Conjuntos de logs guardados') }, icon('star'), _t('Conjuntos'), icon('chevDown'));
    FilesView.dropdown(setsBtn, () => this.setItems());
    this.bar = h('div', { class: 'lh-bar' }, addBtn, setsBtn, this.modeSeg, this.filterIn, this.errBtn,
      h('span', { class: 'spacer' }), this.pauseBtn,
      h('button', { class: 'btn small icon', title: _t('Limpiar todas las líneas'), onclick: () => this.clear() }, icon('eraser')));
    this.grid = h('div', { class: 'lh-grid' });
    this.mergedOut = h('div', { class: 'lh-out lh-merged selectable' });
    this.legend = h('div', { class: 'lh-legend' });
    this.mergedWrap = h('div', { class: 'lh-mergedwrap' }, this.legend, this.mergedOut);
    this.body = h('div', { class: 'lh-body' });
    this.root = h('div', { class: 'lh-root' }, this.bar, this.body);
    window.addEventListener('keydown', (e) => {
      if (App.current !== this) return;
      if (Keys.is(e, 'find')) { e.preventDefault(); this.filterIn.focus(); this.filterIn.select(); }
    });
  },

  mount(view) {
    this.init();
    this.sub = h('div', { class: 'sub' });
    view.append(
      h('div', { class: 'header' }, h('div', {}, h('h1', {}, 'Logs'), this.sub)),
      h('div', { class: 'tab-body', style: { overflow: 'hidden' } }, this.root));
    this.renderLayout();
  },

  unmount() { FilesView.closeMenu(); },
  update() {},

  // ---------- Logs ----------

  async add(list) {
    const fresh = [];
    for (const it of list) {
      if (this.streams.some((s) => s.serverId === it.serverId && s.kind === it.kind && s.target === it.target)) continue;
      if (!server(it.serverId)) continue;
      const used = new Set(this.streams.map((s) => s.color));
      const s = {
        key: ++this.seq, serverId: it.serverId, kind: it.kind, target: it.target || null,
        title: it.title || this.titleFor(it.kind, it.target),
        color: LOG_COLORS.find((c) => !used.has(c)) || LOG_COLORS[this.seq % LOG_COLORS.length],
        lines: [], partial: '', lastT: 0, pending: [], status: 'connecting', logId: null, limited: false,
      };
      this.streams.push(s);
      fresh.push(s);
    }
    if (!fresh.length) return;
    this.renderLayout();
    // en serie: si hace falta sudo, se pide la contraseña una sola vez
    for (const s of fresh) await this.start(s);
  },

  titleFor(kind, target) {
    if (kind === 'journal') return 'journal';
    if (kind === 'service') return target.replace(/\.service$/, '');
    if (kind === 'file') return target.split('/').pop();
    return target;
  },

  async start(s, { limited = false } = {}) {
    s.status = 'connecting';
    s.error = null;
    this.renderHead(s);
    const opts = { precise: true, lines: 200, limited };
    try {
      let r;
      try {
        r = await Sudo.run(s.serverId, () => api.logs.start(s.serverId, s.kind, s.target, opts));
      } catch (err) {
        // sin contraseña: el journal se abre igualmente, limitado a los mensajes del usuario
        if (err.code !== 'CANCELLED' || limited || (s.kind !== 'service' && s.kind !== 'journal')) throw err;
        r = await api.logs.start(s.serverId, s.kind, s.target, { ...opts, limited: true });
      }
      if (s.closed) { api.logs.stop(r.logId); return; }
      s.logId = r.logId;
      s.limited = r.limited;
      s.status = 'live';
      LogBus.handlers[s.logId] = { data: (d) => this.onData(s, d), end: () => this.onEnd(s) };
    } catch (err) {
      s.status = 'error';
      s.error = err.code === 'CANCELLED' ? _t('Cancelado: este log necesita sudo') : err.message;
    }
    this.renderHead(s);
    this.updateSub();
  },

  // Vuelve a abrir el log desde cero (tras desconectarse o para verlo con sudo).
  async restart(s, opts) {
    this.stopStream(s);
    s.closed = false;
    s.lines = [];
    s.pending = [];
    s.partial = '';
    s.lastT = 0;
    this.merged = this.merged.filter((l) => l.s !== s);
    this.renderAll();
    await this.start(s, opts);
  },

  stopStream(s) {
    if (!s.logId) return;
    api.logs.stop(s.logId);
    delete LogBus.handlers[s.logId];
    s.logId = null;
  },

  close(s) {
    s.closed = true;
    this.stopStream(s);
    this.streams = this.streams.filter((x) => x !== s);
    this.merged = this.merged.filter((l) => l.s !== s);
    s.panel?.el.remove();
    this.renderLayout();
  },

  closeAll() {
    for (const s of [...this.streams]) {
      s.closed = true;
      this.stopStream(s);
    }
    this.streams = [];
    this.merged = [];
    this.renderLayout();
  },

  onEnd(s) {
    if (s.partial) this.onData(s, '\n');
    delete LogBus.handlers[s.logId];
    s.logId = null;
    if (s.status !== 'error') s.status = 'ended';
    this.renderHead(s);
    this.updateSub();
  },

  // Separa la marca de tiempo del texto. Sin marca: la de la línea anterior (o la hora de llegada).
  parse(s, raw) {
    let t = null;
    let text = raw;
    const m = raw.match(LOGHUB_TS);
    if (m) {
      const p = Date.parse(m[1]);
      if (!Number.isNaN(p)) {
        t = p;
        text = raw.slice(m[0].length);
        if (s.kind === 'service' || s.kind === 'journal') text = text.replace(/^\S+\s/, ''); // nombre del host
      }
    } else if (s.kind === 'file') {
      const n = raw.match(LOGHUB_NGINX_TS); // access.log de nginx/apache
      if (n && MONTHS[n[2]]) t = Date.parse(`${n[3]}-${MONTHS[n[2]]}-${n[1]}T${n[4]}${n[5]}:${n[6]}`) || null;
    }
    const exact = t != null;
    if (t == null) t = s.kind === 'file' ? Math.max(Date.now(), s.lastT) : (s.lastT || Date.now());
    s.lastT = t;
    const cls = LOGHUB_ERR.test(text) ? 'e' : LOGHUB_WARN.test(text) ? 'w' : '';
    return { s, t, exact, text, cls, low: text.toLowerCase() };
  },

  onData(s, chunk) {
    const text = s.partial + chunk.replace(/\r/g, '');
    const parts = text.split('\n');
    s.partial = parts.pop();
    if (!parts.length) return;
    let inOrder = true;
    for (const raw of parts) {
      const l = this.parse(s, raw);
      s.lines.push(l);
      s.pending.push(l);
      inOrder = this.insertMerged(l) && inOrder;
    }
    if (s.lines.length > LOGHUB_MAX) s.lines.splice(0, s.lines.length - LOGHUB_MAX);
    if (this.merged.length > LOGHUB_MERGED_MAX) { this.merged.splice(0, this.merged.length - LOGHUB_MERGED_MAX); this.mergedFull = true; }
    if (!inOrder) this.mergedFull = true;
    this.schedule();
  },

  // Inserta por tiempo (estable). Devuelve true si va al final.
  insertMerged(l) {
    const a = this.merged;
    if (!a.length || a[a.length - 1].t <= l.t) { a.push(l); return true; }
    let lo = 0;
    let hi = a.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (a[mid].t <= l.t) lo = mid + 1;
      else hi = mid;
    }
    a.splice(lo, 0, l);
    return false;
  },

  schedule() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = null;
      this.flush();
    });
  },

  // Dibuja solo lo nuevo (o todo, si llegaron líneas antiguas a la vista unificada).
  flush() {
    if (this.paused || !this.root?.isConnected) return;
    if (this.mode === 'panels') {
      for (const s of this.streams) {
        if (!s.pending.length || !s.panel) { s.pending = []; continue; }
        this.appendLines(s.panel.out, s.pending.filter((l) => this.matches(l)), false);
        s.pending = [];
      }
    } else {
      const fresh = [];
      for (const s of this.streams) { fresh.push(...s.pending); s.pending = []; }
      if (this.mergedFull) this.renderMerged();
      else if (fresh.length) this.appendLines(this.mergedOut, fresh.sort((a, b) => a.t - b.t).filter((l) => this.matches(l)), true);
    }
    this.mergedFull = false;
  },

  matches(l) {
    if (this.errorsOnly && l.cls !== 'e') return false;
    return !this.filter || l.low.includes(this.filter) || (this.mode === 'merged' && l.s.title.toLowerCase().includes(this.filter));
  },

  appendLines(out, lines, tagged) {
    if (!lines.length) return;
    const stick = out.scrollHeight - out.scrollTop - out.clientHeight < 40;
    const frag = document.createDocumentFragment();
    for (const l of lines.slice(-LOGHUB_SHOW)) frag.append(this.lineEl(l, tagged));
    if (out.firstChild?.classList?.contains('lh-none')) out.replaceChildren();
    out.append(frag);
    while (out.childElementCount > LOGHUB_SHOW) out.firstChild.remove();
    if (stick) out.scrollTop = out.scrollHeight;
  },

  fmtTime(t) {
    const d = new Date(t);
    return d.toTimeString().slice(0, 8);
  },

  highlight(text) {
    const f = this.filter;
    if (!f) return [text];
    const out = [];
    const low = text.toLowerCase();
    let i = 0;
    let j;
    while ((j = low.indexOf(f, i)) >= 0) {
      if (j > i) out.push(text.slice(i, j));
      out.push(h('mark', {}, text.slice(j, j + f.length)));
      i = j + f.length;
    }
    if (i < text.length) out.push(text.slice(i));
    return out;
  },

  lineEl(l, tagged) {
    return h('div', { class: 'lh-line ' + l.cls },
      h('span', { class: 'lh-time' + (l.exact ? '' : ' approx'), title: l.exact ? new Date(l.t).toLocaleString(locale()) : _t('Hora de llegada (la línea no trae hora)') }, this.fmtTime(l.t)),
      tagged ? h('span', { class: 'lh-tag', style: { color: l.s.color } }, this.tagText(l.s)) : null,
      h('span', { class: 'lh-text' }, ...this.highlight(l.text || ' ')));
  },

  tagText(s) {
    return `${server(s.serverId)?.name || '?'}·${s.title}`;
  },

  renderLines(out, lines, tagged) {
    const shown = lines.filter((l) => this.matches(l)).slice(-LOGHUB_SHOW);
    if (!shown.length) {
      out.replaceChildren(h('div', { class: 'lh-none' }, lines.length ? _t('Ninguna línea coincide con el filtro') : _t('Esperando líneas…')));
      return;
    }
    const frag = document.createDocumentFragment();
    for (const l of shown) frag.append(this.lineEl(l, tagged));
    out.replaceChildren(frag);
    out.scrollTop = out.scrollHeight;
  },

  renderMerged() {
    for (const s of this.streams) s.pending = [];
    this.renderLines(this.mergedOut, this.merged, true);
  },

  renderAll() {
    if (!this.root?.isConnected) return;
    this.mergedFull = false;
    if (this.mode === 'panels') {
      for (const s of this.streams) {
        s.pending = [];
        if (s.panel) this.renderLines(s.panel.out, s.lines, false);
      }
    } else this.renderMerged();
  },

  setPaused(p) {
    this.paused = p;
    this.pauseBtn.replaceChildren(icon(p ? 'play' : 'pause'), p ? _t('Reanudar') : _t('Pausar'));
    this.pauseBtn.classList.toggle('on', p);
    if (!p) this.renderAll();
  },

  clear() {
    for (const s of this.streams) { s.lines = []; s.pending = []; }
    this.merged = [];
    this.renderAll();
  },

  // ---------- Diseño ----------

  setMode(m) {
    this.mode = m;
    lsSet('loghub.mode', m);
    this.renderLayout();
  },

  renderLayout() {
    if (!this.root) return;
    this.updateSub();
    App.updateLogCount?.();
    this.modeSeg.replaceChildren(...[['panels', _t('Paneles'), 'layout4'], ['merged', _t('Unificado'), 'logs']].map(([k, label, ic]) =>
      h('button', { class: 'seg-btn' + (this.mode === k ? ' on' : ''), title: k === 'merged' ? _t('Todas las líneas en una sola línea de tiempo') : _t('Un panel por log'),
        onclick: () => this.setMode(k) }, icon(ic), label)));
    if (!this.streams.length) {
      this.body.replaceChildren(this.emptyState());
      return;
    }
    if (this.mode === 'panels') {
      const n = this.streams.length;
      const cols = n === 1 ? 1 : n <= 4 ? 2 : n <= 6 ? 3 : 4;
      this.grid.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
      this.grid.style.gridTemplateRows = `repeat(${Math.ceil(n / cols)}, minmax(0, 1fr))`;
      this.grid.replaceChildren(...this.streams.map((s) => this.panel(s).el));
      this.body.replaceChildren(this.grid);
      for (const s of this.streams) this.renderHead(s);
    } else {
      this.body.replaceChildren(this.mergedWrap);
      this.renderLegend();
    }
    this.renderAll();
  },

  panel(s) {
    if (s.panel) return s.panel;
    const p = { head: h('div', { class: 'lh-head' }), out: h('div', { class: 'lh-out selectable' }) };
    p.el = h('div', { class: 'lh-panel', style: { '--c': s.color } }, p.head, p.out);
    s.panel = p;
    return p;
  },

  statusEl(s) {
    const map = { connecting: ['connecting', _t('Conectando…')], live: ['online', _t('En vivo')], ended: ['idle', _t('Terminado')], error: ['error', _t('Error')] };
    const [dot, label] = map[s.status];
    return h('span', { class: 'lh-status', title: s.error || '' }, h('span', { class: 'dot ' + dot }), label);
  },

  headControls(s) {
    return [
      s.limited ? h('button', { class: 'chip warn clickable', title: _t('Sin sudo solo ves los mensajes de tu usuario, no los de los servicios del sistema. Clic para verlo completo.'),
        onclick: async () => { if (await Sudo.ask(s.serverId)) this.restart(s); } }, icon('lock'), 'limitado') : null,
      s.status === 'ended' || s.status === 'error'
        ? h('button', { class: 'btn ghost small icon', title: _t('Volver a abrir'), onclick: () => this.restart(s) }, icon('refresh')) : null,
      h('button', { class: 'x', title: _t('Cerrar este log'), onclick: () => this.close(s) }, '×'),
    ];
  },

  renderHead(s) {
    if (s.panel && this.mode === 'panels') {
      s.panel.head.replaceChildren(...[
        h('span', { class: 'lh-swatch' }),
        h('b', {}, server(s.serverId)?.name || '?'),
        h('span', { class: 'lh-target', title: s.target || _t('Journal del sistema') }, s.kind === 'file' ? s.target : s.title),
        this.statusEl(s),
        h('span', { class: 'spacer' }),
        ...this.headControls(s),
      ].filter(Boolean));
      if (s.status === 'error' && !s.lines.length) s.panel.out.replaceChildren(h('div', { class: 'lh-none err' }, s.error));
    }
    if (this.mode === 'merged') this.renderLegend();
  },

  renderLegend() {
    this.legend.replaceChildren(...this.streams.map((s) => h('div', { class: 'lh-leg', style: { '--c': s.color } },
      h('span', { class: 'lh-swatch' }),
      h('span', {}, this.tagText(s)),
      this.statusEl(s),
      ...this.headControls(s).filter(Boolean))));
  },

  emptyState() {
    const sets = this.sets();
    return h('div', { class: 'term-hub-empty' },
      h('div', { class: 'big' }, icon('logs')),
      h('h3', {}, _t('Todos tus logs en un solo lugar')),
      h('p', { class: 'muted' }, _t('Sigue en vivo servicios, contenedores, el journal o archivos de log de cualquier servidor. Velos en paneles o unificados por hora para seguir un problema de un servidor a otro.')),
      h('div', { class: 'srv-pick' }, h('button', { class: 'btn primary', onclick: () => this.addDialog() }, icon('plus'), _t('Añadir log'))),
      sets.length ? h('div', { class: 'lh-sets' }, h('div', { class: 'faint' }, _t('Conjuntos guardados')),
        h('div', { class: 'srv-pick' }, ...sets.map((x) => h('button', { class: 'btn', onclick: () => this.openSet(x) }, icon('star'), x.name)))) : null);
  },

  updateSub() {
    if (this.sub) {
      const live = this.streams.filter((s) => s.status === 'live').length;
      const srv = new Set(this.streams.map((s) => s.serverId)).size;
      this.sub.textContent = this.streams.length
        ? `${tn(this.streams.length, '{0} log', '{0} logs')} · ${tn(srv, '{0} servidor', '{0} servidores')} · ${_t('{0} en vivo', live)}`
        : _t('Ningún log abierto');
    }
    App.updateLogCount?.();
  },

  // ---------- Conjuntos guardados ----------

  sets() { return lsGet('loghub.sets', []); },

  setItems() {
    const sets = this.sets();
    const items = [];
    if (sets.length) {
      items.push({ header: _t('Abrir (reemplaza los actuales)') });
      for (const x of sets) items.push({ icon: 'star', label: x.name, hint: tn(x.streams.length, '{0} log', '{0} logs'), run: () => this.openSet(x) });
      items.push('-');
    }
    items.push({ icon: 'plus', label: _t('Guardar los logs abiertos como conjunto…'), disabled: !this.streams.length, run: () => this.saveSet() });
    if (this.streams.length) items.push({ icon: 'x', label: _t('Cerrar todos los logs'), run: () => this.closeAll() });
    if (sets.length) {
      items.push('-', { header: _t('Eliminar conjunto') });
      for (const x of sets) items.push({ icon: 'trash', label: x.name, danger: true, run: () => {
        if (confirm(_t('¿Eliminar el conjunto «{0}»?', x.name))) lsSet('loghub.sets', this.sets().filter((y) => y.name !== x.name));
        if (!this.streams.length) this.renderLayout();
      } });
    }
    return items;
  },

  async saveSet() {
    const name = await askText({ title: _t('Guardar conjunto'), label: _t('Nombre del conjunto, por ejemplo «Producción: nginx + app + postgres».'), value: '' });
    if (!name) return;
    const sets = this.sets().filter((x) => x.name !== name);
    sets.push({ name, streams: this.streams.map((s) => ({ serverId: s.serverId, kind: s.kind, target: s.target, title: s.title })) });
    lsSet('loghub.sets', sets);
    toast(_t('Conjunto «{0}» guardado', name));
  },

  openSet(x) {
    const ok = x.streams.filter((it) => server(it.serverId));
    if (ok.length < x.streams.length) toast(_t('{0} log(s) del conjunto son de servidores que ya no existen', x.streams.length - ok.length), true);
    this.closeAll();
    this.add(ok);
  },

  // ---------- Diálogo «Añadir log» ----------

  addDialog(preset = {}) {
    if (!State.servers.length) return toast(_t('Añade primero un servidor'), true);
    const st = { id: preset.serverId || State.route.id || State.servers[0].id, kind: preset.kind || 'service', sel: new Set(), cache: {} };
    if (!server(st.id)) st.id = State.servers[0].id;
    const dlg = h('dialog', { class: 'lh-add' });
    const srvSel = h('select', { onchange: () => { st.id = srvSel.value; st.sel.clear(); renderBody(); } },
      ...State.servers.map((s) => h('option', { value: s.id, selected: s.id === st.id }, s.name)));
    const kinds = h('div', { class: 'seg' });
    const body = h('div', { class: 'lh-add-body' });
    const okBtn = h('button', { type: 'submit', class: 'btn primary' }, _t('Añadir'));
    const done = () => { dlg.close(); dlg.remove(); };
    const search = h('input', { type: 'text', placeholder: _t('Buscar…'), spellcheck: false, oninput: () => renderList() });
    const pathIn = h('input', { type: 'text', class: 'mono', placeholder: '/var/log/nginx/error.log', spellcheck: false, oninput: () => updateOk() });
    let listEl = null;

    const updateOk = () => {
      const n = st.kind === 'journal' ? 1 : st.kind === 'file' ? (pathIn.value.trim().startsWith('/') ? 1 : 0) : st.sel.size;
      okBtn.disabled = !n;
      okBtn.textContent = n > 1 ? _t('Añadir {0} logs', n) : _t('Añadir');
    };

    const renderKinds = () => kinds.replaceChildren(...LOG_KINDS.map(([k, label, ic]) =>
      h('button', { type: 'button', class: 'seg-btn' + (st.kind === k ? ' on' : ''), onclick: () => { st.kind = k; st.sel.clear(); renderKinds(); renderBody(); } }, icon(ic), label)));

    const load = async () => {
      const key = st.id + ':' + st.kind;
      if (st.cache[key]) return st.cache[key];
      const id = st.id;
      let items;
      if (st.kind === 'service') {
        const list = await api.services.list(id);
        const rank = (x) => (x.active === 'failed' ? 0 : x.sub === 'running' ? 1 : 2);
        items = list.sort((a, b) => rank(a) - rank(b) || a.unit.localeCompare(b.unit))
          .map((x) => ({ target: x.unit, label: x.unit.replace(/\.service$/, ''), sub: x.description, state: x.active === 'failed' ? 'failed' : x.sub }));
      } else {
        const list = await Sudo.run(id, () => api.docker.list(id));
        items = list.sort((a, b) => (a.state === 'running' ? 0 : 1) - (b.state === 'running' ? 0 : 1) || a.name.localeCompare(b.name))
          .map((x) => ({ target: x.name, label: x.name, sub: x.image, state: x.state }));
      }
      st.cache[key] = items;
      return items;
    };

    const renderList = async () => {
      if (!listEl) return;
      const kind = st.kind;
      let items;
      try {
        items = await load();
      } catch (err) {
        if (kind === st.kind) listEl.replaceChildren(h('div', { class: 'lh-none err' }, err.code === 'NO_DOCKER' || /docker/i.test(err.message) ? _t('Docker no está disponible en este servidor') : err.message));
        return;
      }
      if (kind !== st.kind || !listEl) return;
      const q = search.value.trim().toLowerCase();
      const open = new Set(this.streams.filter((s) => s.serverId === st.id && s.kind === kind).map((s) => s.target));
      const shown = items.filter((x) => !q || (x.label + ' ' + (x.sub || '')).toLowerCase().includes(q)).slice(0, 300);
      listEl.replaceChildren(...(shown.length ? shown.map((x) => {
        const already = open.has(x.target);
        const cb = h('input', { type: 'checkbox', checked: st.sel.has(x.target) || already, disabled: already,
          onchange: () => { if (cb.checked) st.sel.add(x.target); else st.sel.delete(x.target); updateOk(); } });
        return h('label', { class: 'lh-item' + (already ? ' dim' : ''), title: already ? _t('Ya está abierto en el hub') : '' },
          cb,
          h('span', { class: 'dot ' + (x.state === 'running' ? 'online' : x.state === 'failed' ? 'error' : 'idle'), title: x.state }),
          h('span', { class: 'lh-item-name' }, x.label),
          h('span', { class: 'lh-item-sub' }, x.state === 'failed' ? _t('con fallos') : x.sub || ''));
      }) : [h('div', { class: 'lh-none' }, _t('Nada que coincida'))]));
    };

    const renderBody = () => {
      search.value = '';
      listEl = null;
      if (st.kind === 'journal') {
        body.replaceChildren(h('p', { class: 'muted' }, _t('Todos los mensajes del sistema de {0} (journalctl). Útil para ver qué pasa en general o cuando no sabes qué servicio falla.', server(st.id).name)));
      } else if (st.kind === 'file') {
        body.replaceChildren(
          h('label', { class: 'lh-lbl' }, _t('Ruta del archivo en el servidor')), pathIn,
          h('div', { class: 'lh-suggest' }, ...LOG_FILE_SUGGEST.map((p) => h('button', { type: 'button', class: 'chip clickable', onclick: () => { pathIn.value = p; updateOk(); pathIn.focus(); } }, p))),
          h('p', { class: 'faint', style: { fontSize: '11.5px' } }, _t('Se sigue con tail -F (aguanta la rotación del log). Si no tienes permiso de lectura, se pedirá sudo.')));
        setTimeout(() => pathIn.focus(), 0);
      } else {
        listEl = h('div', { class: 'lh-list' }, h('div', { class: 'lh-none' }, _t('Cargando…')));
        body.replaceChildren(search, listEl);
        setTimeout(() => search.focus(), 0);
        renderList();
      }
      updateOk();
    };

    dlg.append(h('form', {
      onsubmit: (e) => {
        e.preventDefault();
        const id = st.id;
        let list;
        if (st.kind === 'journal') list = [{ serverId: id, kind: 'journal', target: null }];
        else if (st.kind === 'file') list = [{ serverId: id, kind: 'file', target: pathIn.value.trim() }];
        else list = [...st.sel].map((t) => ({ serverId: id, kind: st.kind, target: t }));
        if (!list.length) return;
        done();
        if (App.current !== this) App.go({ view: 'logs' });
        this.add(list);
      },
    },
      h('div', { class: 'm-head' }, _t('Añadir log')),
      h('div', { class: 'm-body' },
        h('div', { class: 'lh-add-top' }, h('label', { class: 'lh-lbl' }, _t('Servidor')), srvSel),
        kinds, body),
      h('div', { class: 'm-foot' }, h('span', { class: 'spacer' }),
        h('button', { type: 'button', class: 'btn', onclick: done }, _t('Cancelar')), okBtn)));
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); done(); });
    document.body.append(dlg);
    renderKinds();
    renderBody();
    dlg.showModal();
  },
};
