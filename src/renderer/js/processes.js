/* Pestaña Procesos: lista completa (como top/htop), con búsqueda, orden, vista en árbol y señales. */
const PROC_COLS = [
  ['pid', 'PID', 'num'], ['user', _t('Usuario'), ''], ['cpu', 'CPU %', 'num'], ['mem', _t('Mem %'), 'num'],
  ['rss', _t('Memoria'), 'num'], ['secs', _t('Tiempo'), 'num'], ['stat', _t('Estado'), ''], ['name', _t('Comando'), ''],
];
const PROC_STATE = { R: _t('Ejecutándose'), S: _t('En espera'), D: _t('Esperando disco (no interrumpible)'), Z: _t('Zombi'), T: _t('Detenido'), I: _t('Inactivo'), t: _t('Depurándose') };
const MAX_PROC_ROWS = 600;

function fmtSecs(s) {
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
  return `${Math.floor(s / 86400)} d ${Math.floor((s % 86400) / 3600)} h`;
}

const ProcessesView = {
  ctxs: {},

  ctx(id) {
    if (this.ctxs[id]) return this.ctxs[id];
    const c = { id, list: [], sort: lsGet('procs.sort', { key: 'cpu', dir: -1 }), tree: lsGet('procs.tree', false), kernel: lsGet('procs.kernel', false),
      paused: false, sel: null, filter: '' };
    c.search = h('input', { type: 'text', class: 'search', placeholder: _t('Buscar por nombre, comando, usuario o PID…'),
      oninput: () => { c.filter = c.search.value.trim().toLowerCase(); this.render(id); } });
    c.info = h('span', { class: 'faint' });
    c.treeBtn = h('button', { class: 'btn' + (c.tree ? ' on' : ''), title: _t('Mostrar quién lanzó cada proceso'), onclick: () => {
      c.tree = !c.tree; lsSet('procs.tree', c.tree); c.treeBtn.classList.toggle('on', c.tree); this.render(id);
    } }, icon('layers'), _t('Árbol'));
    c.kBtn = h('button', { class: 'btn' + (c.kernel ? ' on' : ''), title: _t('Hilos del kernel ([kworker], [ksoftirqd]…)'), onclick: () => {
      c.kernel = !c.kernel; lsSet('procs.kernel', c.kernel); c.kBtn.classList.toggle('on', c.kernel); this.render(id);
    } }, _t('Kernel'));
    c.pauseBtn = h('button', { class: 'btn icon', title: _t('Pausar la actualización'), onclick: () => {
      c.paused = !c.paused;
      c.pauseBtn.replaceChildren(icon(c.paused ? 'play' : 'pause'));
      c.pauseBtn.title = c.paused ? _t('Reanudar la actualización') : _t('Pausar la actualización');
      if (!c.paused) this.load(id);
    } }, icon('pause'));
    c.head = h('thead');
    c.body = h('tbody');
    c.table = h('table', { class: 'proc-table' }, c.head, c.body);
    c.wrap = h('div', { class: 'proc-wrap', tabindex: 0, onkeydown: (e) => this.key(id, e) }, c.table);
    c.foot = h('div', { class: 'proc-foot' });
    c.root = h('div', { class: 'ops proc' },
      h('div', { class: 'ops-bar' }, c.search, c.treeBtn, isWinServer(id) ? null : c.kBtn, h('span', { class: 'spacer' }), c.info, c.pauseBtn,
        h('button', { class: 'btn icon', title: _t('Actualizar'), onclick: () => this.load(id) }, icon('refresh'))),
      c.wrap, c.foot);
    this.ctxs[id] = c;
    return c;
  },

  mount(root, id) {
    const c = this.ctx(id);
    root.append(c.root);
    this.renderHead(id);
    if (c.list.length) this.render(id);
    else c.body.replaceChildren(h('tr', {}, h('td', { colspan: PROC_COLS.length + 1, class: 'empty' }, _t('Cargando procesos…'))));
    this.load(id);
    clearInterval(this.timer);
    this.timer = setInterval(() => {
      if (!c.root.isConnected) return clearInterval(this.timer);
      if (!c.paused && !document.hidden) this.load(id, true);
    }, Math.max(3, State.appSettings?.pollSeconds || 3) * 1000);
  },
  unmount() { clearInterval(this.timer); },
  update() {},

  async load(id, silent = false) {
    const c = this.ctx(id);
    if (c.loading) return;
    c.loading = true;
    try {
      const r = await api.procs.list(id);
      c.list = r.list;
      c.error = null;
      if (c.root.isConnected) this.render(id);
    } catch (e) {
      c.error = e.message;
      if (!silent || !c.list.length) c.body.replaceChildren(h('tr', {}, h('td', { colspan: PROC_COLS.length + 1, class: 'empty err' }, e.message)));
    } finally { c.loading = false; }
  },

  renderHead(id) {
    const c = this.ctx(id);
    c.head.replaceChildren(h('tr', {}, ...PROC_COLS.map(([k, label, cls]) => h('th', {
      class: cls + (c.sort.key === k ? ' sorted' : ''), onclick: () => {
        c.sort = { key: k, dir: c.sort.key === k ? -c.sort.dir : (cls === 'num' ? -1 : 1) };
        lsSet('procs.sort', c.sort);
        this.renderHead(id);
        this.render(id);
      } }, label, c.sort.key === k ? (c.sort.dir < 0 ? ' ↓' : ' ↑') : '')), h('th', {})));
  },

  visible(c) {
    let list = c.list;
    if (!c.kernel) list = list.filter((p) => !p.kernel);
    const f = c.filter;
    if (f) list = list.filter((p) => String(p.pid) === f || p.name.toLowerCase().includes(f) || p.args.toLowerCase().includes(f) || p.user.toLowerCase() === f);
    const { key, dir } = c.sort;
    const cmp = (a, b) => (typeof a[key] === 'number' ? (a[key] - b[key]) : String(a[key]).localeCompare(String(b[key]))) * dir || a.pid - b.pid;
    if (!c.tree || f) return [...list].sort(cmp).map((p) => ({ p, depth: 0 }));
    // árbol: hijos bajo su padre, ordenados igual
    const pids = new Set(list.map((p) => p.pid));
    const kids = new Map();
    for (const p of list) { const k = pids.has(p.ppid) ? p.ppid : 0; if (!kids.has(k)) kids.set(k, []); kids.get(k).push(p); }
    const out = [];
    const walk = (k, depth) => { for (const p of (kids.get(k) || []).sort(cmp)) { out.push({ p, depth }); if (depth < 30) walk(p.pid, depth + 1); } };
    walk(0, 0);
    return out;
  },

  render(id) {
    const c = this.ctx(id);
    const rows = this.visible(c);
    const total = c.list.length;
    const threads = c.list.reduce((a, p) => a + (p.threads || 0), 0);
    const cpu = c.list.reduce((a, p) => a + p.cpu, 0);
    c.info.textContent = `${tn(total, '{0} proceso', '{0} procesos')} · ${tn(threads, '{0} hilo', '{0} hilos')} · CPU ${cpu.toFixed(0)} %`;
    const shown = rows.slice(0, MAX_PROC_ROWS);
    c.body.replaceChildren(...shown.map(({ p, depth }) => {
      const st = p.stat[0];
      const tr = h('tr', {
        class: (c.sel === p.pid ? 'sel ' : '') + (st === 'Z' ? 'zombie' : st === 'D' ? 'dwait' : ''),
        onclick: () => { c.sel = p.pid; this.render(id); c.wrap.focus({ preventScroll: true }); },
        ondblclick: () => this.detail(id, p),
        oncontextmenu: (e) => { e.preventDefault(); c.sel = p.pid; this.render(id); FilesView.openMenu(this.menu(id, p), e.clientX, e.clientY); },
      },
      h('td', { class: 'num mono' }, p.pid),
      h('td', { class: 'proc-user' }, p.user),
      h('td', { class: 'num' + (p.cpu >= 80 ? ' hot' : p.cpu >= 30 ? ' warm' : '') }, p.cpu.toFixed(1)),
      h('td', { class: 'num' + (p.mem >= 30 ? ' hot' : p.mem >= 10 ? ' warm' : '') }, p.mem.toFixed(1)),
      h('td', { class: 'num' }, fmtBytes(p.rss)),
      h('td', { class: 'num faint' }, fmtSecs(p.secs)),
      h('td', { title: PROC_STATE[st] || p.stat }, h('span', { class: 'proc-st st-' + st }, st)),
      h('td', { class: 'proc-cmd', title: p.args },
        h('span', { style: { paddingLeft: depth * 14 + 'px' } }, depth ? h('span', { class: 'faint' }, '└ ') : null, h('b', {}, p.name)),
        p.kernel ? null : h('span', { class: 'faint mono' }, ' ' + p.args.slice(p.args.indexOf(' ') + 1 || p.args.length).slice(0, 200))),
      h('td', { class: 'proc-acts' },
        h('button', { class: 'btn icon small ghost', title: _t('Terminar (TERM)'), onclick: (e) => { e.stopPropagation(); this.signal(id, p, 'TERM'); } }, icon('x')),
        h('button', { class: 'btn icon small ghost', title: _t('Más'), onclick: (e) => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); FilesView.openMenu(this.menu(id, p), r.right, r.bottom + 4, { alignRight: true }); } }, icon('more'))));
      return tr;
    }));
    c.foot.textContent = rows.length > MAX_PROC_ROWS ? _t('Mostrando {0} de {1}. Usa la búsqueda para encontrar el resto.', MAX_PROC_ROWS, rows.length) : '';
  },

  menu(id, p) {
    return [
      { header: `${p.name} · PID ${p.pid}` },
      { icon: 'x', label: _t('Terminar'), hint: 'TERM', run: () => this.signal(id, p, 'TERM') },
      { icon: 'zap', label: _t('Forzar cierre'), hint: 'KILL', danger: true, run: () => this.signal(id, p, 'KILL') },
      isWinServer(id) ? null : { icon: 'refresh', label: _t('Recargar configuración'), hint: 'HUP', run: () => this.signal(id, p, 'HUP') },
      isWinServer(id) ? null : p.stat[0] === 'T'
        ? { icon: 'play', label: _t('Reanudar'), hint: 'CONT', run: () => this.signal(id, p, 'CONT') }
        : { icon: 'pause', label: _t('Pausar'), hint: 'STOP', run: () => this.signal(id, p, 'STOP') },
      '-',
      { icon: 'eye', label: _t('Detalles…'), run: () => this.detail(id, p) },
      { icon: 'filter', label: _t('Ver solo los de {0}', p.user), run: () => { const c = this.ctx(id); c.search.value = p.user; c.filter = p.user.toLowerCase(); this.render(id); } },
      { icon: 'copy', label: _t('Copiar PID'), run: () => { navigator.clipboard.writeText(String(p.pid)); toast(_t('PID copiado')); } },
      { icon: 'copy', label: _t('Copiar comando'), run: () => { navigator.clipboard.writeText(p.args); toast(_t('Comando copiado')); } },
    ];
  },

  async signal(id, p, sig) {
    const crit = p.pid === 1 || /^(sshd|systemd|init|dbus-daemon|systemd-journald|systemd-logind)$/.test(p.name);
    const what = { TERM: _t('¿Terminar «{0}» (PID {1})?', p.name, p.pid), KILL: _t('¿Forzar el cierre de «{0}» (PID {1})? No podrá guardar nada antes de cerrarse.', p.name, p.pid),
      HUP: _t('¿Enviar HUP a «{0}» (PID {1})? Muchos servicios recargan su configuración; otros se cierran.', p.name, p.pid),
      STOP: _t('¿Pausar «{0}» (PID {1})? Quedará congelado hasta que lo reanudes.', p.name, p.pid) }[sig];
    if (what && !confirm(what + (crit ? '\n\n' + _t('¡Ojo! Es un proceso del sistema: puede dejar el servidor inestable o sin acceso SSH.') : ''))) return;
    try {
      await Sudo.run(id, () => api.procs.signal(id, p.pid, sig));
      toast(_t('Señal {0} enviada a {1}', sig, p.name));
      setTimeout(() => this.load(id), 600);
    } catch (e) { if (e.code !== 'CANCELLED') toast(e.message, true); }
  },

  detail(id, p) {
    const c = this.ctx(id);
    const parent = c.list.find((x) => x.pid === p.ppid);
    const children = c.list.filter((x) => x.ppid === p.pid);
    const dlg = h('dialog', { class: 'small-dialog proc-detail' });
    const row = (k, v) => h('div', { class: 'pd-row' }, h('span', { class: 'faint' }, k), h('span', {}, v));
    const close = () => { dlg.close(); dlg.remove(); };
    dlg.append(h('div', { class: 'm-head' }, `${p.name} · PID ${p.pid}`),
      h('div', { class: 'm-body' },
        h('pre', { class: 'mono pd-args' }, p.args),
        row(_t('Usuario'), p.user),
        row(_t('Estado'), `${p.stat} · ${PROC_STATE[p.stat[0]] || ''}`),
        row('CPU', `${p.cpu.toFixed(1)} %`),
        row(_t('Memoria'), `${fmtBytes(p.rss)} (${p.mem.toFixed(1)} %)`),
        row(_t('Hilos'), String(p.threads)),
        row(_t('Lleva en marcha'), fmtSecs(p.secs)),
        row(_t('Proceso padre'), parent ? `${parent.name} (${parent.pid})` : String(p.ppid)),
        children.length ? row(_t('Hijos'), children.slice(0, 12).map((x) => `${x.name} (${x.pid})`).join(', ') + (children.length > 12 ? '…' : '')) : null),
      h('div', { class: 'm-foot' }, h('span', { class: 'spacer' }),
        h('button', { class: 'btn', onclick: () => { close(); this.signal(id, p, 'TERM'); } }, _t('Terminar')),
        h('button', { class: 'btn primary', onclick: close }, _t('Cerrar'))));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    dlg.showModal();
  },

  key(id, e) {
    const c = this.ctx(id);
    const rows = this.visible(c).slice(0, MAX_PROC_ROWS).map((r) => r.p);
    const i = rows.findIndex((p) => p.pid === c.sel);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const n = rows[Math.max(0, Math.min(rows.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
      if (n) { c.sel = n.pid; this.render(id); c.body.querySelector('tr.sel')?.scrollIntoView({ block: 'nearest' }); }
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && i >= 0) {
      e.preventDefault();
      this.signal(id, rows[i], e.shiftKey ? 'KILL' : 'TERM');
    } else if (e.key === 'Enter' && i >= 0) {
      this.detail(id, rows[i]);
    }
  },
};
