/* Widget de la barra de menús: estado de los servidores de un vistazo y acceso rápido.
   Qué se muestra (servidores, métricas, botones, diseño) se elige en Ajustes → Barra de menús. */
const TRAY_ACTIONS = {
  terminal: ['terminal', _t('Terminal')], archivos: ['folder', _t('Archivos')], servicios: ['services', _t('Servicios')],
  docker: ['box', 'Docker'], postgres: ['database', 'Postgres'], redis: ['layers', 'Redis'],
};
const Tray = {
  config: { metrics: ['cpu', 'ram', 'disk'], actions: ['terminal', 'archivos', 'servicios'], hidden: [], layout: 'detailed' },
  servers: [],
  stats: {},
  extras: {},
  alerts: { active: [] },
  profiles: [],

  async init() {
    await this.load();
    api.servers.onStatus((id, state, message) => { const s = this.servers.find((x) => x.id === id); if (s) s.status = { state, message }; this.schedule(); });
    api.servers.onStats((id, st) => { this.stats[id] = st; const s = this.servers.find((x) => x.id === id); if (s && s.status.state !== 'online') s.status = { state: 'online' }; this.schedule(); });
    api.servers.onExtras((id, d) => { this.extras[id] = { ...this.extras[id], ...d }; this.schedule(); });
    api.alerts.onChange((d) => { this.alerts = d; this.schedule(); });
    api.tray.onShown(() => this.load()); // al abrir: lista de servidores al día (por si se añadió alguno)
    api.tray.onConfig((cfg) => { this.config = cfg; this.render(); });
    // cambio de perfil (desde aquí o desde la ventana): otros servidores
    api.profiles.onChange((list) => {
      const changed = list.find((p) => p.active)?.id !== this.profiles.find((p) => p.active)?.id;
      this.profiles = list;
      const lockChanged = !!list.find((p) => p.active)?.locked !== !!this.locked;
      if (changed || lockChanged) { this.stats = {}; this.extras = {}; this.load(); } else this.render();
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') window.blur(); });
  },

  async load() {
    const st = await api.tray.state();
    Object.assign(this, st);
    this.render();
  },

  schedule() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => { this.raf = null; this.render(); });
  },

  open(route) { api.tray.open(route); },

  meter(label, pct, color) {
    const v = pct === null || pct === undefined || Number.isNaN(pct) ? null : Math.max(0, Math.min(100, pct));
    const cls = v === null ? '' : v >= 90 ? ' bad' : v >= 75 ? ' warn' : '';
    return h('div', { class: 'tw-m' + cls },
      h('span', { class: 'tw-ml' }, label),
      h('div', { class: 'tw-bar' }, h('i', { style: { width: (v ?? 0) + '%', background: cls ? '' : color } })),
      h('span', { class: 'tw-mv' }, v === null ? '—' : Math.round(v) + '%'));
  },

  // Valores de las métricas elegidas para un servidor
  values(s) {
    const st = this.stats[s.id];
    const root = st && (st.disks.find((d) => d.mount === '/') || st.disks[0]);
    return {
      cpu: st?.cpu,
      ram: st ? (st.mem.used / st.mem.total) * 100 : null,
      disk: root ? (root.used / root.size) * 100 : null,
      net: st ? { rx: st.net.rxRate, tx: st.net.txRate } : null,
      load: st?.load?.[0],
    };
  },

  row(s) {
    const cfg = this.config;
    const state = s.status?.state || 'connecting';
    const online = state === 'online' && this.stats[s.id];
    const v = this.values(s);
    const al = (this.alerts.active || []).filter((a) => a.id === s.id && a.key !== 'down');
    const failed = this.extras[s.id]?.summary?.failed?.length || 0;
    const acts = cfg.actions.filter((k) => TRAY_ACTIONS[k]).map((k) => {
      const [ic, label] = TRAY_ACTIONS[k];
      return h('button', { class: 'tw-act', title: label, onclick: (e) => { e.stopPropagation(); this.open({ view: 'server', id: s.id, tab: k }); } }, icon(ic));
    });
    const compact = cfg.layout === 'compact';
    const pctTxt = (x) => (x === null || x === undefined || Number.isNaN(x) ? '—' : Math.round(x) + '%');
    const level = (x) => (x >= 90 ? ' bad' : x >= 75 ? ' warn' : '');
    const bars = [['cpu', 'CPU', 'var(--cpu)'], ['ram', 'RAM', 'var(--ram)'], ['disk', _t('Disco'), 'var(--disk)']].filter(([k]) => cfg.metrics.includes(k));
    const extra = [
      cfg.metrics.includes('net') && v.net ? `↓ ${fmtRate(v.net.rx || 0)}  ↑ ${fmtRate(v.net.tx || 0)}` : null,
      cfg.metrics.includes('load') && v.load !== undefined && v.load !== null ? _t('carga {0}', Number(v.load).toFixed(2)) : null,
    ].filter(Boolean).join('  ·  ');
    const head = h('div', { class: 'tw-top' },
      h('span', { class: 'dot ' + state }),
      h('b', { class: 'tw-name' }, s.name),
      al.length ? h('span', { class: 'tw-badge ' + (al.some((a) => a.level === 'bad') ? 'bad' : 'warn'), title: al.map((a) => a.title).join('\n') }, icon('alert'), al.length) : null,
      failed ? h('span', { class: 'tw-badge bad', title: _t('Servicios con fallos') }, icon('services'), failed) : null,
      h('span', { class: 'tw-spacer' }),
      // compacto: valores en la misma línea (se ocultan al pasar el ratón para dejar sitio a los botones)
      compact && online ? h('span', { class: 'tw-inline' }, ...bars.map(([k, label]) => h('span', { class: 'tw-iv' + level(v[k]) }, h('i', {}, label), pctTxt(v[k])))) : null,
      acts.length ? h('div', { class: 'tw-acts' }, ...acts) : null);
    return h('div', { class: 'tw-srv' + (al.length ? ' alert' : '') + (compact ? ' compact' : ''), onclick: () => this.open({ view: 'server', id: s.id, tab: 'resumen' }), title: _t('Abrir {0}', s.name) },
      head,
      !online
        ? h('div', { class: 'tw-state ' + state }, state === 'connecting' ? _t('Conectando…') : (s.status?.message || STATE_LABEL[state] || state))
        : compact
          ? (extra ? h('div', { class: 'tw-extra' }, extra) : null)
          : [bars.length ? h('div', { class: 'tw-meters', style: { gridTemplateColumns: `repeat(${bars.length}, minmax(0, 1fr))` } },
            ...bars.map(([k, label, color]) => this.meter(label, v[k], color))) : null,
          extra ? h('div', { class: 'tw-extra' }, extra) : null]);
  },

  render() {
    const root = document.getElementById('tw');
    const hidden = new Set(this.config.hidden || []);
    const servers = this.servers.filter((s) => !hidden.has(s.id));
    const online = servers.filter((s) => s.status?.state === 'online').length;
    const nAlerts = (this.alerts.active || []).filter((a) => a.key !== 'down' && !hidden.has(a.id)).length;
    const down = servers.length - online;
    const prof = this.profiles.find((p) => p.active);
    // con varios perfiles: fila de perfiles para cambiar con un clic
    const profRow = this.profiles.length > 1 ? h('div', { class: 'tw-profs' }, ...this.profiles.map((p) =>
      h('button', { class: 'tw-prof' + (p.active ? ' on' : ''), title: p.active ? _t('Perfil activo') : _t('Cambiar al perfil «{0}»', p.name),
        onclick: () => { if (!p.active) api.profiles.switchTo(p.id).catch(() => {}); } },
        h('i', { style: { background: profileColor(p) } }), p.name))) : null;
    fill(root,
      h('div', { class: 'tw-head' },
        h('div', {}, h('b', {}, 'RaxoShell', this.profiles.length > 1 && prof ? h('span', { class: 'tw-pname' }, ' · ' + prof.name) : null),
          h('div', { class: 'tw-sub' }, this.locked ? _t('Bloqueado') : servers.length
            ? [tn(online, '{0} en línea', '{0} en línea'), down ? ' · ' + tn(down, '{0} sin conexión', '{0} sin conexión') : '', nAlerts ? ' · ' + tn(nAlerts, '{0} alerta', '{0} alertas') : ''].join('')
            : _t('Sin servidores'))),
        h('span', { class: 'tw-spacer' }),
        h('button', { class: 'tw-act', title: _t('Abrir RaxoShell'), onclick: () => this.open({ view: 'overview' }) }, icon('grid'))),
      profRow,
      this.locked
        ? h('div', { class: 'tw-empty tw-locked' }, h('p', {}, icon('lock'), ' ', _t('«{0}» está bloqueado con PIN.', prof?.name || '')),
          h('button', { class: 'btn primary small', onclick: () => this.open({ view: 'overview' }) }, _t('Desbloquear…')))
        : servers.length
        ? h('div', { class: 'tw-list' + (this.config.layout === 'compact' ? ' compact' : '') }, ...servers.map((s) => this.row(s)))
        : h('div', { class: 'tw-empty' }, h('p', {}, _t('Añade tus servidores para verlos aquí.')),
          h('button', { class: 'btn primary small', onclick: () => this.open({ view: 'overview', add: true }) }, icon('plus'), _t('Añadir servidor'))),
      h('div', { class: 'tw-foot' },
        h('button', { class: 'tw-link', onclick: () => this.open({ view: 'terminals' }) }, icon('terminal'), _t('Terminales')),
        h('button', { class: 'tw-link', onclick: () => this.open({ view: 'logs' }) }, icon('logs'), _t('Logs')),
        h('span', { class: 'tw-spacer' }),
        h('button', { class: 'tw-link', title: _t('Personalizar este panel'), onclick: () => this.open({ view: 'settings', section: 'menubar' }) }, icon('settings')),
        h('button', { class: 'tw-link', title: _t('Salir de RaxoShell'), onclick: () => api.tray.quit() }, icon('x'))));
    requestAnimationFrame(() => api.tray.resize(root.scrollHeight + 2));
  },
};

Tray.init();
