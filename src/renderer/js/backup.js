/* Ajustes → Datos: exportar e importar toda la configuración en un archivo cifrado (para cambiar de Mac). */
const Backup = {
  exportDialog() {
    const dlg = h('dialog', { class: 'small-dialog bk-dialog' });
    const chk = (on) => h('input', { type: 'checkbox', checked: on });
    const inc = { servers: chk(true), keys: chk(true), snippets: chk(true), tunnels: chk(true), settings: chk(true) };
    const pw1 = h('input', { type: 'password', placeholder: _t('Contraseña (mínimo 8 caracteres)'), autocomplete: 'new-password' });
    const pw2 = h('input', { type: 'password', placeholder: _t('Repite la contraseña'), autocomplete: 'new-password' });
    const err = h('span', { class: 'err' });
    const locked = Profiles.list.filter((p) => p.locked);
    const close = () => { dlg.close(); dlg.remove(); };
    const row = (el, label, hint) => h('label', { class: 'prof-radio' }, el, h('span', {}, label, hint ? h('span', { class: 'faint' }, ' · ' + hint) : null));
    dlg.append(h('form', { onsubmit: async (e) => {
      e.preventDefault();
      if (pw1.value.length < 8) { err.textContent = _t('La contraseña tiene que tener al menos 8 caracteres'); return; }
      if (pw1.value !== pw2.value) { err.textContent = _t('Las contraseñas no coinciden'); return; }
      try {
        const r = await api.backup.exportTo({ password: pw1.value, include: Object.fromEntries(Object.entries(inc).map(([k, el]) => [k, el.checked])) });
        if (!r) return;
        close();
        toast(_t('Configuración exportada · {0}', r.path.split('/').pop()));
        api.backup.reveal(r.path);
      } catch (e2) { err.textContent = e2.message; }
    } },
      h('div', { class: 'm-head' }, _t('Exportar configuración')),
      h('div', { class: 'm-body' },
        h('p', { class: 'muted', style: { marginTop: 0 } }, _t('Crea un archivo cifrado con tu contraseña para llevar RaxoShell a otro Mac o guardar una copia.')),
        row(inc.servers, _t('Servidores y perfiles'), _t('con sus contraseñas')),
        row(inc.keys, _t('Llavero SSH'), _t('claves privadas incluidas')),
        row(inc.snippets, _t('Comandos guardados')),
        row(inc.tunnels, _t('Túneles')),
        row(inc.settings, _t('Ajustes'), _t('apariencia, terminal, atajos, widget…')),
        locked.length ? h('p', { class: 'bk-warn' }, icon('lock'), _t('No se incluyen los perfiles bloqueados ({0}). Desbloquéalos antes si quieres exportarlos.', locked.map((p) => p.name).join(', '))) : null,
        h('div', { class: 'bk-pw' }, pw1, pw2),
        h('p', { class: 'hint', style: { margin: '8px 0 0' } }, _t('Guárdala bien: sin ella no se puede abrir el archivo, ni siquiera nosotros. El archivo contiene tus contraseñas y claves, cifradas con AES-256.'))),
      h('div', { class: 'm-foot' }, err, h('span', { class: 'spacer' }),
        h('button', { type: 'button', class: 'btn', onclick: close }, _t('Cancelar')),
        h('button', { type: 'submit', class: 'btn primary' }, icon('download'), _t('Exportar…')))));
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
    document.body.append(dlg);
    dlg.showModal();
    pw1.focus();
  },

  async importFlow() {
    let f;
    try { f = await api.backup.pick(); } catch (e) { toast(e.message, true); return; }
    if (!f) return;
    const dlg = h('dialog', { class: 'small-dialog bk-dialog' });
    const pw = h('input', { type: 'password', placeholder: _t('Contraseña del archivo'), autocomplete: 'off' });
    const err = h('span', { class: 'err' });
    const body = h('div', {});
    const btn = h('button', { type: 'submit', class: 'btn primary' }, _t('Abrir'));
    let preview = null;
    const replace = h('input', { type: 'checkbox' });
    const settings = h('input', { type: 'checkbox' });
    const close = () => { dlg.close(); dlg.remove(); };
    const showPreview = (p) => {
      fill(body,
        h('div', { class: 'bk-sum' },
          h('div', {}, h('b', {}, p.servers), ' ', _t('servidores')),
          h('div', {}, h('b', {}, p.profiles.length), ' ', _t('perfiles')),
          h('div', {}, h('b', {}, p.keys), ' ', _t('claves')),
          h('div', {}, h('b', {}, p.snippets), ' ', _t('comandos')),
          h('div', {}, h('b', {}, p.tunnels), ' ', _t('túneles'))),
        p.profiles.length ? h('p', { class: 'faint', style: { margin: '0 0 10px' } }, _t('Perfiles: {0}', p.profiles.join(', '))) : null,
        h('p', { class: 'muted', style: { margin: '0 0 8px' } }, _t('Se añade a lo que ya tienes; no se borra nada. Las claves que ya están en el llavero no se duplican.')),
        p.existing ? h('label', { class: 'prof-radio' }, replace, tn(p.existing, 'Reemplazar el servidor que ya tengo con la versión del archivo', 'Reemplazar los {0} servidores que ya tengo con la versión del archivo')) : null,
        p.settings ? h('label', { class: 'prof-radio' }, settings, _t('Usar también sus ajustes (apariencia, terminal, atajos…)')) : null);
      pw.style.display = 'none';
      btn.textContent = _t('Importar');
    };
    dlg.append(h('form', { onsubmit: async (e) => {
      e.preventDefault();
      err.textContent = '';
      btn.disabled = true;
      try {
        if (!preview) {
          preview = await api.backup.preview(f.token, pw.value);
          showPreview(preview);
        } else {
          const sum = await api.backup.apply(f.token, pw.value, { replace: replace.checked, settings: settings.checked });
          close();
          const parts = [tn(sum.servers, '{0} servidor', '{0} servidores'), tn(sum.keys, '{0} clave', '{0} claves'), tn(sum.snippets, '{0} comando', '{0} comandos'), tn(sum.tunnels, '{0} túnel', '{0} túneles')];
          alert(_t('Importado: {0}.', parts.join(', ')) + (sum.replaced ? '\n' + tn(sum.replaced, '{0} servidor reemplazado.', '{0} servidores reemplazados.') : '')
            + (sum.skipped.length ? '\n\n' + _t('Ya existían y se dejaron como estaban: {0}', sum.skipped.join(', ')) : ''));
          location.reload();
        }
      } catch (e2) { err.textContent = e2.message; pw.select(); } finally { btn.disabled = false; }
    } },
      h('div', { class: 'm-head' }, _t('Importar configuración')),
      h('div', { class: 'm-body' },
        h('p', { class: 'faint', style: { marginTop: 0 } }, `${f.name}${f.created ? ' · ' + new Date(f.created).toLocaleString(locale()) : ''}${f.app ? ' · RaxoShell ' + f.app : ''}`),
        body, pw),
      h('div', { class: 'm-foot' }, err, h('span', { class: 'spacer' }),
        h('button', { type: 'button', class: 'btn', onclick: close }, _t('Cancelar')), btn)));
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
    document.body.append(dlg);
    dlg.showModal();
    pw.focus();
  },
};
