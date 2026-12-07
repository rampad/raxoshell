/* Arranque, navegación y barra lateral. */
const TABS = [
  ['resumen', _t('Resumen'), DashboardView, 'grid'],
  ['terminal', 'Terminal', Terms, 'terminal'],
  ['archivos', _t('Archivos'), FilesView, 'folder'],
  ['procesos', _t('Procesos'), ProcessesView, 'activity'],
  ['servicios', _t('Servicios'), ServicesView, 'services'],
  ['docker', 'Docker', DockerView, 'box'],
  ['seguridad', _t('Seguridad'), SecurityView, 'lock'],
  ['postgres', 'Postgres', PgView, 'database'],
  ['redis', 'Redis', RedisView, 'layers'],
];

// Pestañas que solo tienen sentido en servidores Linux
const WIN_HIDDEN_TABS = ['seguridad', 'docker'];

const App = {
  current: null, // vista montada
  sidebarItems: {},

  async init() {
    State.appSettings = await api.app.settings().catch(() => ({}));
    // Ventana aparte de terminales, o modo «solo terminal» en la principal
    this.termWindow = api.win.params.mode === 'terminals';
    this.vncWindow = api.win.params.mode === 'vnc';
    this.termMode = !this.termWindow && !this.vncWindow && State.appSettings.appMode === 'terminal';
    document.body.classList.toggle('term-window', this.termWindow || this.vncWindow);
    document.body.classList.toggle('term-mode', this.termMode);
    document.body.classList.toggle('vnc-window', this.vncWindow);
    if (this.termWindow) document.title = _t('Terminales — RaxoShell');
    this.applySettings(State.appSettings);
    Terms.init();
    await Profiles.init();
    Diag.init();
    document.body.classList.toggle('profile-locked', !!Profiles.active?.locked);
    // Errores de la interfaz: se guardan (anonimizados) para poder adjuntarlos a un reporte.
    window.addEventListener('error', (e) => api.feedback.reportError('interfaz', e.message));
    window.addEventListener('unhandledrejection', (e) => api.feedback.reportError('interfaz', e.reason?.message || String(e.reason)));
    const fb = document.getElementById('open-feedback');
    fb.replaceChildren(h('span', { class: 'ico' }, icon('chat')), _t('Comentarios'));
    fb.onclick = () => this.go({ view: 'feedback' });
    const st = document.getElementById('open-settings');
    st.replaceChildren(h('span', { class: 'ico' }, icon('settings')), _t('Ajustes'), h('span', { class: 'kbd-hint' }, Keys.label('settings')));
    st.onclick = () => this.go({ view: 'settings' });
    LogBus.init();
    document.getElementById('open-alerts').replaceChildren(h('span', { class: 'ico' }, icon('bell')), _t('Alertas'), document.getElementById('alerts-count'));
    document.getElementById('open-alerts').onclick = () => AlertSettings.open();
    document.getElementById('open-palette').replaceChildren(icon('search'), h('span', {}, _t('Buscar…')), (this.paletteKbd = h('span', { class: 'kbd' })));
    document.getElementById('open-palette').onclick = () => Palette.open();
    this.paletteKbd.textContent = Keys.label('palette');
    this.paletteKbd.hidden = !Keys.get('palette');

    api.onNavigate((route) => {
      if (route?.about) { if (!this.termWindow && !this.vncWindow) AboutView.open(); return; }
      this.go(route);
    });
    Updates.init();
    api.alerts.onChange((data) => this.setAlerts(data));
    api.alerts.list().then((data) => this.setAlerts(data)).catch(() => {});
    document.getElementById('nav-overview').onclick = () => this.go({ view: 'overview' });
    const add = document.getElementById('add-server');
    add.replaceChildren(icon('plus'), _t('Añadir servidor'));
    add.onclick = () => ServerForm.open();
    document.querySelector('#nav-overview .ico').replaceChildren(icon('grid'));
    document.querySelector('#nav-terms .ico').replaceChildren(icon('terminal'));
    document.getElementById('nav-terms').onclick = () => this.go({ view: 'terminals' });
    document.querySelector('#nav-logs .ico').replaceChildren(icon('logs'));
    document.getElementById('nav-logs').onclick = () => this.go({ view: 'logs' });
    document.querySelector('#nav-cmds .ico').replaceChildren(icon('zap'));
    document.getElementById('nav-cmds').onclick = () => this.go({ view: 'snippets' });
    document.querySelector('#nav-tunnels .ico').replaceChildren(icon('link'));
    document.getElementById('nav-tunnels').onclick = () => this.go({ view: 'tunnels' });
    document.querySelector('#nav-desktops .ico').replaceChildren(icon('layout4'));
    document.getElementById('nav-desktops').onclick = () => this.go({ view: 'desktops' });
    document.querySelector('#nav-backups .ico').replaceChildren(icon('download'));
    document.getElementById('nav-backups').onclick = () => this.go({ view: 'backups' });
    document.querySelector('#nav-keys .ico').replaceChildren(icon('key'));
    document.getElementById('nav-keys').onclick = () => this.go({ view: 'keys' });

    api.servers.onStatus((id, state, message) => {
      const was = State.status[id]?.state;
      State.status[id] = { state, message };
      if (state === 'paused') delete State.stats[id]; // sin cifras viejas en la barra lateral y la tarjeta
      // al desconectar o volver a conectar cambia la cabecera del servidor (botón Conectar / Desconectar)
      if ((was === 'paused') !== (state === 'paused') && State.route.view === 'server' && State.route.id === id) this.go(State.route);
      this.updateSidebar(id);
      this.notify(id);
    });

    api.servers.onExtras((id, data) => {
      State.extras[id] = { ...State.extras[id], ...data };
      this.notify(id);
    });

    api.servers.onStats((id, st) => {
      State.stats[id] = st;
      if (st.platform) this.setPlatform(id, st.platform);
      if (!State.status[id] || State.status[id].state !== 'online') State.status[id] = { state: 'online', message: '' };
      const hist = (State.history[id] = State.history[id] || []);
      if (st.cpu !== null) {
        hist.push({ t: st.t, cpu: st.cpu, mem: (st.mem.used / st.mem.total) * 100, rx: st.net.rxRate || 0, tx: st.net.txRate || 0 });
        while (hist.length > State.HISTORY_LEN) hist.shift();
      }
      this.updateSidebar(id);
      this.notify(id);
    });

    // Atajos (personalizables en Ajustes): paleta, vista general, pestañas del servidor
    window.addEventListener('keydown', (e) => {
      if (Keys.is(e, 'palette')) { e.preventDefault(); Palette.open(); return; }
      if (Keys.is(e, 'newTermWindow')) { e.preventDefault(); api.win.openTerminals(State.route.view === 'server' ? State.route.id : null); return; }
      if (Keys.is(e, 'settings')) { e.preventDefault(); this.go({ view: 'settings' }); return; }
      if (Keys.is(e, 'overview')) { e.preventDefault(); this.go({ view: 'overview' }); return; }
      const n = Keys.digit(e, 'serverTabs');
      const tabs = State.route.view === 'server' ? this.tabsFor(State.route.id) : TABS;
      if (n >= 1 && n <= tabs.length && State.route.view === 'server') {
        e.preventDefault();
        this.go({ ...State.route, tab: tabs[n - 1][0] });
      }
    });

    window.addEventListener('resize', () => this.notifyAll());
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && this.stale) { this.stale = false; this.notifyAll(); }
    });

    await this.refreshServers();
    api.snippets.list().then((l) => { SnippetsView.list = l; }).catch(() => {}); // para ⌘K
    TunnelsView.init();
    api.desktops.list().then((l) => { DesktopsView.list = l; }).catch(() => {}); // para ⌘K
    api.tunnels.list().then((l) => { TunnelsView.list = l; TunnelsView.updateCount(); }).catch(() => {});
    api.app.migration().then((m) => {
      if (!m) return;
      api.app.ackMigration();
      if (m.lost?.length) {
        alert(_t('{0} ahora se llama RaxoShell. Tus servidores se trasladaron, pero estas contraseñas no se pudieron recuperar del Llavero y hay que volver a escribirlas en Configurar:\n\n• {1}', m.name || m.from || 'ShellDeck', m.lost.join('\n• ')));
      } else toast(_t('{0} ahora se llama RaxoShell · tus servidores y ajustes se trasladaron', m.name || m.from || 'ShellDeck'));
    }).catch(() => {});
    // ventana aparte: solo terminales (o el escritorio remoto)
    if (this.vncWindow) { VncView.mountWindow(api.win.params); return; }
    if (this.termWindow) {
      this.go({ view: 'terminals' });
      const sid = api.win.params.server;
      if (sid && server(sid)) Terms.newSession(sid, 'tab', null, Terms.hubView());
      return;
    }
    // recién cambiado de perfil: volver a la misma pantalla
    const switched = Profiles.takeSwitched();
    if (switched) {
      this.go(switched.route || { view: 'overview' });
      toast(_t('Perfil: {0}', switched.name || ''));
      return;
    }
    const last = lsGet('app.lastRoute', null);
    const canResume = last && (last.view !== 'server' || server(last.id));
    this.go(State.appSettings.startView === 'last' && canResume ? last : { view: 'overview' });
  },

  setAlerts(data) {
    State.alerts = data;
    for (const s of State.servers) this.updateSidebar(s.id);
    const badge = document.getElementById('alerts-count');
    badge.textContent = data.active.length || '';
    badge.style.display = data.active.length ? '' : 'none';
    if (this.current === OverviewView) OverviewView.renderAlerts();
  },

  async refreshServers() {
    State.servers = await api.servers.list();
    for (const s of State.servers) {
      if (!State.status[s.id]) State.status[s.id] = s.status;
      if (s.extras && (s.extras.summary || s.extras.updates)) State.extras[s.id] = { ...State.extras[s.id], ...s.extras };
    }
    this.renderSidebar();
  },

  renderSidebar() {
    const list = document.getElementById('server-list');
    this.sidebarItems = {};
    list.replaceChildren(...State.servers.map((s) => {
      const it = { alert: h('span', { class: 'srv-alert' }), dot: h('span', { class: 'dot' }), cpu: bar(0), cpuV: h('span', { class: 'v' }), mem: bar(0), memV: h('span', { class: 'v' }) };
      it.el = h('button', { class: 'nav-item srv-item', onclick: () => this.go({ view: 'server', id: s.id, tab: State.route.id === s.id ? State.route.tab : 'resumen' }) },
        h('div', { class: 'row' }, it.dot, h('span', { class: 'name' }, s.name), it.alert),
        h('div', { class: 'mini' }, 'CPU', it.cpu, it.cpuV, 'RAM', it.mem, it.memV));
      this.sidebarItems[s.id] = it;
      this.updateSidebar(s.id);
      return it.el;
    }));
    this.highlightNav();
  },

  updateSidebar(id) {
    const it = this.sidebarItems[id];
    if (!it) return;
    const status = State.status[id] || { state: 'connecting' };
    it.dot.className = 'dot ' + status.state;
    it.el.title = STATE_LABEL[status.state] + (status.message ? `: ${status.message}` : '');
    const al = (State.alerts.active || []).filter((a) => a.id === id && a.key !== 'down');
    it.alert.replaceChildren(...(al.length ? [icon('alert')] : []));
    it.alert.className = 'srv-alert' + (al.some((a) => a.level === 'bad') ? ' bad' : '');
    it.alert.title = al.map((a) => a.title).join(', ');
    const st = State.stats[id];
    if (!st || status.state !== 'online') {
      setBar(it.cpu, 0); setBar(it.mem, 0);
      it.cpuV.textContent = it.memV.textContent = '—';
      return;
    }
    const mem = (st.mem.used / st.mem.total) * 100;
    setBar(it.cpu, st.cpu); it.cpuV.textContent = fmtPct(st.cpu);
    setBar(it.mem, mem); it.memV.textContent = fmtPct(mem);
  },

  highlightNav() {
    const r = State.route;
    document.getElementById('nav-overview').classList.toggle('active', r.view === 'overview');
    document.getElementById('nav-terms').classList.toggle('active', r.view === 'terminals');
    document.getElementById('nav-logs').classList.toggle('active', r.view === 'logs');
    document.getElementById('nav-keys').classList.toggle('active', r.view === 'keys');
    document.getElementById('nav-cmds').classList.toggle('active', r.view === 'snippets');
    document.getElementById('nav-tunnels').classList.toggle('active', r.view === 'tunnels');
    document.getElementById('nav-desktops').classList.toggle('active', r.view === 'desktops');
    document.getElementById('nav-backups').classList.toggle('active', r.view === 'backups');
    document.getElementById('open-settings').classList.toggle('active', r.view === 'settings');
    document.getElementById('open-feedback').classList.toggle('active', r.view === 'feedback');
    for (const [id, it] of Object.entries(this.sidebarItems)) it.el.classList.toggle('active', r.view === 'server' && r.id === id);
  },

  go(route) {
    // ventana aparte: lo que no sean terminales se abre en la ventana principal
    if (this.termWindow && route.view !== 'terminals') { api.win.openMain(route); return; }
    // modo solo terminal: sin vista general, logs ni pestañas de servidor
    if (this.termMode && !['terminals', 'snippets', 'tunnels', 'desktops', 'backups', 'keys', 'settings', 'feedback'].includes(route.view)) {
      if (route.view === 'server' && server(route.id)) { Terms.newSession(route.id, 'tab', null, Terms.hubView()); }
      route = { view: 'terminals' };
    }
    // perfil activo bloqueado con PIN: solo la pantalla de desbloqueo
    if (Profiles.active?.locked) {
      if (this.current && this.current.unmount) this.current.unmount();
      this.current = null;
      State.route = { view: 'locked' };
      this.highlightNav();
      Profiles.mountLock(document.getElementById('view'));
      return;
    }
    if (route.view === 'server' && !server(route.id)) route = { view: 'overview' };
    if (this.current && this.current.unmount) this.current.unmount();
    if (typeof chartTip !== 'undefined' && chartTip) chartTip.style.display = 'none';
    this.current = null;
    State.route = route;
    const view = document.getElementById('view');
    view.replaceChildren();
    this.highlightNav();

    if (route.view === 'overview') {
      this.current = OverviewView;
      OverviewView.mount(view);
      if (route.add) ServerForm.open(); // desde el widget de la barra de menús
      return;
    }
    if (route.view !== 'settings' && route.view !== 'feedback') lsSet('app.lastRoute', route);
    if (route.view === 'feedback') {
      this.current = FeedbackView;
      FeedbackView.mount(view);
      return;
    }
    if (route.view === 'settings') {
      this.current = SettingsView;
      SettingsView.mount(view);
      return;
    }
    if (route.view === 'backups') {
      this.current = BackupsView;
      BackupsView.mount(view);
      return;
    }
    if (route.view === 'desktops') {
      this.current = DesktopsView;
      DesktopsView.mount(view);
      return;
    }
    if (route.view === 'tunnels') {
      this.current = TunnelsView;
      TunnelsView.mount(view);
      return;
    }
    if (route.view === 'snippets') {
      this.current = SnippetsView;
      SnippetsView.mount(view);
      return;
    }
    if (route.view === 'keys') {
      this.current = KeysView;
      KeysView.mount(view);
      return;
    }
    if (route.view === 'logs') {
      this.current = LogHub;
      LogHub.mount(view);
      return;
    }
    if (route.view === 'terminals') {
      this.current = TermHub;
      TermHub.mount(view);
      return;
    }

    const s = server(route.id);
    const status = State.status[s.id] || { state: 'connecting' };
    if (status.state === 'online') {
      ServicesView.prefetch(s.id);
      DockerView.prefetch(s.id);
      FilesView.prefetch(s.id);
    }
    const tabs = this.tabsFor(s.id);
    if (!State.platform[s.id] && status.state === 'online') api.servers.platform(s.id).then((p) => this.setPlatform(s.id, p === 'windows' ? 'windows' : 'linux')).catch(() => {});
    const tab = tabs.find((t) => t[0] === route.tab) || tabs[0];
    this.statusEl = h('span', { class: 'sub' });
    view.append(
      h('div', { class: 'header' },
        h('span', { class: 'dot ' + status.state, id: 'hdr-dot' }),
        h('div', {}, h('h1', {}, s.name), h('div', { class: 'sub' }, `${s.ssh.username}@${s.ssh.host}:${s.ssh.port || 22}`, s.ssh.jumpId && server(s.ssh.jumpId) ? h('span', { class: 'faint' }, ' · ' + _t('vía {0}', server(s.ssh.jumpId).name)) : null)),
        h('span', { class: 'spacer' }),
        this.statusEl,
        status.state === 'paused'
          ? h('button', { class: 'btn primary', title: _t('Volver a conectar y vigilar este servidor'), onclick: () => ServerPower.connect(s.id) }, icon('plug'), _t('Conectar'))
          : h('button', { class: 'btn', title: _t('Reconectar'), onclick: async () => {
            toast(_t('Reconectando…'));
            try { await api.servers.reconnect(s.id); } catch (e) { toast(e.message, true); }
          } }, icon('refresh'), _t('Reconectar')),
        status.state === 'paused' ? null
          : h('button', { class: 'btn', title: _t('Cerrar la conexión y dejar de intentar conectar hasta que pulses «Conectar»'), onclick: () => ServerPower.disconnect(s.id) }, icon('pause'), _t('Desconectar')),
        isWinServer(s.id)
          ? h('button', { class: 'btn', title: _t('Escritorio remoto de Windows (RDP) por el túnel SSH'), onclick: () => DesktopsView.openServerRdp(s.id) }, icon('layout4'), _t('Escritorio'))
          : h('button', { class: 'btn', title: _t('Escritorio remoto (VNC) en una ventana aparte'), onclick: () => api.win.openVnc(s.id) }, icon('layout4'), _t('Escritorio')),
        h('button', { class: 'btn', onclick: () => ServerForm.open(s) }, icon('settings'), _t('Configurar'))),
      h('div', { class: 'tabs' },
        isWinServer(s.id) ? h('span', { class: 'chip muted win-chip', title: _t('Servidor Windows: Seguridad y Docker son solo para Linux') }, 'Windows') : null,
        ...tabs.map(([key, label], i) =>
          h('button', { class: 'tab' + (key === tab[0] ? ' active' : ''), title: Keys.label('serverTabs', i + 1), onclick: () => this.go({ ...route, tab: key }) }, label))));
    const body = h('div', { class: 'tab-body', style: tab[0] === 'resumen' ? {} : { overflow: 'hidden' } });
    view.append(body);
    this.current = tab[2];
    this.current.mount(body, s.id);
    this.updateHeader(s.id);
  },

  // Sistema del servidor: en Windows se ocultan las pestañas que son solo de Linux
  setPlatform(id, p) {
    if (!p || State.platform[id] === p) return;
    State.platform[id] = p;
    if (State.route.view === 'server' && State.route.id === id) this.go(State.route);
  },
  tabsFor(id) {
    return isWinServer(id) ? TABS.filter(([k]) => !WIN_HIDDEN_TABS.includes(k)) : TABS;
  },

  updateHeader(id) {
    if (State.route.view !== 'server' || State.route.id !== id) return;
    const status = State.status[id] || { state: 'connecting' };
    const dot = document.getElementById('hdr-dot');
    if (dot) dot.className = 'dot ' + status.state;
    if (this.statusEl) {
      const d = State.diag?.[id];
      const down = Diag.isDown(id);
      this.statusEl.replaceChildren(...(status.state === 'online' ? [] : [
        down && d ? d.title : (status.message || STATE_LABEL[status.state]),
        down ? h('button', { class: 'btn small', style: { marginLeft: '8px' }, onclick: () => Diag.dialog(id) }, icon('eye'), _t('Diagnóstico')) : null,
      ].filter(Boolean)));
      this.statusEl.className = 'sub' + (down ? ' err' : '');
    }
  },

  // Ajustes generales: intervalo de las gráficas en vivo y opciones de la terminal.
  applySettings(s) {
    State.appSettings = s;
    if (this.paletteKbd) { this.paletteKbd.textContent = Keys.label('palette'); this.paletteKbd.hidden = !Keys.get('palette'); }
    State.HISTORY_LEN = Math.max(12, Math.round(360 / (s.pollSeconds || 3)));
    if (typeof Terms !== 'undefined' && Terms.applySettings) Terms.applySettings(s);
  },

  updateTermCount() {
    const n = Terms.sessions.filter((s) => s.scope === 'tab').length;
    const el = document.getElementById('terms-count');
    if (el) el.textContent = n || '';
  },

  updateLogCount() {
    const n = LogHub.streams.filter((s) => s.status === 'live').length;
    const el = document.getElementById('logs-count');
    if (el) el.textContent = n || '';
  },

  // Con la ventana minimizada u oculta no se redibuja nada; al volver se pone al día de una vez.
  notify(id) {
    if (document.hidden) { this.stale = true; return; }
    this.updateHeader(id);
    if (this.current && this.current.update) this.current.update(id);
  },

  notifyAll() {
    for (const s of State.servers) this.notify(s.id);
  },
};

App.init();
