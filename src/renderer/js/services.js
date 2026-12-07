/* Pestaña Servicios: servicios systemd con acciones y logs (journalctl). */
const ServicesView = {
  ctxs: {},

  ctx(id) {
    if (this.ctxs[id]) return this.ctxs[id];
    const c = { id, items: [], mode: 'running', log: null, loaded: false, busy: {}, section: isWinServer(id) ? 'services' : lsGet('svc.section', 'services') };
    c.search = h('input', { type: 'text', class: 'search', placeholder: _t('Buscar servicio…'), oninput: () => this.render(id) });
    c.seg = h('div', { class: 'seg' });
    c.list = h('div', { class: 'ops-list' });
    c.logSlot = h('div', { class: 'log-slot' });
    // Servicios | Programadas (cron y timers)
    c.secSeg = h('div', { class: 'seg' }, ...[['services', _t('Servicios'), 'services'], ['scheduled', _t('Programadas'), 'clock']].map(([k, l, ic]) =>
      h('button', { class: 'seg-btn' + (c.section === k ? ' on' : ''), 'data-k': k, onclick: () => { c.section = k; lsSet('svc.section', k); this.paintSection(id); } }, icon(ic), l)));
    c.svcTools = h('div', { class: 'ops-tools' }, c.search, c.seg);
    c.root = h('div', { class: 'ops' },
      h('div', { class: 'ops-bar' },
        isWinServer(id) ? null : c.secSeg, c.svcTools,
        h('span', { class: 'spacer' }),
        isWinServer(id) ? null : h('button', { class: 'btn', onclick: () => this.openLog(id, 'journal', null, _t('Journal del sistema')) }, icon('logs'), _t('Journal del sistema')),
        h('button', { class: 'btn icon', title: _t('Actualizar'), onclick: () => this.load(id) }, icon('refresh'))),
      c.list,
      c.logSlot);
    this.ctxs[id] = c;
    return c;
  },

  mount(root, id) {
    const c = this.ctx(id);
    root.append(c.root);
    this.paintSection(id);
  },

  paintSection(id) {
    const c = this.ctx(id);
    c.secSeg.querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('on', b.dataset.k === c.section));
    c.svcTools.style.display = c.section === 'services' ? '' : 'none';
    if (c.section === 'scheduled') {
      ScheduledView.mount(c.list, id);
      return;
    }
    ScheduledView.el = null;
    if (c.loaded) this.render(id);
    else c.list.replaceChildren(h('div', { class: 'empty' }, _t('Cargando servicios…')));
    this.load(id); // refresco en segundo plano (o se une a la precarga en curso)
  },

  unmount() {},

  // Lista rápida (~35 ms en el servidor) y, aparte, el estado de arranque (lento, en caché 10 min).
  async load(id, silent = false) {
    const c = this.ctx(id);
    if (c.loading) return c.loading;
    if (!c.loaded && !silent) c.list.replaceChildren(h('div', { class: 'empty' }, _t('Cargando servicios…')));
    c.loading = (async () => {
      try {
        c.items = await api.services.list(id);
        c.loaded = true;
        this.mergeEnabled(c);
        if (c.root.isConnected) this.render(id);
        if (!c.enabled) {
          c.enabled = await api.services.enabled(id);
          this.mergeEnabled(c);
          if (c.root.isConnected) this.render(id);
        }
      } catch (err) {
        if (!silent && !c.loaded) c.list.replaceChildren(h('div', { class: 'empty err' }, err.message));
      } finally {
        c.loading = null;
      }
    })();
    return c.loading;
  },

  mergeEnabled(c) {
    if (!c.enabled) return;
    for (const s of c.items) if (!s.enabled) s.enabled = c.enabled[s.unit] || '';
  },

  // Precarga en segundo plano al entrar a un servidor, para que la pestaña abra al instante.
  prefetch(id) {
    const c = this.ctx(id);
    if (!c.loaded && !c.loading) this.load(id, true);
  },

  render(id) {
    const c = this.ctx(id);
    if (c.section === 'scheduled') return; // la lista la ocupa ScheduledView
    const running = c.items.filter((s) => s.sub === 'running');
    const failed = c.items.filter((s) => s.active === 'failed');
    const segs = [['running', _t('En ejecución'), running.length], ['failed', _t('Con fallos'), failed.length], ['all', _t('Todos'), c.items.length]];
    c.seg.replaceChildren(...segs.map(([k, label, n]) =>
      h('button', { class: 'seg-btn' + (c.mode === k ? ' on' : '') + (k === 'failed' && n ? ' alert' : ''), onclick: () => { c.mode = k; this.render(id); } },
        label, h('span', { class: 'count' }, n))));

    const base = c.mode === 'running' ? running : c.mode === 'failed' ? failed : c.items;
    const f = c.search.value.trim().toLowerCase();
    const rows = base.filter((s) => !f || (s.unit + ' ' + s.description).toLowerCase().includes(f));
    if (!rows.length) {
      c.list.replaceChildren(h('div', { class: 'empty' }, c.mode === 'failed' ? _t('Ningún servicio con fallos 👍') : _t('Sin resultados')));
      return;
    }
    c.list.replaceChildren(h('table', { class: 'data ops-table' },
      h('thead', {}, h('tr', {},
        h('th', { style: { width: '28px' } }), h('th', {}, _t('Servicio')), h('th', {}, _t('Estado')), h('th', {}, _t('Arranque')), h('th', {}, _t('Descripción')), h('th', {}))),
      h('tbody', {}, rows.map((s) => this.row(id, s)))));
  },

  row(id, s) {
    const c = this.ctx(id);
    const name = s.unit.replace(/\.service$/, '');
    const dotCls = s.active === 'failed' ? 'error' : s.sub === 'running' ? 'online' : 'idle';
    const busy = c.busy[s.unit];
    const act = (action, label, ic, cls = '') =>
      h('button', { class: `btn small ${cls}`, disabled: !!busy, title: label, onclick: () => this.action(id, s, action) }, icon(ic), label);
    return h('tr', { class: c.log && c.log.target === s.unit ? 'sel' : '' },
      h('td', {}, h('span', { class: 'dot ' + dotCls })),
      h('td', { class: 'mono strong' }, name),
      h('td', {}, h('span', { class: 'state ' + (s.active === 'failed' ? 'bad' : s.sub === 'running' ? 'ok' : '') }, busy ? busy + '…' : s.sub)),
      h('td', { class: 'faint' }, s.enabled || (c.enabled ? '' : h('span', { class: 'skeleton' }))),
      h('td', { class: 'muted ellipsis', title: s.description }, s.description),
      h('td', { class: 'actions' },
        isWinServer(id) ? null : h('button', { class: 'btn small', onclick: () => this.openLog(id, 'service', s.unit, _t('Logs · {0}', name)) }, icon('logs'), 'Logs'),
        act('restart', _t('Reiniciar'), 'refresh'),
        s.active === 'active' ? act('stop', _t('Detener'), 'stop', 'danger') : act('start', _t('Iniciar'), 'play')));
  },

  async action(id, s, action) {
    const c = this.ctx(id);
    const name = s.unit.replace(/\.service$/, '');
    if (action === 'stop') {
      const warn = /^(ssh|sshd)$/.test(name) ? _t('\n\n¡Ojo! Detener SSH puede dejarte sin acceso al servidor.') : '';
      if (!confirm(_t('¿Detener {0} en {1}?{2}', name, server(id).name, warn))) return;
    }
    c.busy[s.unit] = { start: _t('Iniciando'), stop: _t('Deteniendo'), restart: _t('Reiniciando') }[action];
    this.render(id);
    try {
      await Sudo.run(id, () => api.services.action(id, s.unit, action));
      toast(`${name}: ${{ start: 'iniciado', stop: 'detenido', restart: 'reiniciado' }[action]}`);
    } catch (err) {
      if (err.code !== 'CANCELLED') toast(err.message, true);
    } finally {
      delete c.busy[s.unit];
      // Solo se vuelve a leer este servicio, no la lista entera.
      try {
        Object.assign(s, await api.services.state(id, s.unit));
      } catch {
        await this.load(id);
      }
      this.render(id);
    }
  },

  openLog(id, kind, target, title) {
    const c = this.ctx(id);
    if (c.log) c.log.panel.destroy();
    const panel = createLogPanel({ id, kind, target, title, onClose: () => { c.log = null; this.render(id); } });
    c.log = { panel, target };
    c.logSlot.replaceChildren(panel.el);
    this.render(id);
  },

  destroy(id) {
    const c = this.ctxs[id];
    if (c && c.log) c.log.panel.destroy();
    delete this.ctxs[id];
  },
};
