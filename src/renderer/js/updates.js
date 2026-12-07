/* Aviso de versión nueva. Nunca se instala sola: el usuario elige «Actualizar ahora», «Más tarde» u «Omitir esta versión». */
const Updates = {
  el: null,
  info: null,
  dismissed: new Set(), // «Más tarde»: no se vuelve a mostrar en esta sesión

  init() {
    if (App.termWindow || App.vncWindow) return;
    api.update.onAvailable((info) => { if (!this.dismissed.has(info.latest)) this.show(info); });
    api.update.onProgress((p) => this.progress(p));
  },

  show(info) {
    this.info = info;
    this.el?.remove();
    this.bar = h('div', { class: 'upd-bar' }, h('i', {}));
    this.state = h('div', { class: 'upd-state faint' });
    this.btnInstall = h('button', { class: 'btn small primary', onclick: () => this.install() },
      icon(info.canInstall ? 'download' : 'external'), info.canInstall ? _t('Actualizar ahora') : _t('Descargar'));
    this.el = h('div', { class: 'upd-card', role: 'status' },
      h('div', { class: 'upd-head' },
        h('img', { src: 'icon.png', alt: '', width: 34, height: 34 }),
        h('div', {}, h('b', {}, _t('RaxoShell {0} disponible', info.latest)), h('div', { class: 'faint' }, _t('Tienes la {0}', info.current))),
        h('button', { class: 'btn icon small ghost', title: _t('Más tarde'), onclick: () => this.later() }, icon('x'))),
      this.state, this.bar,
      h('div', { class: 'upd-actions' },
        h('button', { class: 'btn small ghost', onclick: () => this.notes() }, _t('Novedades')),
        h('button', { class: 'btn small ghost', title: _t('No volver a avisar de esta versión'), onclick: () => this.skip() }, _t('Omitir esta versión')),
        h('span', { class: 'spacer' }),
        this.btnInstall));
    document.body.append(this.el);
  },

  later() {
    if (this.info) this.dismissed.add(this.info.latest);
    this.el?.remove();
    this.el = null;
  },

  async skip() {
    await api.app.saveSettings({ updateSkip: this.info.latest });
    toast(_t('No se avisará más de la versión {0}', this.info.latest));
    this.later();
  },

  notes() {
    const i = this.info;
    const dlg = h('dialog', { class: 'small-dialog upd-dialog' });
    const close = () => { dlg.close(); dlg.remove(); };
    dlg.append(
      h('div', { class: 'm-head' }, _t('Novedades de RaxoShell {0}', i.latest)),
      h('div', { class: 'm-body' },
        i.published ? h('p', { class: 'faint', style: { marginTop: 0 } }, _t('Publicada el {0}', new Date(i.published).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' }))) : null,
        h('pre', { class: 'upd-notes selectable' }, i.notes || _t('Sin notas para esta versión.')),
        h('a', { href: i.url, target: '_blank', rel: 'noopener' }, _t('Ver en GitHub'))),
      h('div', { class: 'm-foot' },
        h('span', { class: 'spacer' }),
        h('button', { class: 'btn', onclick: close }, _t('Cerrar')),
        h('button', { class: 'btn primary', onclick: () => { close(); this.install(); } }, i.canInstall ? _t('Actualizar ahora') : _t('Descargar'))));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    dlg.showModal();
  },

  async install() {
    const i = this.info;
    if (!i.canInstall) { window.open(i.url, '_blank'); return; }
    if (!confirm(_t('RaxoShell se cerrará, instalará la versión {0} y se volverá a abrir. Las terminales abiertas se cerrarán.\n\n¿Actualizar ahora?', i.latest))) return;
    this.btnInstall.disabled = true;
    this.state.textContent = _t('Descargando…');
    this.el?.classList.add('busy');
    try {
      await api.update.install();
    } catch (e) {
      this.btnInstall.disabled = false;
      this.el?.classList.remove('busy');
      this.state.textContent = '';
      if (e.code === 'MANUAL' || e.code === 'NO_WRITE') { toast(e.message, true); window.open(i.url, '_blank'); return; }
      toast(e.message, true);
    }
  },

  progress(p) {
    if (!this.el) return;
    if (p.installing) { this.state.textContent = _t('Instalando… RaxoShell se volverá a abrir en unos segundos.'); this.bar.firstChild.style.width = '100%'; return; }
    const pct = p.total ? Math.round((p.done / p.total) * 100) : 0;
    this.state.textContent = _t('Descargando… {0}% de {1}', pct, fmtBytes(p.total || 0));
    this.bar.firstChild.style.width = pct + '%';
  },

  // Ajustes → Actualizaciones
  settingsSection(section, row, s, save, info) {
    const status = h('span', {}, _t('Versión {0}', info.version));
    const check = h('input', { type: 'checkbox', checked: s.updateCheck !== false, onchange: () => save({ updateCheck: check.checked }) });
    const btn = h('button', { class: 'btn', onclick: async () => {
      btn.disabled = true;
      status.textContent = _t('Buscando…');
      try {
        const r = await api.update.check();
        if (r?.newer) { status.textContent = _t('Hay una versión nueva: {0}', r.latest); this.dismissed.delete(r.latest); this.show(r); }
        else status.textContent = _t('Tienes la última versión ({0})', info.version);
      } catch (e) { status.textContent = e.message; }
      btn.disabled = false;
    } }, icon('refresh'), _t('Buscar ahora'));
    return section(_t('Actualizaciones'),
      row(_t('Avisar de versiones nuevas'), _t('Al abrir RaxoShell y cada 12 horas consulta en GitHub si hay una versión nueva. Nunca se instala sola: tú decides cuándo.'), check),
      row(_t('RaxoShell'), status, btn));
  },
};
