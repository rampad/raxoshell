/* Comentarios: reportar un error, sugerir una mejora o solicitar una función.
   Se envían al portal de RaxoShell; si aún no hay portal (o no hay red) quedan pendientes y se envían solos. */
const FB_TYPES = [
  ['bug', 'bug', _t('Reportar un error'), _t('Algo no funciona o se comporta raro')],
  ['idea', 'bulb', _t('Sugerir una mejora'), _t('Algo que ya existe podría ser mejor')],
  ['request', 'sparkle', _t('Solicitar una función'), _t('Algo que te gustaría que RaxoShell hiciera')],
];

const FeedbackView = {
  type: 'bug',
  draft: {},

  async mount(view) {
    const route = State.route;
    if (route.type && FB_TYPES.some((x) => x[0] === route.type)) this.type = route.type;
    const [info, items] = await Promise.all([api.feedback.info().catch(() => ({})), api.feedback.list().catch(() => [])]);
    if (State.route !== route) return;
    this.info = info;
    this.body = h('div', { class: 'fb-wrap' });
    view.append(
      h('div', { class: 'header' },
        h('div', {}, h('h1', {}, _t('Comentarios')), h('div', { class: 'sub' }, _t('Tus reportes y sugerencias van directo al equipo de RaxoShell'))),
        h('span', { class: 'spacer' }),
        info.portalUrl ? h('button', { class: 'btn', onclick: () => api.feedback.openPortal() }, icon('link'), _t('Abrir el portal')) : null),
      h('div', { class: 'tab-body' }, this.body));
    this.items = items;
    this.render();
  },
  unmount() {},
  update() {},

  render() {
    const d = this.draft;
    const field = (key, el) => { el.value = d[key] || ''; el.addEventListener('input', () => { d[key] = el.value; }); return el; };
    const types = h('div', { class: 'fb-types' }, ...FB_TYPES.map(([k, ic, label, hint]) =>
      h('button', { class: 'fb-type' + (this.type === k ? ' on' : ''), onclick: () => { this.type = k; this.render(); } },
        h('span', { class: 'fb-ic ' + k }, icon(ic)), h('b', {}, label), h('span', { class: 'faint' }, hint))));
    const bug = this.type === 'bug';
    const title = field('title', h('input', { type: 'text', maxlength: 200,
      placeholder: bug ? _t('Ej.: La terminal se queda en blanco al reconectar') : this.type === 'idea' ? _t('Ej.: Poder ordenar los servidores en la barra lateral') : _t('Ej.: Soporte para MySQL') }));
    const desc = field('description', h('textarea', { rows: 5,
      placeholder: bug ? _t('¿Qué pasó? Cuanto más concreto, mejor (qué pantalla, qué servidor, qué mensaje apareció…).') : _t('Cuéntanos la idea y para qué te serviría.') }));
    const steps = field('steps', h('textarea', { rows: 3, placeholder: _t('1. Abro la pestaña Terminal\n2. Pulso ⌘T\n3. …') }));
    const expected = field('expected', h('input', { type: 'text', placeholder: _t('Qué esperabas que pasara') }));
    const email = field('email', h('input', { type: 'email', placeholder: _t('tu@correo.com (opcional)') }));
    const diag = h('input', { type: 'checkbox', checked: d.includeDiagnostics ?? bug, onchange: () => { d.includeDiagnostics = diag.checked; prev.textContent = ''; prev.hidden = true; } });
    const prev = h('pre', { class: 'fb-preview', hidden: true });
    const err = h('span', { class: 'err' });
    const sendBtn = h('button', { type: 'submit', class: 'btn primary' }, icon('upload'), _t('Enviar'));
    const showPrev = async () => {
      if (!prev.hidden) { prev.hidden = true; return; }
      const p = await api.feedback.preview({ includeDiagnostics: true });
      prev.textContent = JSON.stringify(p, null, 2);
      prev.hidden = false;
    };
    const form = h('form', { class: 'fb-form', onsubmit: async (e) => {
      e.preventDefault();
      err.textContent = '';
      sendBtn.disabled = true;
      try {
        const r = await api.feedback.submit({ type: this.type, ...d, includeDiagnostics: diag.checked });
        this.draft = {};
        toast(r.sent ? _t('¡Enviado! Gracias por ayudarnos a mejorar RaxoShell')
          : r.configured ? _t('Guardado: no se pudo enviar ahora, se reintentará solo')
            : _t('Guardado: se enviará en cuanto el portal esté disponible'));
        this.items = await api.feedback.list();
        this.render();
      } catch (e2) {
        err.textContent = e2.message;
      } finally { sendBtn.disabled = false; }
    } },
    h('label', { class: 'kd-row' }, h('span', {}, _t('Título')), title),
    h('label', { class: 'kd-row' }, h('span', {}, bug ? _t('¿Qué pasó?') : _t('Descripción')), desc),
    bug ? h('label', { class: 'kd-row' }, h('span', {}, _t('Pasos para reproducirlo (opcional)')), steps) : null,
    bug ? h('label', { class: 'kd-row' }, h('span', {}, _t('Resultado esperado (opcional)')), expected) : null,
    h('label', { class: 'kd-row' }, h('span', {}, _t('Correo para responderte (opcional)')), email),
    h('div', { class: 'fb-diag' },
      h('label', { class: 'check-row' }, diag, h('span', {}, _t('Incluir información técnica'),
        h('span', { class: 'faint' }, ' · ' + _t('versión, macOS, cuántos servidores y los últimos errores, sin IPs, nombres ni usuarios')))),
      h('button', { type: 'button', class: 'btn ghost small', onclick: showPrev }, icon('eye'), _t('Ver qué se envía'))),
    prev,
    h('div', { class: 'fb-actions' }, err, h('span', { class: 'spacer' }), sendBtn));

    const list = this.items.length ? h('div', { class: 'fb-list' }, ...this.items.map((r) => this.row(r))) : null;
    this.body.replaceChildren(...[
      types,
      h('div', { class: 'set-card fb-card' }, form),
      !this.info?.configured ? h('p', { class: 'faint fb-note' }, icon('alert'),
        _t('El portal todavía no está disponible: lo que envíes se guarda aquí y se manda solo en cuanto lo esté.')) : null,
      list ? h('h3', { class: 'keys-h' }, _t('Tus envíos')) : null,
      list,
    ].filter(Boolean));
  },

  row(r) {
    const t = FB_TYPES.find((x) => x[0] === r.type) || FB_TYPES[0];
    const status = r.status === 'sent' ? h('span', { class: 'chip ok' }, _t('Enviado'))
      : r.status === 'error' ? h('span', { class: 'chip bad', title: r.error || '' }, _t('Rechazado'))
        : h('span', { class: 'chip warn', title: r.error || '' }, _t('Pendiente'));
    const more = h('button', { class: 'btn icon small ghost', title: _t('Más') }, icon('more'));
    FilesView.dropdown(more, () => [
      r.status !== 'sent' ? { icon: 'refresh', label: _t('Reintentar envío'), run: () => this.retry(r) } : null,
      { icon: 'copy', label: _t('Copiar como texto'), run: async () => { navigator.clipboard.writeText(await api.feedback.copy(r.id)); toast(_t('Copiado')); } },
      '-',
      { icon: 'trash', label: _t('Eliminar de la lista'), danger: true, run: async () => { await api.feedback.remove(r.id); this.items = await api.feedback.list(); this.render(); } },
    ].filter(Boolean));
    return h('div', { class: 'fb-item' },
      h('span', { class: 'fb-ic small ' + t[0] }, icon(t[1])),
      h('div', { class: 'fb-item-main' }, h('b', {}, r.title), h('span', { class: 'faint' }, `${t[2]} · ${new Date(r.created).toLocaleString(locale())}`)),
      status, more);
  },

  async retry(r) {
    await api.feedback.retry(r.id);
    this.items = await api.feedback.list();
    this.render();
    const now = this.items.find((x) => x.id === r.id);
    toast(now?.status === 'sent' ? _t('¡Enviado!') : this.info?.configured ? _t('Todavía no se pudo enviar') : _t('El portal todavía no está disponible'));
  },
};
