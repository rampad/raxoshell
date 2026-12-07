/* Llavero SSH: claves guardadas una vez (cifradas en el Llavero de macOS) y reutilizadas por varios servidores.
   Generar, importar (archivo o texto), copiar la clave pública e instalarla en un servidor (como ssh-copy-id). */
const KeysView = {
  data: { keys: [], usage: {}, files: [] },

  async load() {
    this.data = await api.keys.list();
    return this.data;
  },

  async mount(view) {
    const route = State.route;
    this.sub = h('div', { class: 'sub' });
    this.body = h('div', { class: 'keys-wrap' });
    view.append(
      h('div', { class: 'header' },
        h('div', {}, h('h1', {}, _t('Llavero SSH')), this.sub),
        h('span', { class: 'spacer' }),
        h('button', { class: 'btn', onclick: () => this.pasteDialog() }, icon('copy'), _t('Pegar clave…')),
        h('button', { class: 'btn', onclick: () => this.importFlow() }, icon('upload'), _t('Importar archivo…')),
        h('button', { class: 'btn primary', onclick: () => this.generateDialog() }, icon('plus'), _t('Generar clave'))),
      h('div', { class: 'tab-body' }, this.body));
    this.body.append(h('div', { class: 'empty' }, _t('Cargando…')));
    await this.load().catch((e) => toast(e.message, true));
    if (State.route !== route) return;
    this.render();
  },
  unmount() { FilesView.closeMenu(); },
  update() {},

  refresh: async function () {
    await this.load();
    if (App.current === this) this.render();
  },

  render() {
    const { keys, usage, files } = this.data;
    this.sub.textContent = keys.length
      ? tn(keys.length, _t('{0} clave · cifrada en el Llavero de macOS, nunca sale de este Mac'), _t('{0} claves · cifradas en el Llavero de macOS, nunca salen de este Mac'))
      : _t('Guarda tus claves una vez y úsalas en todos tus servidores');
    const out = [];
    if (!keys.length && !files.length) {
      out.push(h('div', { class: 'term-hub-empty' },
        h('div', { class: 'big' }, icon('key')),
        h('h3', {}, _t('Tu llavero está vacío')),
        h('p', { class: 'muted' }, _t('Importa tu clave (por ejemplo ~/.ssh/id_ed25519) o genera una nueva. Se guarda cifrada y puedes usarla en todos tus servidores; si mueves o borras el archivo, sigue funcionando.')),
        h('div', { class: 'srv-pick' },
          h('button', { class: 'btn', onclick: () => this.importFlow() }, icon('upload'), _t('Importar archivo…')),
          h('button', { class: 'btn primary', onclick: () => this.generateDialog() }, icon('plus'), _t('Generar clave')))));
    }
    if (keys.length) out.push(h('div', { class: 'keys-list' }, ...keys.map((k) => this.card(k, usage[k.id] || []))));
    if (files.length) {
      out.push(h('h3', { class: 'keys-h' }, _t('Claves leídas desde archivos')),
        h('p', { class: 'faint keys-p' }, _t('Estos servidores leen la clave del disco cada vez. Impórtala al llavero para que siga funcionando aunque muevas el archivo (y para la versión de la App Store).')),
        h('div', { class: 'keys-list' }, ...files.map((f) => h('div', { class: 'key-card file' },
          h('div', { class: 'key-ic' }, icon('file')),
          h('div', { class: 'key-main' },
            h('div', { class: 'key-name mono' }, f.path),
            h('div', { class: 'key-users' }, h('span', { class: 'faint' }, _t('Usada por')), ...f.servers.map((s) => this.serverChip(s)))),
          h('div', { class: 'key-actions' },
            h('button', { class: 'btn primary small', onclick: () => this.adopt(f) }, icon('key'), _t('Importar al llavero')))))));
    }
    this.body.replaceChildren(...out);
  },

  // ¿Dónde está disponible? (solo se muestra con más de un perfil)
  scopeChip(k) {
    if (Profiles.list.length < 2) return null;
    if (!k.profiles) return h('span', { class: 'chip muted', title: _t('Disponible en todos los perfiles') }, icon('layers'), _t('Todos los perfiles'));
    const names = k.profiles.map((id) => Profiles.list.find((p) => p.id === id)).filter(Boolean);
    return h('span', { class: 'chip info', title: _t('Solo disponible en: {0}', names.map((p) => p.name).join(', ')) },
      ...names.map((p) => h('span', { class: 'prof-dot', style: { background: profileColor(p) } })),
      names.length === 1 ? _t('Solo {0}', names[0].name) : tn(names.length, '{0} perfil', '{0} perfiles'));
  },

  // Opción «Disponible en» al generar o importar una clave
  scopeField() {
    if (Profiles.list.length < 2) return null;
    return { key: 'scope', label: _t('Disponible en'), type: 'select', value: 'all',
      options: [['all', _t('Todos los perfiles')], ['profile', _t('Solo en este perfil ({0})', Profiles.active?.name || '')]],
      hint: _t('Las claves de un solo perfil no se ven ni se pueden usar desde los demás.') };
  },

  // Elegir en qué perfiles está disponible una clave
  scopeDialog(k) {
    const dlg = h('dialog', { class: 'small-dialog' });
    const err = h('span', { class: 'err' });
    const all = h('input', { type: 'checkbox', checked: !k.profiles, onchange: () => paint() });
    const boxes = Profiles.list.map((p) => ({ p, el: h('input', { type: 'checkbox', checked: !k.profiles || k.profiles.includes(p.id) }) }));
    const list = h('div', { class: 'scope-list' }, ...boxes.map(({ p, el }) => h('label', { class: 'prof-radio' }, el,
      h('span', { class: 'prof-dot', style: { background: profileColor(p) } }), p.name, p.locked ? icon('lock') : null)));
    const paint = () => list.classList.toggle('set-off', all.checked);
    paint();
    const close = () => { dlg.close(); dlg.remove(); };
    dlg.append(h('form', { onsubmit: async (e) => {
      e.preventDefault();
      try {
        await api.keys.setProfiles(k.id, all.checked ? null : boxes.filter((b) => b.el.checked).map((b) => b.p.id));
        close();
        await this.refresh();
        toast(_t('Disponibilidad de «{0}» guardada', k.name));
      } catch (e2) { err.textContent = e2.message; }
    } },
      h('div', { class: 'm-head' }, _t('¿Dónde se puede usar «{0}»?', k.name)),
      h('div', { class: 'm-body' },
        h('label', { class: 'prof-radio' }, all, h('b', {}, _t('Todos los perfiles')), h('span', { class: 'faint' }, _t('(también los que crees después)'))),
        list,
        h('p', { class: 'hint', style: { margin: '10px 0 0' } }, _t('En los demás perfiles la clave no aparece en el llavero ni se puede elegir al configurar un servidor.'))),
      h('div', { class: 'm-foot' }, err, h('span', { class: 'spacer' }),
        h('button', { type: 'button', class: 'btn', onclick: close }, _t('Cancelar')),
        h('button', { type: 'submit', class: 'btn primary' }, _t('Guardar')))));
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
    document.body.append(dlg);
    dlg.showModal();
  },

  // Servidores que usan la clave: los de este perfil se pueden abrir; los de otros solo se nombran.
  userChips(users) {
    const here = users.filter((u) => u.id && server(u.id));
    const other = users.filter((u) => u.name && !server(u.id));
    const hidden = users.filter((u) => !u.name).length;
    return [
      ...here.map((s) => this.serverChip(s)),
      ...other.map((u) => {
        const p = Profiles.list.find((x) => x.id === u.profileId);
        return h('span', { class: 'chip muted', title: _t('En el perfil {0}', p?.name || '') },
          p ? h('span', { class: 'prof-dot', style: { background: profileColor(p) } }) : null, u.name);
      }),
      hidden ? h('span', { class: 'chip muted' }, icon('lock'), tn(hidden, '{0} en un perfil bloqueado', '{0} en perfiles bloqueados')) : null,
    ];
  },

  serverChip(s) {
    return h('button', { class: 'chip clickable', title: _t('Ir al servidor'), onclick: () => App.go({ view: 'server', id: s.id, tab: 'resumen' }) },
      h('span', { class: 'dot ' + (State.status[s.id]?.state || 'connecting') }), s.name);
  },

  card(k, users) {
    const more = h('button', { class: 'btn icon small ghost', title: _t('Más') }, icon('more'));
    FilesView.dropdown(more, () => [
      { icon: 'copy', label: _t('Copiar clave pública'), run: () => this.copyPub(k) },
      { icon: 'copy', label: _t('Copiar huella'), run: () => { navigator.clipboard.writeText(k.fingerprint); toast(_t('Huella copiada')); } },
      '-',
      { icon: 'edit', label: _t('Renombrar…'), run: () => this.rename(k) },
      Profiles.list.length > 1 ? { icon: 'layers', label: _t('Disponible en…'), run: () => this.scopeDialog(k) } : null,
      { icon: 'trash', label: _t('Eliminar…'), danger: true, disabled: users.length > 0, hint: users.length ? _t('en uso') : '', run: () => this.remove(k) },
    ]);
    const install = h('button', { class: 'btn small', title: _t('Añade la clave pública a ~/.ssh/authorized_keys en un servidor (como ssh-copy-id)') }, icon('upload'), _t('Instalar en…'), icon('chevDown'));
    FilesView.dropdown(install, () => [
      { header: _t('Añadir a authorized_keys de') },
      ...State.servers.map((s) => ({
        icon: 'server', label: s.name, hint: (users.some((u) => u.id === s.id) ? _t('ya la usa · ') : '') + `${s.ssh.username}@${s.ssh.host}`,
        disabled: State.status[s.id]?.state !== 'online', run: () => this.install(k, s),
      })),
    ]);
    return h('div', { class: 'key-card' },
      h('div', { class: 'key-ic' }, icon('key')),
      h('div', { class: 'key-main' },
        h('div', { class: 'key-name' }, k.name,
          h('span', { class: 'chip muted' }, k.type.replace(/^ssh-/, '').replace('ecdsa-sha2-nistp256', 'ecdsa').toUpperCase()),
          this.scopeChip(k),
          k.passphrase ? h('span', { class: 'chip info', title: _t('La clave tiene passphrase (guardada cifrada: no hace falta escribirla al conectar)') }, icon('lock'), 'passphrase') : null),
        h('div', { class: 'key-fp mono', title: _t('Huella SHA256') }, k.fingerprint),
        h('div', { class: 'key-users' },
          users.length ? [h('span', { class: 'faint' }, _t('Usada por')), ...this.userChips(users)] : h('span', { class: 'faint' }, _t('Sin usar todavía')),
          h('span', { class: 'faint key-date' }, _t('· añadida {0}', new Date(k.created).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' }))))),
      h('div', { class: 'key-actions' },
        h('button', { class: 'btn small', onclick: () => this.copyPub(k) }, icon('copy'), _t('Clave pública')),
        install, more));
  },

  copyPub(k) {
    navigator.clipboard.writeText(k.publicKey);
    toast(_t('Clave pública copiada: pégala en ~/.ssh/authorized_keys, GitHub, GitLab…'));
  },

  async rename(k) {
    const name = await askText({ title: _t('Renombrar clave'), value: k.name, ok: _t('Renombrar') });
    if (!name || name === k.name) return;
    try { await api.keys.rename(k.id, name); await this.refresh(); } catch (e) { toast(e.message, true); }
  },

  async remove(k) {
    if (!confirm(_t('¿Eliminar la clave «{0}» del llavero?\n\nSi no tienes otra copia del archivo privado, no podrás recuperarla. Los servidores donde está instalada no cambian.', k.name))) return;
    try { await api.keys.remove(k.id); await this.refresh(); toast(_t('Clave eliminada')); } catch (e) { toast(e.message, true); }
  },

  async install(k, s) {
    try {
      const r = await api.keys.install(s.id, k.id);
      await this.offerUse(k, s, r.already ? _t('La clave ya estaba instalada en {0}.', s.name) : _t('Clave instalada en {0} (~/.ssh/authorized_keys).', s.name));
    } catch (e) { toast(e.message, true); }
  },

  // Tras instalarla: ofrecer que el servidor se conecte con ella.
  async offerUse(k, s, msg) {
    const full = server(s.id);
    if (full.ssh.auth === 'key' && full.ssh.keyId === k.id) return toast(msg);
    if (!confirm(_t('{0}\n\n¿Quieres que RaxoShell se conecte a {1} con esta clave a partir de ahora?', msg, s.name))) return toast(msg);
    const copy = JSON.parse(JSON.stringify(full));
    copy.ssh.auth = 'key';
    copy.ssh.keyId = k.id;
    try {
      await api.servers.save(copy);
      await App.refreshServers();
      await this.refresh();
      toast(_t('{0} usa ahora la clave «{1}»', s.name, k.name));
    } catch (e) { toast(e.message, true); }
  },

  async adopt(f) {
    try {
      const r = await api.keys.adoptFile(f.path, {});
      await App.refreshServers();
      await this.refresh();
      toast(r.existed ? _t('Ya estaba en el llavero · {0} servidor(es) la usan ahora desde ahí', r.servers) : _t('Importada · {0} servidor(es) la usan ahora desde el llavero', r.servers));
    } catch (e) {
      if (e.code === 'NEED_PASSPHRASE' || e.code === 'BAD_PASSPHRASE') {
        const pass = await this.askPass(f.path);
        if (!pass) return;
        try {
          const r = await api.keys.adoptFile(f.path, { passphrase: pass });
          await App.refreshServers(); await this.refresh();
          toast(_t('Importada · {0} servidor(es) la usan ahora desde el llavero', r.servers));
        } catch (e2) { toast(e2.message, true); }
      } else toast(e.message, true);
    }
  },

  askPass(name) {
    return new Promise((resolve) => {
      const dlg = h('dialog', { class: 'small-dialog' });
      const pw = h('input', { type: 'password', autocomplete: 'off' });
      const done = (v) => { dlg.close(); dlg.remove(); resolve(v); };
      dlg.append(h('form', { onsubmit: (e) => { e.preventDefault(); done(pw.value); } },
        h('div', { class: 'm-head' }, _t('Passphrase de la clave')),
        h('div', { class: 'm-body' }, h('p', { class: 'muted', style: { marginTop: 0 } }, _t('{0} está protegida con passphrase. Se guardará cifrada para no pedírtela al conectar.', name)), pw),
        h('div', { class: 'm-foot' }, h('span', { class: 'spacer' }),
          h('button', { type: 'button', class: 'btn', onclick: () => done(null) }, _t('Cancelar')),
          h('button', { type: 'submit', class: 'btn primary' }, _t('Continuar')))));
      dlg.addEventListener('cancel', (e) => { e.preventDefault(); done(null); });
      document.body.append(dlg);
      dlg.showModal();
      pw.focus();
    });
  },

  // Diálogo genérico con campos; onOk(values) puede lanzar error (se muestra sin cerrar).
  form({ title, intro, fields, ok, onOk }) {
    return new Promise((resolve) => {
      const dlg = h('dialog', { class: 'small-dialog keys-dialog' });
      const err = h('div', { class: 'err', style: { minHeight: '18px', fontSize: '12px' } });
      const btn = h('button', { type: 'submit', class: 'btn primary' }, ok);
      const els = {};
      const rows = fields.map((f) => {
        els[f.key] = f.type === 'select'
          ? h('select', {}, ...f.options.map(([v, l]) => h('option', { value: v, selected: v === f.value }, l)))
          : f.type === 'textarea'
            ? h('textarea', { rows: 7, class: 'mono', spellcheck: false, placeholder: f.placeholder || '' })
            : h('input', { type: f.type || 'text', value: f.value || '', placeholder: f.placeholder || '', autocomplete: 'off', spellcheck: false });
        const row = h('label', { class: 'kd-row' }, h('span', {}, f.label), els[f.key], f.hint ? h('span', { class: 'faint kd-hint' }, f.hint) : null);
        if (f.hidden) row.style.display = 'none';
        f.row = row;
        return row;
      });
      const done = (v) => { dlg.close(); dlg.remove(); resolve(v); };
      dlg.append(h('form', {
        onsubmit: async (e) => {
          e.preventDefault();
          btn.disabled = true;
          err.textContent = '';
          const vals = Object.fromEntries(Object.entries(els).map(([k, el]) => [k, el.value]));
          try {
            done(await onOk(vals, { fields, err }));
          } catch (e2) {
            err.textContent = e2.message;
            if (e2.code === 'NEED_PASSPHRASE' || e2.code === 'BAD_PASSPHRASE') {
              const f = fields.find((x) => x.key === 'passphrase');
              if (f) { f.row.style.display = ''; els.passphrase.focus(); }
            }
          } finally { btn.disabled = false; }
        },
      },
        h('div', { class: 'm-head' }, title),
        h('div', { class: 'm-body' }, intro ? h('p', { class: 'muted', style: { marginTop: 0 } }, intro) : null, ...rows, err),
        h('div', { class: 'm-foot' }, h('span', { class: 'spacer' }),
          h('button', { type: 'button', class: 'btn', onclick: () => done(null) }, _t('Cancelar')), btn)));
      dlg.addEventListener('cancel', (e) => { e.preventDefault(); done(null); });
      document.body.append(dlg);
      dlg.showModal();
      Object.values(els)[0].focus();
    });
  },

  // Devuelven el id de la clave añadida (o null), para usarlas también desde el formulario del servidor.
  async generateDialog() {
    const r = await this.form({
      title: _t('Generar clave SSH'),
      intro: _t('Se crea aquí mismo y se guarda cifrada. Luego puedes instalarla en tus servidores con un clic.'),
      ok: _t('Generar'),
      fields: [
        { key: 'name', label: _t('Nombre'), value: _t('Mi clave'), placeholder: _t('Producción, personal…') },
        { key: 'type', label: _t('Tipo'), type: 'select', value: 'ed25519', options: [['ed25519', _t('Ed25519 (recomendada)')], ['rsa', _t('RSA 4096 (servidores antiguos)')], ['ecdsa', 'ECDSA P-256']] },
        { key: 'passphrase', label: _t('Passphrase (opcional)'), type: 'password', hint: _t('Cifra también el archivo de la clave si alguna vez la exportas. RaxoShell la guarda para no pedírtela.') },
        this.scopeField(),
      ].filter(Boolean),
      onOk: (v) => api.keys.generate({ name: v.name, type: v.type, passphrase: v.passphrase, scope: v.scope }),
    });
    if (!r) return null;
    await this.refresh();
    toast(_t('Clave generada · usa «Instalar en…» para añadirla a un servidor'));
    return r.id;
  },

  async importFlow() {
    let staged;
    try { staged = await api.keys.pickFile(); } catch (e) { toast(e.message, true); return null; }
    if (!staged) return null;
    const r = await this.form({
      title: _t('Importar clave'),
      intro: _t('{0} · se guardará cifrada en el Llavero de macOS.', staged.name),
      ok: _t('Importar'),
      fields: [
        { key: 'name', label: _t('Nombre'), value: staged.suggested },
        { key: 'passphrase', label: _t('Passphrase'), type: 'password', hidden: !staged.encrypted, hint: _t('La clave está protegida: escribe su passphrase (se guarda cifrada).') },
        this.scopeField(),
      ].filter(Boolean),
      onOk: (v) => api.keys.importStaged(staged.token, { name: v.name, passphrase: v.passphrase, scope: v.scope }),
    });
    if (!r) return null;
    await this.refresh();
    toast(r.existed ? _t('Esa clave ya estaba en el llavero') : _t('Clave importada'));
    return r.id;
  },

  async pasteDialog() {
    const r = await this.form({
      title: _t('Pegar clave privada'),
      intro: 'Pega el contenido completo de la clave privada (desde -----BEGIN … hasta -----END …).',
      ok: _t('Guardar'),
      fields: [
        { key: 'text', label: _t('Clave privada'), type: 'textarea', placeholder: '-----BEGIN OPENSSH PRIVATE KEY-----' },
        { key: 'name', label: _t('Nombre'), value: '' },
        { key: 'passphrase', label: _t('Passphrase'), type: 'password', hidden: true },
        this.scopeField(),
      ].filter(Boolean),
      onOk: (v) => api.keys.importText(v.text, { name: v.name, passphrase: v.passphrase, scope: v.scope }),
    });
    if (!r) return null;
    await this.refresh();
    toast(r.existed ? _t('Esa clave ya estaba en el llavero') : _t('Clave guardada'));
    return r.id;
  },
};
