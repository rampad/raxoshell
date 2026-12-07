/* Pide la contraseña de sudo cuando el servidor la necesita. Solo se guarda en memoria. */
const Sudo = {
  ask(id) {
    return new Promise((resolve) => {
      const s = server(id);
      const dlg = h('dialog', { class: 'small-dialog' });
      const pw = h('input', { type: 'password', placeholder: _t('Contraseña de ') + s.ssh.username, autocomplete: 'off' });
      const err = h('div', { class: 'err', style: { minHeight: '18px', fontSize: '12px' } });
      const ok = h('button', { type: 'submit', class: 'btn primary' }, _t('Continuar'));
      const done = (v) => { dlg.close(); dlg.remove(); resolve(v); };
      dlg.append(h('form', {
        onsubmit: async (e) => {
          e.preventDefault();
          ok.disabled = true;
          err.textContent = '';
          try {
            await api.sudo.set(id, pw.value);
            done(true);
          } catch (e2) {
            err.textContent = e2.message;
            pw.select();
          } finally {
            ok.disabled = false;
          }
        },
      },
        h('div', { class: 'm-head' }, _t('Contraseña de sudo')),
        h('div', { class: 'm-body' },
          h('p', { class: 'muted', style: { marginTop: 0 } },
            _t('Esta acción en {0} necesita privilegios de administrador. La contraseña se guarda solo en memoria mientras RaxoShell esté abierta.', s.name)),
          pw, err),
        h('div', { class: 'm-foot' },
          h('span', { class: 'spacer' }),
          h('button', { type: 'button', class: 'btn', onclick: () => done(false) }, _t('Cancelar')),
          ok)));
      dlg.addEventListener('cancel', (e) => { e.preventDefault(); done(false); });
      document.body.append(dlg);
      dlg.showModal();
      pw.focus();
    });
  },

  // Ejecuta fn(); si el servidor pide sudo, pregunta la contraseña y reintenta.
  async run(id, fn) {
    for (let i = 0; i < 3; i++) {
      try {
        return await fn();
      } catch (err) {
        if (err.code !== 'NEED_SUDO') throw err;
        if (!(await Sudo.ask(id))) throw Object.assign(new Error(_t('Cancelado')), { code: 'CANCELLED' });
      }
    }
    throw new Error(_t('No se pudo obtener permisos de sudo'));
  },
};
