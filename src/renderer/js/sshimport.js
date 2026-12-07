/* Importar servidores desde ~/.ssh/config: elige cuáles, y RaxoShell los añade al perfil activo
   (con su clave al llavero y su servidor de salto). */
const SshImport = {
  async open() {
    let r;
    try { r = await api.sshconfig.read(); } catch (e) { toast(e.message, true); return; }
    if (!r) return;
    const dlg = h('dialog', { class: 'small-dialog si-dialog' });
    const close = () => { dlg.close(); dlg.remove(); };
    if (!r.hosts.length) {
      dlg.append(h('div', { class: 'm-head' }, _t('Importar de {0}', r.file)), h('div', { class: 'm-body' }, h('p', { class: 'muted' }, _t('No hay ningún «Host» concreto en ese archivo.'))),
        h('div', { class: 'm-foot' }, h('span', { class: 'spacer' }), h('button', { class: 'btn primary', onclick: close }, _t('Cerrar'))));
      document.body.append(dlg); dlg.showModal();
      return;
    }
    const boxes = new Map();
    const passIns = new Map(); // archivo de clave -> input de passphrase
    const keyChip = (x) => ({
      ok: h('span', { class: 'chip ok', title: x.identityFile }, icon('key'), _t('clave al llavero')),
      passphrase: h('span', { class: 'chip warn', title: x.identityFile }, icon('lock'), _t('clave con passphrase')),
      missing: h('span', { class: 'chip bad', title: x.identityFile }, _t('falta la clave')),
      invalid: h('span', { class: 'chip bad', title: x.identityFile }, _t('clave no válida')),
      sandbox: h('span', { class: 'chip muted', title: x.identityFile }, _t('elige la clave luego')),
    }[x.key] || h('span', { class: 'chip muted' }, _t('agente SSH')));
    const rows = r.hosts.map((x) => {
      const cb = h('input', { type: 'checkbox', checked: !x.exists, onchange: () => paintPass() });
      boxes.set(x.alias, cb);
      return h('label', { class: 'si-row' + (x.exists ? ' exists' : '') }, cb,
        h('div', { class: 'si-main' },
          h('div', {}, h('b', {}, x.alias), x.exists ? h('span', { class: 'faint' }, ' · ' + _t('ya está como «{0}»', x.exists)) : null),
          h('div', { class: 'faint mono si-sub' }, `${x.user}@${x.host}${x.port !== 22 ? ':' + x.port : ''}`, x.proxyJump ? ` · ${_t('vía {0}', x.proxyJump)}` : '')),
        keyChip(x));
    });
    const passWrap = h('div', { class: 'si-pass' });
    const paintPass = () => {
      const files = [...new Set(r.hosts.filter((x) => boxes.get(x.alias).checked && x.key === 'passphrase').map((x) => x.identityFile))];
      passWrap.replaceChildren(...(files.length ? [h('div', { class: 'faint', style: { marginBottom: '6px' } }, _t('Estas claves tienen passphrase. Escríbela para guardarlas en el llavero (si la dejas vacía, se usará tu agente SSH):'))] : []),
        ...files.map((f) => {
          const inp = passIns.get(f) || h('input', { type: 'password', placeholder: f.replace(/^\/Users\/[^/]+/, '~'), autocomplete: 'off' });
          passIns.set(f, inp);
          return inp;
        }));
    };
    paintPass();
    const err = h('span', { class: 'err' });
    const all = (on) => { for (const cb of boxes.values()) cb.checked = on; paintPass(); };
    dlg.append(h('form', { onsubmit: async (e) => {
      e.preventDefault();
      const aliases = [...boxes].filter(([, cb]) => cb.checked).map(([a]) => a);
      if (!aliases.length) { err.textContent = _t('Elige al menos un servidor'); return; }
      const pass = Object.fromEntries([...passIns].map(([f, inp]) => [f, inp.value]).filter(([, v]) => v));
      try {
        const res = await api.sshconfig.importHosts(aliases, pass);
        close();
        await App.refreshServers();
        App.go({ view: 'overview' });
        toast(tn(res.created, '{0} servidor importado', '{0} servidores importados'));
        if (res.notes.length) setTimeout(() => alert(_t('Importado, con estas notas:\n\n• {0}', res.notes.join('\n• '))), 200);
      } catch (e2) { err.textContent = e2.message; }
    } },
      h('div', { class: 'm-head' }, _t('Importar de {0}', r.file)),
      h('div', { class: 'm-body' },
        h('p', { class: 'muted', style: { marginTop: 0 } }, _t('Se añaden al perfil «{0}». No se modifica tu archivo.', Profiles.active?.name || '')),
        h('div', { class: 'si-tools' }, h('button', { type: 'button', class: 'btn small ghost', onclick: () => all(true) }, _t('Todos')), h('button', { type: 'button', class: 'btn small ghost', onclick: () => all(false) }, _t('Ninguno'))),
        h('div', { class: 'si-list' }, ...rows),
        passWrap),
      h('div', { class: 'm-foot' }, err, h('span', { class: 'spacer' }),
        h('button', { type: 'button', class: 'btn', onclick: close }, _t('Cancelar')),
        h('button', { type: 'submit', class: 'btn primary' }, _t('Importar')))));
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
    document.body.append(dlg);
    dlg.showModal();
  },
};
