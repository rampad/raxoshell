/* Barra lateral → Escritorio remoto: conectar por VNC a cualquier equipo sin registrarlo como servidor.
   Directo desde este Mac (red local o VPN) o a través de uno de tus servidores por SSH (cifrado). */
const isLocalHost = (h) => /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|fd|fe80|[\w-]+\.local$)/i.test(h || '');

const DesktopsView = {
  list: [],

  async mount(view) {
    const route = State.route;
    this.body = h('div', { class: 'dt-wrap' });
    view.append(
      h('div', { class: 'header' },
        h('div', {}, h('h1', {}, _t('Escritorio remoto')), h('div', { class: 'sub' }, _t('Conéctate por VNC o al escritorio de Windows (RDP) de cualquier equipo, sin registrarlo como servidor')))),
      h('div', { class: 'tab-body' }, this.body));
    this.list = await api.desktops.list().catch(() => []);
    if (State.route !== route) return;
    this.render();
  },
  unmount() {},
  update() {},

  // Formulario: conexión rápida o editar uno guardado
  form(d = {}) {
    let proto = d.protocol || lsGet('desktops.proto', 'vnc');
    const host = h('input', { type: 'text', value: d.host || '', placeholder: _t('192.168.1.20, mi-pc.local…'), spellcheck: false });
    const port = h('input', { type: 'number', min: 1, max: 65535, value: d.port || (proto === 'rdp' ? 3389 : 5900) });
    const user = h('input', { type: 'text', value: d.username || '', placeholder: _t('usuario o DOMINIO\\usuario (opcional)'), spellcheck: false, autocomplete: 'off' });
    const userRow = h('label', { class: 'kd-row full' }, h('span', {}, _t('Usuario de Windows')), user);
    const seg = h('div', { class: 'seg dt-proto' });
    const paintProto = () => {
      fill(seg, ...[['vnc', 'VNC', 'layout4'], ['rdp', _t('Windows (RDP)'), 'server']].map(([k, l, ic]) =>
        h('button', { type: 'button', class: 'seg-btn' + (proto === k ? ' on' : ''), onclick: () => {
          if (proto === k) return;
          // puerto por defecto de cada protocolo
          if (Number(port.value) === (proto === 'rdp' ? 3389 : 5900)) port.value = k === 'rdp' ? 3389 : 5900;
          proto = k;
          if (!d.id) lsSet('desktops.proto', k);
          paintProto();
          paintWarn();
        } }, icon(ic), l)));
      userRow.style.display = proto === 'rdp' ? '' : 'none';
    };
    const via = h('select', {}, h('option', { value: '' }, _t('Directo desde este Mac')),
      ...State.servers.map((s) => h('option', { value: s.id, selected: d.viaServerId === s.id }, _t('A través de {0} (SSH)', s.name))));
    const name = h('input', { type: 'text', value: d.name || '', placeholder: _t('Nombre (opcional)') });
    const warn = h('div', { class: 'dt-warn' });
    const paintWarn = () => {
      const direct = !via.value;
      const pub = direct && host.value && !isLocalHost(host.value.trim());
      fill(warn, pub && proto === 'rdp'
        ? [icon('alert'), _t('Exponer el escritorio remoto de Windows a Internet es un riesgo (ataques de contraseña). Mejor conecta «a través de» uno de tus servidores o por VPN.')]
        : pub ? [icon('alert'), _t('VNC directo no va cifrado: úsalo solo en tu red local o con VPN. Para equipos en Internet, conecta «a través de» uno de tus servidores.')]
          : via.value ? [icon('lock'), _t('Cifrado por SSH. El host se resuelve desde {0}: puede ser 127.0.0.1 (el propio servidor) o un equipo de su red.', server(via.value)?.name || '')] : []);
    };
    host.oninput = paintWarn; via.onchange = paintWarn;
    paintProto();
    paintWarn();
    const lbl = (t, el, cls = '') => h('label', { class: 'kd-row ' + cls }, h('span', {}, t), el);
    return {
      el: h('div', { class: 'dt-form' },
        seg,
        h('div', { class: 'dt-grid' }, lbl(_t('Host'), host), lbl(_t('Puerto'), port), lbl(_t('Conexión'), via, 'wide'), userRow),
        warn),
      name, host, port, via,
      proto: () => proto,
      value: () => ({ protocol: proto, host: host.value.trim(), port: Number(port.value) || (proto === 'rdp' ? 3389 : 5900), viaServerId: via.value || null, name: name.value.trim(), username: proto === 'rdp' ? user.value.trim() : '' }),
    };
  },

  render() {
    const f = this.form();
    this.quick = f;
    const connect = () => {
      const v = f.value();
      if (!v.host) { f.host.focus(); return toast(_t('Escribe el host'), true); }
      if (v.protocol === 'rdp') return this.openRdp({ host: v.host, port: v.port, via: v.viaServerId || undefined, username: v.username, name: v.host });
      api.win.openVnc({ host: v.host, port: v.port, via: v.viaServerId || undefined });
    };
    f.host.addEventListener('keydown', (e) => { if (e.key === 'Enter') connect(); });
    const saveBtn = h('button', { class: 'btn', onclick: async () => {
      const v = f.value();
      if (!v.host) { f.host.focus(); return toast(_t('Escribe el host'), true); }
      const nm = await askText({ title: _t('Guardar escritorio'), label: _t('Nombre para reconocerlo'), value: v.name || v.host, ok: _t('Guardar') });
      if (!nm) return;
      try { await api.desktops.save({ ...v, name: nm }); this.list = await api.desktops.list(); this.render(); toast(_t('Escritorio guardado')); } catch (e) { toast(e.message, true); }
    } }, icon('star'), _t('Guardar…'));
    const saved = [...this.list].sort((a, b) => (b.lastUsed || 0) - (a.lastUsed || 0) || a.name.localeCompare(b.name));
    fill(this.body,
      h('div', { class: 'dt-card' },
        h('h3', {}, _t('Conexión rápida')),
        f.el,
        h('div', { class: 'dt-acts' }, saveBtn, h('button', { class: 'btn primary', onclick: connect }, icon('layout4'), _t('Conectar')))),
      h('h3', { class: 'dt-h' }, _t('Guardados'), h('span', { class: 'faint' }, ` · ${saved.length}`)),
      saved.length ? h('div', { class: 'dt-list' }, ...saved.map((d) => this.row(d)))
        : h('p', { class: 'faint dt-empty' }, _t('Guarda los escritorios a los que entras a menudo para abrirlos con un clic. Se guardan en el perfil activo, con la contraseña cifrada.')),
      State.servers.length ? [h('h3', { class: 'dt-h' }, _t('De tus servidores')),
        h('div', { class: 'dt-list' }, ...State.servers.map((s) => h('div', { class: 'dt-row' },
          h('span', { class: 'dot ' + (State.status[s.id]?.state || 'idle') }),
          h('div', { class: 'dt-main' }, h('b', {}, s.name), h('div', { class: 'faint dt-sub' }, _t('Su propio escritorio, por SSH'))),
          h('button', { class: 'btn small', onclick: () => api.win.openVnc(s.id) }, icon('layout4'), _t('Abrir')))))] : null);
  },

  // Windows: túnel (si hace falta) + archivo .rdp abierto con Windows App
  async openRdp(target) {
    const t = toast(_t('Abriendo el escritorio de Windows…'));
    void t;
    try {
      const r = await api.rdp.open(target);
      toast(r.tunneled ? _t('Abierto en {0} · por el túnel {1} (deja RaxoShell abierta mientras lo usas)', r.app, r.address) : _t('Abierto en {0}', r.app));
      if (target.desktop) { this.list = await api.desktops.list(); if (App.current === this) this.render(); }
    } catch (e) {
      if (e.code === 'NO_RDP_APP') {
        if (confirm(_t('Para abrir escritorios de Windows hace falta la app gratuita «Windows App» de Microsoft (el cliente oficial de Escritorio remoto). ¿Abrir la App Store para instalarla?'))) api.rdp.getApp();
      } else toast(e.message, true);
    }
  },

  // Servidor Windows: su propio Escritorio remoto por el túnel SSH (si está desactivado, se ofrece activarlo)
  async openServerRdp(id, retried = false) {
    const name = server(id)?.name || '';
    toast(_t('Abriendo el escritorio de {0}…', name));
    try {
      const r = await api.rdp.server(id);
      toast(_t('Abierto en {0} · por el túnel SSH (deja RaxoShell abierta mientras lo usas)', r.app));
    } catch (e) {
      if (e.code === 'RDP_OFF' && !retried) {
        if (!confirm(_t('El Escritorio remoto está desactivado en {0}.\n\n¿Activarlo? Es lo mismo que Configuración → Sistema → Escritorio remoto en ese Windows. RaxoShell entra por el túnel SSH, así que no se abre ningún puerto a internet.', name))) return;
        try {
          await api.rdp.enableOnServer(id);
          toast(_t('Escritorio remoto activado en {0}', name));
          return this.openServerRdp(id, true);
        } catch (e2) { return toast(e2.message, true); }
      }
      if (e.code === 'NO_RDP_APP') {
        if (confirm(_t('Para abrir escritorios de Windows hace falta la app gratuita «Windows App» de Microsoft (el cliente oficial de Escritorio remoto). ¿Abrir la App Store para instalarla?'))) api.rdp.getApp();
        return;
      }
      toast(e.message, true);
    }
  },

  row(d) {
    const via = d.viaServerId && server(d.viaServerId);
    const rdp = d.protocol === 'rdp';
    return h('div', { class: 'dt-row' },
      h('span', { class: 'dt-ic' + (rdp ? ' rdp' : '') }, icon(rdp ? 'server' : 'layout4')),
      h('div', { class: 'dt-main' },
        h('div', {}, h('b', {}, d.name), h('span', { class: 'chip muted' }, rdp ? 'Windows' : 'VNC'), d.password ? h('span', { class: 'chip muted', title: _t('Contraseña guardada') }, icon('lock')) : null),
        h('div', { class: 'faint mono dt-sub' }, `${d.username ? d.username + '@' : ''}${d.host}:${d.port}`, via ? ` · ${_t('vía {0}', via.name)}` : ` · ${_t('directo')}`, d.lastUsed ? ` · ${timeAgo(d.lastUsed)}` : '')),
      h('button', { class: 'btn icon small ghost', title: _t('Editar'), onclick: () => this.edit(d) }, icon('edit')),
      h('button', { class: 'btn icon small ghost danger', title: _t('Borrar'), onclick: async () => {
        if (!confirm(_t('¿Borrar el escritorio «{0}»?', d.name))) return;
        await api.desktops.remove(d.id).catch((e) => toast(e.message, true));
        this.list = await api.desktops.list(); this.render();
      } }, icon('trash')),
      h('button', { class: 'btn small primary', onclick: () => (rdp ? this.openRdp({ desktop: d.id }) : api.win.openVnc({ desktop: d.id })) }, _t('Abrir')));
  },

  edit(d) {
    const f = this.form(d);
    const pw = h('input', { type: 'password', placeholder: d.password ? _t('•••••• (guardada; escribe para cambiarla)') : _t('Contraseña VNC (opcional)'), autocomplete: 'off' });
    const forget = h('input', { type: 'checkbox' });
    const dlg = h('dialog', { class: 'small-dialog dt-dialog' });
    const err = h('span', { class: 'err' });
    const close = () => { dlg.close(); dlg.remove(); };
    dlg.append(h('form', { onsubmit: async (e) => {
      e.preventDefault();
      try {
        await api.desktops.save({ id: d.id, ...f.value(), password: forget.checked ? '' : pw.value || '__saved__' });
        close();
        this.list = await api.desktops.list(); this.render();
      } catch (e2) { err.textContent = e2.message; }
    } },
      h('div', { class: 'm-head' }, _t('Editar escritorio')),
      h('div', { class: 'm-body' },
        h('label', { class: 'kd-row' }, h('span', {}, _t('Nombre')), f.name),
        f.el,
        d.protocol === 'rdp' ? h('p', { class: 'hint', style: { margin: '4px 0 0' } }, (IS_LINUX ? _t('La contraseña la pide y la puede recordar Remmina.') : IS_WIN ? _t('La contraseña la pide y la puede recordar Conexión a Escritorio remoto, el cliente de Windows.') : _t('La contraseña de Windows la pide y la guarda Windows App (en el Llavero de macOS).')))
          : [h('label', { class: 'kd-row' }, h('span', {}, _t('Contraseña')), pw),
            d.password ? h('label', { class: 'prof-radio' }, forget, _t('Olvidar la contraseña guardada')) : null]),
      h('div', { class: 'm-foot' }, err, h('span', { class: 'spacer' }),
        h('button', { type: 'button', class: 'btn', onclick: close }, _t('Cancelar')),
        h('button', { type: 'submit', class: 'btn primary' }, _t('Guardar')))));
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
    document.body.append(dlg);
    dlg.showModal();
  },
};
