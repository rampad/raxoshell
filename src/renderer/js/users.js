/* Seguridad → Usuarios: cuentas del servidor, administradores (sudo), grupos y claves SSH autorizadas.
   Los cambios se hacen con sudo y con protecciones para no dejarte sin acceso. */
const UsersView = {
  ctxs: {},
  ctx(id) {
    if (!this.ctxs[id]) this.ctxs[id] = { id, data: null, loading: null, error: null, system: false };
    return this.ctxs[id];
  },

  mount(el, id) {
    this.el = el;
    this.id = id;
    const c = this.ctx(id);
    if (c.data) this.render(id); else el.replaceChildren(h('div', { class: 'empty' }, _t('Leyendo usuarios…')));
    this.load(id);
  },

  async load(id, strict = false) {
    const c = this.ctx(id);
    if (c.loading) return c.loading;
    c.loading = (strict ? Sudo.run(id, () => api.users.list(id)) : api.users.list(id))
      .then((d) => { c.data = d; c.error = null; })
      .catch((e) => { if (e.code !== 'CANCELLED') c.error = e.message; })
      .finally(() => { c.loading = null; if (this.id === id && this.el?.isConnected) this.render(id); });
    return c.loading;
  },

  // Ejecuta un cambio (pide sudo si hace falta) y vuelve a leer
  async act(id, action, params, okMsg) {
    try {
      await Sudo.run(id, () => api.users.action(id, action, params));
      if (okMsg) toast(okMsg);
      await this.load(id);
      return true;
    } catch (e) {
      if (e.code !== 'CANCELLED') toast(e.message, true);
      return false;
    }
  },

  render(id) {
    const c = this.ctx(id);
    const d = c.data;
    if (!this.el) return;
    if (!d) { this.el.replaceChildren(h('div', { class: 'empty err' }, c.error || _t('Cargando…'))); return; }
    const humans = d.users.filter((u) => u.human).sort((a, b) => (b.me - a.me) || (a.uid === 0) - (b.uid === 0) || a.name.localeCompare(b.name));
    const system = d.users.filter((u) => !u.human);
    fill(this.el,
      h('div', { class: 'us-bar' },
        h('button', { class: 'btn primary', onclick: () => this.newUser(id) }, icon('plus'), _t('Nuevo usuario…')),
        h('button', { class: 'btn', onclick: () => this.newGroup(id) }, icon('layers'), _t('Nuevo grupo…')),
        h('span', { class: 'spacer' }),
        !d.privileged ? h('button', { class: 'btn', title: _t('Sin sudo no se ven las claves ni el estado de las demás cuentas'), onclick: () => this.load(id, true) }, icon('lock'), _t('Ver con sudo')) : null,
        h('label', { class: 'prof-radio us-sys' }, h('input', { type: 'checkbox', checked: c.system, onchange: (e) => { c.system = e.target.checked; this.render(id); } }), _t('Cuentas del sistema ({0})', system.length)),
        h('button', { class: 'btn icon', title: _t('Actualizar'), onclick: () => this.load(id) }, icon('refresh'))),
      h('div', { class: 'us-list' }, ...humans.map((u) => this.card(id, u, d))),
      c.system ? h('table', { class: 'data ops-table us-system' },
        h('thead', {}, h('tr', {}, h('th', {}, _t('Cuenta')), h('th', {}, 'UID'), h('th', {}, _t('Shell')), h('th', {}, _t('Carpeta')), h('th', {}, _t('Descripción')))),
        h('tbody', {}, ...system.map((u) => h('tr', {}, h('td', { class: 'mono' }, u.name), h('td', { class: 'faint' }, u.uid), h('td', { class: 'mono faint' }, u.shell), h('td', { class: 'mono faint' }, u.home), h('td', { class: 'faint' }, u.fullName))))) : null,
      h('p', { class: 'faint sec-note' }, _t('Los cambios se hacen con sudo. RaxoShell no te deja borrar, bloquear ni quitar el sudo al usuario con el que estás conectado ({0}), para que no te quedes fuera.', d.login)));
  },

  card(id, u, d) {
    const locked = u.locked === true;
    const rel = (t) => (t ? timeAgo(t) : null);
    const badges = [
      u.me ? h('span', { class: 'chip info' }, _t('tú')) : null,
      u.uid === 0 ? h('span', { class: 'chip warn' }, 'root') : u.admin ? h('span', { class: 'chip warn', title: _t('Puede usar sudo') }, icon('lock'), _t('administrador')) : null,
      locked ? h('span', { class: 'chip bad' }, _t('bloqueado')) : null,
      u.password === false && !locked ? h('span', { class: 'chip muted', title: _t('Sin contraseña: solo puede entrar con clave SSH') }, _t('solo clave')) : null,
      u.mustChange ? h('span', { class: 'chip warn', title: _t('Hasta que la cambie no puede entrar de forma no interactiva (scripts, deploy), ni siquiera con clave') }, _t('debe cambiar la contraseña')) : null,
    ];
    const keysBtn = u.keys === null
      ? h('span', { class: 'faint', title: _t('Hace falta sudo para leer sus claves') }, _t('claves: sin permiso'))
      : h('button', { class: 'btn small', onclick: () => this.keysDialog(id, u) }, icon('key'), tn(u.keys.length, '{0} clave SSH', '{0} claves SSH'));
    const more = h('button', { class: 'btn icon small ghost', title: _t('Más') }, icon('more'));
    FilesView.dropdown(more, () => this.menu(id, u, d));
    return h('div', { class: 'us-card' + (locked ? ' locked' : '') + (u.me ? ' me' : '') },
      h('div', { class: 'us-avatar' }, (u.name[0] || '?').toUpperCase()),
      h('div', { class: 'us-main' },
        h('div', { class: 'us-name' }, h('b', {}, u.name), u.fullName && u.fullName !== u.name ? h('span', { class: 'faint' }, u.fullName) : null, ...badges),
        h('div', { class: 'us-meta faint' },
          `UID ${u.uid} · ${u.shell} · ${u.home}`,
          u.last ? ` · ${_t('último acceso {0}', rel(u.last.at))}${u.last.from && u.last.from !== '0.0.0.0' ? ' ' + _t('desde {0}', u.last.from) : ''}` : ' · ' + _t('sin accesos registrados')),
        h('div', { class: 'us-groups' }, ...u.groups.map((g) => h('span', { class: 'chip muted' }, g)))),
      h('div', { class: 'us-acts' }, keysBtn, more));
  },

  menu(id, u, d) {
    const locked = u.locked === true;
    const guarded = u.me || u.uid === 0;
    return [
      { header: u.name },
      { icon: 'key', label: _t('Claves SSH…'), disabled: u.keys === null, run: () => this.keysDialog(id, u) },
      { icon: 'layers', label: _t('Grupos…'), run: () => this.groupsDialog(id, u) },
      u.uid !== 0 ? (u.admin
        ? { icon: 'lock', label: _t('Quitar permisos de administrador'), disabled: u.me, hint: u.me ? _t('eres tú') : '', run: () => confirm(_t('¿Quitar a {0} los permisos de administrador (sudo)?', u.name)) && this.act(id, 'admin', { name: u.name, on: false }, _t('{0} ya no es administrador', u.name)) }
        : { icon: 'lock', label: _t('Hacer administrador (sudo)'), run: () => confirm(_t('¿Dar a {0} permisos de administrador? Podrá hacer cualquier cosa en el servidor con sudo.', u.name)) && this.act(id, 'admin', { name: u.name, on: true }, _t('{0} ahora es administrador', u.name)) }) : null,
      '-',
      { icon: 'edit', label: _t('Cambiar contraseña…'), run: () => this.passwordDialog(id, u) },
      { icon: 'refresh', label: _t('Pedir nueva contraseña en el próximo acceso'), disabled: u.password === false || u.me, run: () => this.act(id, 'forceChange', { name: u.name }, _t('{0} tendrá que cambiar la contraseña al entrar', u.name)) },
      { icon: 'terminal', label: _t('Cambiar shell…'), run: () => this.shellMenu(id, u, d) },
      '-',
      locked
        ? { icon: 'check', label: _t('Desbloquear la cuenta'), run: () => this.act(id, 'unlock', { name: u.name }, _t('{0} desbloqueado', u.name)) }
        : { icon: 'x', label: _t('Bloquear la cuenta…'), disabled: guarded, hint: guarded ? (u.me ? _t('eres tú') : 'root') : '', run: () => confirm(_t('¿Bloquear a {0}? No podrá entrar ni con contraseña ni con clave SSH hasta que lo desbloquees. Sus archivos no se tocan.', u.name)) && this.act(id, 'lock', { name: u.name }, _t('{0} bloqueado', u.name)) },
      { icon: 'trash', label: _t('Borrar el usuario…'), danger: true, disabled: guarded, hint: guarded ? (u.me ? _t('eres tú') : 'root') : '', run: () => this.deleteDialog(id, u) },
    ];
  },

  shellMenu(id, u, d) {
    const shells = [...new Set([...d.shells, '/usr/sbin/nologin'])];
    const pick = h('select', {}, ...shells.map((s) => h('option', { value: s, selected: s === u.shell }, s === '/usr/sbin/nologin' ? _t('{0} (sin acceso a terminal)', s) : s)));
    this.smallForm(_t('Shell de {0}', u.name), [pick], _t('Cambiar'), () => this.act(id, 'shell', { name: u.name, shell: pick.value }, _t('Shell cambiada')));
  },

  smallForm(title, fields, ok, onOk, note) {
    const dlg = h('dialog', { class: 'small-dialog' });
    const err = h('span', { class: 'err' });
    const close = () => { dlg.close(); dlg.remove(); };
    dlg.append(h('form', { onsubmit: async (e) => {
      e.preventDefault();
      err.textContent = '';
      try { const r = await onOk(); if (r !== false) close(); } catch (e2) { err.textContent = e2.message; }
    } },
      h('div', { class: 'm-head' }, title),
      h('div', { class: 'm-body us-form' }, note ? h('p', { class: 'muted', style: { marginTop: 0 } }, note) : null, ...fields),
      h('div', { class: 'm-foot' }, err, h('span', { class: 'spacer' }),
        h('button', { type: 'button', class: 'btn', onclick: close }, _t('Cancelar')),
        h('button', { type: 'submit', class: 'btn primary' }, ok))));
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
    document.body.append(dlg);
    dlg.showModal();
    dlg.querySelector('input, select, textarea')?.focus();
    return { dlg, err };
  },

  // Selector de clave pública: del llavero de RaxoShell o pegada
  async keyPicker() {
    const kc = await KeysView.load().catch(() => ({ keys: [] }));
    const sel = h('select', {}, h('option', { value: '' }, kc.keys.length ? _t('— Una clave de tu llavero —') : _t('Tu llavero está vacío')),
      ...kc.keys.map((k) => h('option', { value: k.publicKey }, `${k.name} · ${k.type.replace(/^ssh-/, '')}`)));
    const ta = h('textarea', { class: 'mono', rows: 3, spellcheck: false, placeholder: 'ssh-ed25519 AAAA… usuario@equipo' });
    sel.onchange = () => { if (sel.value) ta.value = sel.value; };
    return { el: h('div', { class: 'us-keypick' }, sel, h('div', { class: 'faint', style: { fontSize: '11.5px', margin: '6px 0 4px' } }, _t('o pega la clave pública (el contenido del archivo .pub):')), ta), value: () => ta.value.trim() };
  },

  async newUser(id) {
    const d = this.ctx(id).data;
    const name = h('input', { type: 'text', placeholder: _t('ana, deploy, backup…'), spellcheck: false, autocomplete: 'off' });
    const full = h('input', { type: 'text', placeholder: _t('Nombre completo (opcional)') });
    const pw1 = h('input', { type: 'password', placeholder: _t('Contraseña (opcional si usará clave SSH)'), autocomplete: 'new-password' });
    const pw2 = h('input', { type: 'password', placeholder: _t('Repite la contraseña'), autocomplete: 'new-password' });
    const force = h('input', { type: 'checkbox', checked: false });
    const admin = h('input', { type: 'checkbox' });
    const shell = h('select', {}, ...[...new Set(['/bin/bash', ...(d?.shells || [])])].map((s) => h('option', { value: s }, s)));
    const kp = await this.keyPicker();
    const lbl = (t, el) => h('label', { class: 'kd-row' }, h('span', {}, t), el);
    this.smallForm(_t('Nuevo usuario en {0}', server(id).name), [
      h('div', { class: 'us-grid' }, lbl(_t('Usuario'), name), lbl(_t('Shell'), shell)),
      lbl(_t('Nombre'), full),
      h('div', { class: 'us-grid' }, pw1, pw2),
      h('label', { class: 'prof-radio' }, force, h('span', {}, _t('Pedir que cambie la contraseña al entrar por primera vez'),
        h('div', { class: 'faint', style: { fontSize: '11.5px' } }, _t('Hasta que la cambie no podrá entrar de forma automática (scripts, deploy), ni siquiera con clave.')))),
      h('label', { class: 'prof-radio' }, admin, _t('Administrador (puede usar sudo)')),
      lbl(_t('Clave SSH para entrar (recomendado)'), kp.el),
    ], _t('Crear usuario'), async () => {
      const n = name.value.trim();
      if (!/^[a-z_][a-z0-9_-]{0,31}$/.test(n)) throw new Error(_t('Usuario no válido: minúsculas, números, - y _, empezando por letra'));
      if (d?.users.some((u) => u.name === n)) throw new Error(_t('Ya existe el usuario {0}', n));
      if (pw1.value !== pw2.value) throw new Error(_t('Las contraseñas no coinciden'));
      if (pw1.value && pw1.value.length < 6) throw new Error(_t('La contraseña es demasiado corta'));
      if (!pw1.value && !kp.value()) throw new Error(_t('Pon una contraseña o una clave SSH; si no, no podrá entrar'));
      if (admin.checked && !confirm(_t('{0} será administrador: podrá hacer cualquier cosa en el servidor. ¿Continuar?', n))) return false;
      await Sudo.run(id, () => api.users.action(id, 'create', { name: n, fullName: full.value, shell: shell.value, admin: admin.checked, password: pw1.value, forceChange: force.checked, key: kp.value() }));
      toast(_t('Usuario {0} creado', n));
      this.load(id);
    }, _t('Se crea con su carpeta en /home. Para entrar por SSH lo más seguro es darle una clave.'));
  },

  newGroup(id) {
    const name = h('input', { type: 'text', placeholder: _t('desarrollo, deploy…'), spellcheck: false });
    this.smallForm(_t('Nuevo grupo'), [name], _t('Crear grupo'), async () => {
      await Sudo.run(id, () => api.users.action(id, 'createGroup', { group: name.value.trim() }));
      toast(_t('Grupo {0} creado', name.value.trim()));
      this.load(id);
    });
  },

  passwordDialog(id, u) {
    const pw1 = h('input', { type: 'password', placeholder: _t('Nueva contraseña'), autocomplete: 'new-password' });
    const pw2 = h('input', { type: 'password', placeholder: _t('Repite la contraseña'), autocomplete: 'new-password' });
    const force = h('input', { type: 'checkbox', checked: false, disabled: u.me });
    this.smallForm(_t('Contraseña de {0}', u.name), [pw1, pw2, h('label', { class: 'prof-radio' }, force, h('span', {}, _t('Que la cambie en su próximo acceso'),
      h('div', { class: 'faint', style: { fontSize: '11.5px' } }, _t('Mientras no la cambie, tampoco podrá entrar por scripts con clave.'))))], _t('Cambiar contraseña'), async () => {
      if (pw1.value !== pw2.value) throw new Error(_t('Las contraseñas no coinciden'));
      await Sudo.run(id, () => api.users.action(id, 'password', { name: u.name, password: pw1.value, forceChange: force.checked }));
      toast(_t('Contraseña de {0} cambiada', u.name));
      this.load(id);
    });
  },

  deleteDialog(id, u) {
    const home = h('input', { type: 'checkbox' });
    const typed = h('input', { type: 'text', placeholder: u.name, spellcheck: false, autocomplete: 'off' });
    this.smallForm(_t('Borrar el usuario {0}', u.name), [
      h('label', { class: 'prof-radio' }, home, _t('Borrar también su carpeta {0} y todo su contenido', u.home)),
      h('label', { class: 'kd-row' }, h('span', {}, _t('Escribe «{0}» para confirmar', u.name)), typed),
    ], _t('Borrar usuario'), async () => {
      if (typed.value.trim() !== u.name) throw new Error(_t('El nombre no coincide'));
      await Sudo.run(id, () => api.users.action(id, 'delete', { name: u.name, removeHome: home.checked }));
      toast(_t('Usuario {0} borrado', u.name));
      this.load(id);
    }, _t('Se cierran sus procesos y sesiones abiertas. No se puede deshacer.'));
  },

  groupsDialog(id, u) {
    const d = this.ctx(id).data;
    const all = [...new Set([...d.groups.map((g) => g.name), ...u.groups])].sort();
    const primary = u.groups[0];
    const boxes = all.map((g) => ({ g, el: h('input', { type: 'checkbox', checked: u.groups.includes(g), disabled: g === primary || (u.me && ['sudo', 'admin', 'wheel'].includes(g) && u.groups.includes(g)) }) }));
    const desc = { sudo: _t('administradores'), admin: _t('administradores'), wheel: _t('administradores'), docker: _t('puede usar Docker sin sudo (equivale a root)'), adm: _t('puede leer los logs del sistema'), 'systemd-journal': _t('puede leer el journal'), 'www-data': _t('archivos del servidor web') };
    this.smallForm(_t('Grupos de {0}', u.name), [h('div', { class: 'us-gl' }, ...boxes.map(({ g, el }) => h('label', { class: 'prof-radio' }, el, h('span', {}, h('b', {}, g), g === primary ? h('span', { class: 'faint' }, ' · ' + _t('grupo principal')) : desc[g] ? h('span', { class: 'faint' }, ' · ' + desc[g]) : null))))],
    _t('Guardar'), async () => {
      const add = boxes.filter((b) => b.el.checked && !u.groups.includes(b.g)).map((b) => b.g);
      const remove = boxes.filter((b) => !b.el.checked && u.groups.includes(b.g)).map((b) => b.g);
      if (!add.length && !remove.length) return true;
      if (add.some((g) => ['sudo', 'admin', 'wheel', 'docker'].includes(g)) && !confirm(_t('Vas a dar permisos de administración a {0} ({1}). ¿Continuar?', u.name, add.filter((g) => ['sudo', 'admin', 'wheel', 'docker'].includes(g)).join(', ')))) return false;
      await Sudo.run(id, () => api.users.action(id, 'groups', { name: u.name, add, remove }));
      toast(_t('Grupos de {0} actualizados', u.name));
      this.load(id);
    }, _t('Los cambios de grupo se aplican en su próxima sesión.'));
  },

  async keysDialog(id, u) {
    const dlg = h('dialog', { class: 'small-dialog us-keys' });
    const listEl = h('div', { class: 'us-klist' });
    const close = () => { dlg.close(); dlg.remove(); };
    const kp = await this.keyPicker();
    const mine = new Set(((await KeysView.load().catch(() => ({ keys: [] }))).keys || []).map((k) => k.fingerprint));
    const paint = () => {
      const cur = this.ctx(id).data.users.find((x) => x.name === u.name) || u;
      listEl.replaceChildren(...((cur.keys || []).length ? cur.keys.map((k) => h('div', { class: 'us-key' },
        icon('key'),
        h('div', { class: 'us-kmain' },
          h('div', {}, h('b', {}, k.comment || _t('(sin comentario)')), h('span', { class: 'chip muted' }, k.type), mine.has(k.fingerprint) ? h('span', { class: 'chip info' }, _t('está en tu llavero')) : null),
          h('div', { class: 'mono faint us-fp' }, k.fingerprint), k.options ? h('div', { class: 'mono faint us-fp' }, _t('opciones: {0}', k.options)) : null),
        h('button', { class: 'btn icon small ghost danger', title: _t('Quitar esta clave'), onclick: async () => {
          const last = cur.keys.length === 1 && cur.password === false;
          if (!confirm(_t('¿Quitar la clave «{0}» de {1}?', k.comment || k.fingerprint, u.name) + (cur.me ? '\n\n' + _t('¡Ojo! Es tu usuario: si es la clave con la que entras, RaxoShell dejará de poder conectar.') : last ? '\n\n' + _t('Es su única forma de entrar.') : ''))) return;
          if (await this.act(id, 'removeKey', { name: u.name, key: k.line }, _t('Clave quitada'))) paint();
        } }, icon('trash'))))
        : [h('p', { class: 'faint' }, _t('No tiene claves autorizadas.'))]));
    };
    paint();
    dlg.append(h('div', { class: 'm-head' }, _t('Claves SSH de {0}', u.name), h('span', { class: 'spacer' }), h('button', { class: 'btn icon small ghost', onclick: close }, icon('x'))),
      h('div', { class: 'm-body' },
        h('p', { class: 'muted', style: { marginTop: 0 } }, _t('Quien tenga la clave privada de una de estas claves puede entrar como {0}. Se guardan en {1}/.ssh/authorized_keys.', u.name, u.home)),
        listEl,
        h('div', { class: 'us-add' }, h('div', { class: 'sc-gtitle' }, _t('Añadir una clave')), kp.el,
          h('button', { class: 'btn primary', style: { marginTop: '8px' }, onclick: async () => {
            if (!kp.value()) return toast(_t('Elige o pega una clave pública'), true);
            if (await this.act(id, 'addKey', { name: u.name, key: kp.value() }, _t('Clave añadida a {0}', u.name))) { paint(); }
          } }, icon('plus'), _t('Autorizar clave')))));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    dlg.showModal();
  },
};
