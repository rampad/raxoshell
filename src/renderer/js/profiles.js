/* Perfiles: cada uno con su propia lista de servidores (p. ej. «Trabajo» y «Personal»).
   El llavero SSH, los ajustes y las alertas son comunes. Al cambiar de perfil se recarga la ventana. */
const PROFILE_COLORS = {
  blue: '#5b8cff', green: '#3ecf8e', purple: '#b07cff', orange: '#f59e42',
  pink: '#f472b6', cyan: '#38bdf8', yellow: '#e3b324', red: '#f2545b',
};
const profileColor = (p) => PROFILE_COLORS[p?.color] || PROFILE_COLORS.blue;

const Profiles = {
  list: [],
  activeId: null,

  get active() { return this.list.find((p) => p.active) || this.list[0]; },

  async init() {
    this.set(await api.profiles.list().catch(() => []));
    api.profiles.onChange((list) => {
      const before = this.activeId;
      const wasLocked = !!this.active?.locked;
      this.set(list);
      // se cambió de perfil (desde aquí, el widget o el menú del icono) o se bloqueó/desbloqueó: recargar
      if ((before && this.activeId !== before) || wasLocked !== !!this.active?.locked) this.reloadInto();
      else if (App.current === SettingsView) SettingsView.renderProfiles?.();
    });
    // ⌥⌘1 … ⌥⌘9: cambiar de perfil · ⇧⌘L: bloquear el perfil activo (si tiene PIN)
    window.addEventListener('keydown', (e) => {
      if (Keys.is(e, 'lockProfile') && this.active?.hasPin && !this.active.locked) { e.preventDefault(); this.lock(); return; }
      const n = Keys.digit(e, 'profiles');
      if (!n || !this.list[n - 1]) return;
      e.preventDefault();
      this.switchTo(this.list[n - 1].id);
    });
  },

  set(list) {
    this.list = list || [];
    this.activeId = this.active?.id || null;
    this.renderSwitcher();
  },

  // Botón de la barra lateral: punto de color + nombre del perfil activo
  renderSwitcher() {
    const btn = document.getElementById('profile-switch');
    if (!btn) return;
    const p = this.active;
    btn.replaceChildren(
      h('span', { class: 'prof-dot', style: { background: profileColor(p) } }),
      h('span', { class: 'prof-name' }, p?.name || _t('Perfil')),
      icon('chevDown'));
    btn.title = _t('Perfil: {0} · cambiar de perfil ({1})', p?.name || '', Keys.label('profiles'));
    if (!btn.dataset.wired) {
      btn.dataset.wired = '1';
      FilesView.dropdown(btn, () => this.menuItems());
    }
  },

  menuItems() {
    const a = this.active;
    return [
      { header: _t('Perfiles') },
      ...this.list.map((p, i) => ({
        check: p.active, label: h('span', { class: 'prof-item' }, h('span', { class: 'prof-dot', style: { background: profileColor(p) } }), p.name,
          p.hasPin ? h('span', { class: 'prof-lock' + (p.locked ? ' on' : ''), title: p.locked ? _t('Bloqueado con PIN') : _t('Protegido con PIN') }, icon('lock')) : null,
          h('span', { class: 'faint' }, String(p.count))),
        hint: i < 9 ? Keys.label('profiles', i + 1) : null, run: () => this.switchTo(p.id),
      })),
      '-',
      a?.hasPin && !a.locked ? { icon: 'lock', label: _t('Bloquear «{0}»', a.name), hint: Keys.label('lockProfile'), run: () => this.lock() } : null,
      { icon: 'plus', label: _t('Nuevo perfil…'), run: () => this.edit() },
      { icon: 'settings', label: _t('Gestionar perfiles…'), run: () => App.go({ view: 'settings', section: 'profiles' }) },
    ];
  },

  async switchTo(id) {
    if (id === this.activeId) return;
    const p = this.list.find((x) => x.id === id);
    // perfil con PIN: pedirlo antes de cambiar
    if (p?.locked && !(await this.askPin(p))) return;
    const open = Terms.sessions.length + LogHub.streams.filter((s) => s.status === 'live').length;
    if (open && !confirm(_t('Al cambiar al perfil «{0}» se cerrarán las {1} terminales o logs abiertos. ¿Continuar?', p?.name || '', open))) return;
    try { await api.profiles.switchTo(id); } catch (e) { toast(e.message, true); }
    // el aviso profiles:change recarga la ventana
  },

  // Recarga la ventana con el nuevo perfil y vuelve a la misma pantalla (si no era de un servidor concreto).
  reloadInto() {
    const r = State.route || {};
    const keep = ['overview', 'terminals', 'logs', 'snippets', 'tunnels', 'desktops', 'backups', 'keys', 'settings', 'feedback'].includes(r.view) ? { view: r.view, section: r.section } : { view: 'overview' };
    try { sessionStorage.setItem('profile.switched', JSON.stringify({ route: keep, name: this.active?.name })); } catch { /* sin almacenamiento */ }
    location.reload();
  },

  // Tras recargar por un cambio de perfil: pantalla a la que volver (o null).
  takeSwitched() {
    try {
      const v = JSON.parse(sessionStorage.getItem('profile.switched') || 'null');
      sessionStorage.removeItem('profile.switched');
      return v;
    } catch { return null; }
  },

  // Crear o renombrar un perfil (nombre + color)
  async edit(p = null) {
    if (p && !(await this.ensureUnlocked(p))) return null;
    return new Promise((resolve) => {
      const used = new Set(this.list.map((x) => x.color));
      let color = p?.color || Object.keys(PROFILE_COLORS).find((c) => !used.has(c)) || 'blue';
      const dlg = h('dialog', { class: 'small-dialog' });
      const input = h('input', { type: 'text', value: p?.name || '', placeholder: _t('Trabajo, Personal, Cliente X…'), spellcheck: false, maxlength: 40 });
      const err = h('span', { class: 'err' });
      const swatches = h('div', { class: 'prof-colors' });
      const paint = () => swatches.replaceChildren(...Object.entries(PROFILE_COLORS).map(([k, v]) =>
        h('button', { type: 'button', class: 'prof-color' + (k === color ? ' on' : ''), style: { background: v }, title: k, onclick: () => { color = k; paint(); } })));
      paint();
      const done = (v) => { dlg.close(); dlg.remove(); resolve(v); };
      dlg.append(h('form', { onsubmit: async (e) => {
        e.preventDefault();
        try {
          const id = await api.profiles.save({ id: p?.id, name: input.value, color });
          done(id);
          if (!p) {
            // perfil nuevo: preguntar si cambiar ya a él
            if (confirm(_t('Perfil «{0}» creado. ¿Cambiar a él ahora para añadirle servidores?', input.value.trim()))) this.switchTo(id);
          }
        } catch (e2) { err.textContent = e2.message; }
      } },
        h('div', { class: 'm-head' }, p ? _t('Editar perfil') : _t('Nuevo perfil')),
        h('div', { class: 'm-body' },
          h('label', { class: 'prof-field' }, _t('Nombre'), input),
          h('div', { class: 'prof-field' }, _t('Color'), swatches),
          p ? null : h('p', { class: 'hint', style: { margin: '10px 0 0' } }, _t('Cada perfil tiene sus propios servidores. El llavero SSH y los ajustes son comunes a todos.'))),
        h('div', { class: 'm-foot' }, err, h('span', { class: 'spacer' }),
          h('button', { type: 'button', class: 'btn', onclick: () => done(null) }, _t('Cancelar')),
          h('button', { type: 'submit', class: 'btn primary' }, p ? _t('Guardar') : _t('Crear perfil')))));
      dlg.addEventListener('cancel', (e) => { e.preventDefault(); done(null); });
      document.body.append(dlg);
      dlg.showModal();
      input.focus();
      input.select();
    });
  },

  // Borrar un perfil: sus servidores se mueven a otro o se borran con él.
  async remove(p) {
    if (!(await this.ensureUnlocked(p))) return null;
    p = this.list.find((x) => x.id === p.id) || p;
    return new Promise((resolve) => {
      const others = this.list.filter((x) => x.id !== p.id);
      const dlg = h('dialog', { class: 'small-dialog' });
      const err = h('span', { class: 'err' });
      const n = p.count;
      const target = h('select', {}, ...others.map((x) => h('option', { value: x.id }, x.name)));
      const mode = { v: 'move' };
      const radio = (v, label, extra) => h('label', { class: 'prof-radio' },
        h('input', { type: 'radio', name: 'pmode', checked: mode.v === v, onchange: () => { mode.v = v; } }), h('span', {}, label), extra);
      const done = (v) => { dlg.close(); dlg.remove(); resolve(v); };
      dlg.append(h('form', { onsubmit: async (e) => {
        e.preventDefault();
        if (n && mode.v === 'delete' && !confirm(tn(n, '¿Borrar también el servidor de «{1}»? Se pierde su configuración e historial.', '¿Borrar también los {0} servidores de «{1}»? Se pierde su configuración e historial.', p.name))) return;
        try {
          const r = await api.profiles.remove(p.id, n && mode.v === 'move' ? target.value : null);
          done(r);
          toast(_t('Perfil «{0}» borrado', p.name));
        } catch (e2) { err.textContent = e2.message; }
      } },
        h('div', { class: 'm-head' }, _t('Borrar el perfil «{0}»', p.name)),
        h('div', { class: 'm-body' }, n
          ? [h('p', { class: 'muted', style: { marginTop: 0 } }, tn(n, 'Tiene {0} servidor. ¿Qué hacemos con él?', 'Tiene {0} servidores. ¿Qué hacemos con ellos?')),
            radio('move', _t('Moverlos al perfil'), target),
            radio('delete', _t('Borrarlos también'))]
          : h('p', { class: 'muted', style: { margin: 0 } }, _t('El perfil no tiene servidores.'))),
        h('div', { class: 'm-foot' }, err, h('span', { class: 'spacer' }),
          h('button', { type: 'button', class: 'btn', onclick: () => done(null) }, _t('Cancelar')),
          h('button', { type: 'submit', class: 'btn danger' }, _t('Borrar perfil')))));
      dlg.addEventListener('cancel', (e) => { e.preventDefault(); done(null); });
      document.body.append(dlg);
      dlg.showModal();
    });
  },

  // Menú de un servidor en Ajustes → Perfiles: moverlo o copiarlo a otro perfil
  serverMenu(btn, srv, from) {
    const others = this.list.filter((x) => x.id !== from.id);
    const r = btn.getBoundingClientRect();
    FilesView.openMenu([
      { header: _t('Mover a') },
      ...others.map((x) => ({ icon: 'arrowUp', label: x.name, run: async () => {
        try { await api.profiles.moveServer(srv.id, x.id); toast(_t('«{0}» movido a {1}', srv.name, x.name)); if (from.active) App.refreshServers(); } catch (e) { toast(e.message, true); }
      } })),
      '-',
      { header: _t('Copiar a') },
      ...others.map((x) => ({ icon: 'copy', label: x.name, run: async () => {
        try { await api.profiles.copyServer(srv.id, x.id); toast(_t('«{0}» copiado a {1}', srv.name, x.name)); if (x.active) App.refreshServers(); } catch (e) { toast(e.message, true); }
      } })),
    ], r.left, r.bottom + 6, { anchor: btn });
  },

  // Ajustes → Perfiles
  settingsSection(section, row) {
    const wrap = h('div', { class: 'prof-list' });
    const render = () => {
      const many = this.list.length > 1;
      wrap.replaceChildren(...this.list.map((p, i) => h('div', { class: 'prof-row' + (p.active ? ' active' : '') },
        h('span', { class: 'prof-dot big', style: { background: profileColor(p) } }),
        h('div', { class: 'prof-main' },
          h('div', { class: 'prof-title' }, h('b', {}, p.name), p.active ? h('span', { class: 'prof-badge' }, _t('Activo')) : null,
            p.hasPin ? h('span', { class: 'prof-pin' + (p.locked ? ' locked' : '') }, icon('lock'), p.locked ? _t('Bloqueado') : _t('PIN')) : null,
            i < 9 && Keys.get('profiles') ? h('span', { class: 'kbd' }, Keys.label('profiles', i + 1)) : null),
          p.locked
            ? h('div', { class: 'prof-srvs' }, h('span', { class: 'faint' }, tn(p.count, '{0} servidor · desbloquéalo para verlo', '{0} servidores · desbloquéalo para verlos')),
              h('button', { class: 'btn small', onclick: () => this.askPin(p) }, icon('lock'), _t('Desbloquear')))
            : h('div', { class: 'prof-srvs' }, ...(p.servers.length ? p.servers.map((sv) => {
            const b = h('button', { class: 'prof-chip', title: many ? _t('Mover o copiar a otro perfil') : '', disabled: !many,
              onclick: (e) => { e.stopPropagation(); this.serverMenu(b, sv, p); } }, icon('server'), sv.name, many ? icon('chevDown') : null);
            return b;
          }) : [h('span', { class: 'faint' }, _t('Sin servidores'))]))),
        h('div', { class: 'prof-acts' },
          i > 0 ? h('button', { class: 'btn icon', title: _t('Subir'), onclick: () => this.move(i, -1) }, icon('arrowUp')) : null,
          p.active ? null : h('button', { class: 'btn', onclick: () => this.switchTo(p.id) }, _t('Cambiar')),
          h('button', { class: 'btn icon' + (p.hasPin ? ' on' : ''), title: p.hasPin ? _t('Cambiar o quitar el PIN') : _t('Proteger con PIN'), onclick: () => this.pinDialog(p) }, icon('lock')),
          h('button', { class: 'btn icon', title: _t('Editar'), onclick: () => this.edit(p) }, icon('edit')),
          many ? h('button', { class: 'btn icon danger', title: _t('Borrar'), onclick: () => this.remove(p) }, icon('trash')) : null))));
    };
    this.renderSettings = () => { render(); this.paintLockOpts?.(); };
    render();
    const sec = section(_t('Perfiles'),
      h('div', { class: 'set-row set-note' }, icon('layers'),
        h('div', {}, _t('Cada perfil tiene sus propios servidores; solo se vigilan los del perfil activo. Cambia de perfil desde la barra lateral, el widget de la barra de menús o con {0}. Las claves del llavero pueden ser comunes o de un perfil; los ajustes son comunes.', Keys.label('profiles') || '⌘K'),
          h('div', { class: 'faint', style: { marginTop: '4px' } }, _t('Con PIN: el perfil se bloquea al abrir RaxoShell y con {0} (y, si quieres, en los casos de abajo). Mientras está bloqueado no se conecta a sus servidores ni muestra sus nombres.', Keys.label('lockProfile') || '—')))),
      h('div', { class: 'set-row set-col' }, wrap),
      this.lockOptions(row),
      h('div', { class: 'set-row' }, h('button', { class: 'btn', onclick: () => this.edit() }, icon('plus'), _t('Nuevo perfil…'))));
    sec.id = 'set-profiles';
    if (State.route.section === 'profiles') requestAnimationFrame(() => sec.scrollIntoView({ block: 'start' }));
    return sec;
  },

  // ---------- PIN ----------

  async ensureUnlocked(p) {
    return !p.locked || this.askPin(p);
  },

  // Pide el PIN (o Touch ID) de un perfil. true si queda desbloqueado.
  async askPin(p) {
    const touch = await api.profiles.touchIdAvailable().catch(() => false);
    return new Promise((resolve) => {
      const dlg = h('dialog', { class: 'small-dialog pin-dialog' });
      const done = (v) => { dlg.close(); dlg.remove(); resolve(v); };
      const box = this.pinBox(p, touch, () => done(true));
      dlg.append(h('div', { class: 'm-body' }, box.el), h('div', { class: 'm-foot' }, h('span', { class: 'spacer' }),
        h('button', { type: 'button', class: 'btn', onclick: () => done(false) }, _t('Cancelar'))));
      dlg.addEventListener('cancel', (e) => { e.preventDefault(); done(false); });
      document.body.append(dlg);
      dlg.showModal();
      box.focus();
    });
  },

  // Candado + campo de PIN + Touch ID (en el diálogo y en la pantalla de bloqueo)
  pinBox(p, touch, onOk) {
    const err = h('div', { class: 'pin-err' });
    const input = h('input', { type: 'password', inputmode: 'numeric', autocomplete: 'off', class: 'pin-input', maxlength: 12, placeholder: '••••',
      oninput: () => { input.value = input.value.replace(/\D/g, ''); err.textContent = ''; } });
    const fail = (e) => {
      if (e.code === 'CANCELLED') return;
      err.textContent = e.message;
      input.value = '';
      input.classList.remove('shake'); void input.offsetWidth; input.classList.add('shake');
      input.focus();
    };
    const form = h('form', { class: 'pin-box', onsubmit: async (e) => {
      e.preventDefault();
      if (!input.value) return;
      try { await api.profiles.unlock(p.id, input.value); onOk(); } catch (e2) { fail(e2); }
    } },
      h('div', { class: 'pin-lock', style: { color: profileColor(p) } }, icon('lock')),
      h('div', { class: 'pin-title' }, p.name),
      h('div', { class: 'pin-sub' }, _t('Este perfil está protegido con PIN')),
      h('div', { class: 'pin-row' }, input, h('button', { type: 'submit', class: 'btn primary' }, _t('Desbloquear'))),
      err,
      touch ? h('button', { type: 'button', class: 'btn ghost pin-touch', onclick: async () => {
        try { await api.profiles.unlockTouchId(p.id); onOk(); } catch (e2) { fail(e2); }
      } }, icon('key'), _t('Usar Touch ID')) : null);
    return { el: form, focus: () => input.focus() };
  },

  // Pantalla en lugar de la app mientras el perfil activo está bloqueado
  mountLock(view) {
    const p = this.active;
    const touch = api.profiles.touchIdAvailable().catch(() => false);
    const others = this.list.filter((x) => !x.active);
    const wrap = h('div', { class: 'lock-screen' });
    view.replaceChildren(wrap);
    touch.then((t) => {
      const box = this.pinBox(p, t, () => { /* el aviso profiles:change recarga la ventana */ });
      fill(wrap, box.el,
        others.length ? h('div', { class: 'lock-others' }, h('span', { class: 'faint' }, _t('Otros perfiles')),
          ...others.map((x) => h('button', { class: 'tw-prof', onclick: () => this.switchTo(x.id) },
            h('i', { style: { background: profileColor(x) } }), x.name, x.hasPin ? icon('lock') : null))) : null);
      box.focus();
    });
  },

  async lock() {
    await api.profiles.lock(this.activeId).catch((e) => toast(e.message, true));
  },

  // Poner, cambiar o quitar el PIN
  async pinDialog(p) {
    if (!(await this.ensureUnlocked(p))) return;
    const has = p.hasPin;
    const dlg = h('dialog', { class: 'small-dialog' });
    const inp = (ph) => h('input', { type: 'password', inputmode: 'numeric', autocomplete: 'off', maxlength: 12, placeholder: ph,
      oninput: (e) => { e.target.value = e.target.value.replace(/\D/g, ''); } });
    const cur = has ? inp(_t('PIN actual')) : null;
    const n1 = inp(_t('Nuevo PIN (4 a 12 números)'));
    const n2 = inp(_t('Repite el nuevo PIN'));
    const err = h('span', { class: 'err' });
    const close = () => { dlg.close(); dlg.remove(); };
    const run = async (pin) => {
      try {
        await api.profiles.setPin(p.id, pin, cur?.value);
        close();
        toast(pin === null ? _t('PIN quitado de «{0}»', p.name) : has ? _t('PIN cambiado') : _t('«{0}» protegido con PIN', p.name));
      } catch (e) { err.textContent = e.message; }
    };
    dlg.append(h('form', { onsubmit: (e) => {
      e.preventDefault();
      if (n1.value !== n2.value) { err.textContent = _t('Los PIN no coinciden'); return; }
      run(n1.value);
    } },
      h('div', { class: 'm-head' }, has ? _t('PIN de «{0}»', p.name) : _t('Proteger «{0}» con PIN', p.name)),
      h('div', { class: 'm-body pin-form' },
        has ? null : h('p', { class: 'muted', style: { marginTop: 0 } }, (IS_LINUX ? _t('Se pedirá al abrir RaxoShell, al cambiar a este perfil y tras bloquear o suspender el equipo. Guárdalo bien: sin Touch ID no hay otra forma de entrar.') : IS_WIN ? _t('Se pedirá al abrir RaxoShell, al cambiar a este perfil y tras bloquear o suspender el PC. Guárdalo bien: en Windows no hay Touch ID para entrar sin él.') : _t('Se pedirá al abrir RaxoShell, al cambiar a este perfil y tras bloquear o suspender el Mac. Si lo olvidas, solo podrás entrar con Touch ID.'))),
        cur, n1, n2),
      h('div', { class: 'm-foot' }, err, h('span', { class: 'spacer' }),
        has ? h('button', { type: 'button', class: 'btn danger', onclick: () => run(null) }, _t('Quitar PIN')) : null,
        h('button', { type: 'button', class: 'btn', onclick: close }, _t('Cancelar')),
        h('button', { type: 'submit', class: 'btn primary' }, has ? _t('Cambiar PIN') : _t('Poner PIN')))));
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
    document.body.append(dlg);
    dlg.showModal();
    (cur || n1).focus();
  },

  // Cuándo se bloquean los perfiles con PIN (Ajustes → Perfiles)
  lockOptions(row) {
    const s = State.appSettings || {};
    const box = (key, def) => {
      const c = h('input', { type: 'checkbox', checked: s[key] ?? def, onchange: async () => {
        State.appSettings = await api.app.saveSettings({ ...State.appSettings, [key]: c.checked });
        if (SettingsView.s) SettingsView.s = State.appSettings;
      } });
      return c;
    };
    const opts = [
      ['lockOnSwitch', false, _t('Al cambiar a otro perfil'), _t('El perfil que dejas vuelve a pedir el PIN.')],
      ['lockOnMinimize', false, _t('Al minimizar la ventana'), null],
      ['lockOnClose', false, _t('Al cerrar la ventana'), _t('RaxoShell sigue abierta en la barra de menús; al volver a abrir la ventana pedirá el PIN.')],
      ['lockOnSleep', true, _t('Al bloquear o suspender el Mac'), null],
    ];
    const hint = h('div', { class: 'set-hint' });
    const el = h('div', { class: 'set-row set-col' },
      h('div', { class: 'set-label' }, _t('Bloquear los perfiles con PIN también…'), hint),
      h('div', { class: 'lock-opts' }, ...opts.map(([key, def, label, hint]) => h('label', { class: 'set-srv' }, box(key, def),
        h('span', {}, label, hint ? h('span', { class: 'faint' }, ' · ' + hint) : null)))));
    // se actualiza al poner o quitar un PIN
    this.paintLockOpts = () => {
      const has = this.list.some((p) => p.hasPin);
      el.classList.toggle('set-off', !has);
      hint.textContent = has ? _t('Siempre se bloquean al abrir RaxoShell y con {0}.', Keys.label('lockProfile') || '—') : _t('Pon un PIN a algún perfil (icono del candado) para usar estas opciones.');
    };
    this.paintLockOpts();
    return el;
  },

  async move(i, dir) {
    const ids = this.list.map((p) => p.id);
    [ids[i], ids[i + dir]] = [ids[i + dir], ids[i]];
    await api.profiles.reorder(ids).catch((e) => toast(e.message, true));
  },
};
