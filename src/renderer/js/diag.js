/* Causa probable al perder la conexión con un servidor (la calcula el proceso principal). */
const Diag = {
  init() {
    State.diag = State.diag || {};
    api.servers.onDiag((id, d) => { State.diag[id] = d; App.notify(id); });
    api.servers.onRecovered((id, r) => {
      delete State.diag[id];
      const name = server(id)?.name || '';
      const mins = Math.max(1, Math.round(r.downFor / 60000));
      toast(r.rebooted
        ? _t('{0} volvió · se reinició (lleva {1} encendido)', name, fmtUptime(r.uptime))
        : _t('{0} volvió tras {1} min sin conexión', name, mins));
    });
    api.servers.onStatus((id, state) => { if (state === 'online') delete State.diag[id]; });
  },

  // ¿Mostrar el servidor como caído? (también mientras reintenta tras una caída diagnosticada)
  isDown(id) {
    const st = State.status[id]?.state;
    return st === 'error' || st === 'offline' || (st === 'connecting' && !!State.diag?.[id]);
  },

  // Contenido del recuadro de error de la tarjeta
  box(id) {
    const d = State.diag?.[id];
    const status = State.status[id] || {};
    if (!d) return [h('div', { class: 'dg-title' }, status.message || STATE_LABEL[status.state] || '')];
    return [
      h('div', { class: 'dg-title' }, d.title),
      d.detail ? h('div', { class: 'dg-detail' }, d.detail) : null,
      ...d.hints.slice(0, 2).map((x) => h('div', { class: 'dg-hint' }, icon('alert'), x)),
      status.state === 'connecting' ? h('div', { class: 'dg-retry faint' }, h('span', { class: 'sn-spin' }), _t('Reintentando…')) : null,
    ].filter(Boolean);
  },

  async dialog(id) {
    const s = server(id);
    const dlg = h('dialog', { class: 'small-dialog dg-dialog' });
    const body = h('div', {});
    const close = () => { dlg.close(); dlg.remove(); };
    const paint = (d) => {
      if (!d) { body.replaceChildren(h('p', { class: 'muted' }, _t('{0} está conectado: no hay nada que diagnosticar.', s.name))); return; }
      fill(body,
        h('div', { class: 'dg-head' }, h('span', { class: 'dg-ic' }, icon('alert')), h('div', {}, h('div', { class: 'dg-title big' }, d.title), d.detail ? h('div', { class: 'dg-detail' }, d.detail) : null)),
        d.hints.length ? h('div', { class: 'dg-hints' }, ...d.hints.map((x) => h('div', { class: 'dg-hint' }, icon('alert'), x))) : null,
        h('div', { class: 'sc-gtitle', style: { marginTop: '14px' } }, _t('Comprobaciones desde tu Mac')),
        h('div', { class: 'dg-steps' }, ...d.steps.map((x) => h('div', { class: 'dg-step ' + (x.ok ? 'ok' : x.ok === false ? 'bad' : '') },
          h('span', { class: 'dg-mark' }, icon(x.ok ? 'check' : 'x')), h('span', {}, x.label), x.detail ? h('span', { class: 'faint mono' }, x.detail) : null))),
        d.raw && d.raw !== d.title ? h('div', { class: 'faint dg-raw' }, _t('Error técnico: {0}', d.raw)) : null,
        h('div', { class: 'faint dg-raw' }, _t('Comprobado {0}', timeAgo(d.at))));
    };
    paint(State.diag?.[id] || await api.servers.diag(id).catch(() => null));
    const again = h('button', { class: 'btn', onclick: async () => {
      again.disabled = true;
      again.replaceChildren(h('span', { class: 'sn-spin' }), _t('Comprobando…'));
      const d = await api.servers.diagnose(id).catch(() => null);
      if (d) State.diag[id] = d;
      paint(d);
      again.disabled = false;
      again.replaceChildren(icon('refresh'), _t('Volver a comprobar'));
    } }, icon('refresh'), _t('Volver a comprobar'));
    dlg.append(h('div', { class: 'm-head' }, _t('Diagnóstico · {0}', s.name)),
      h('div', { class: 'm-body' }, body),
      h('div', { class: 'm-foot' },
        h('button', { class: 'btn ghost', onclick: () => { close(); ServerForm.open(s); } }, icon('settings'), _t('Configurar')),
        h('span', { class: 'spacer' }), again,
        h('button', { class: 'btn primary', onclick: async () => { close(); toast(_t('Reconectando…')); try { await api.servers.reconnect(id); } catch (e) { toast(e.message, true); } } }, icon('refresh'), _t('Reintentar conexión'))));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    dlg.showModal();
  },
};
