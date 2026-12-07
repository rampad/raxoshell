/* Paleta de comandos (⌘K): saltar a cualquier servidor, pestaña o acción escribiendo. */
const Palette = {
  dlg: null,

  items() {
    const out = [
      { label: _t('Vista general'), hint: Keys.label('overview'), icon: 'grid', run: () => App.go({ view: 'overview' }) },
      { label: _t('Terminales (todas)'), icon: 'terminal', run: () => App.go({ view: 'terminals' }) },
      { label: _t('Logs (hub)'), icon: 'logs', run: () => App.go({ view: 'logs' }) },
      { label: _t('Llavero SSH'), icon: 'key', run: () => App.go({ view: 'keys' }) },
      { label: _t('Comandos'), icon: 'zap', run: () => App.go({ view: 'snippets' }) },
      { label: _t('Túneles'), icon: 'link', run: () => App.go({ view: 'tunnels' }) },
      { label: _t('Escritorio remoto'), icon: 'layout4', run: () => App.go({ view: 'desktops' }) },
      { label: _t('Copias de seguridad'), icon: 'download', run: () => App.go({ view: 'backups' }) },
      { label: _t('Copias › Nueva copia…'), icon: 'plus', run: () => { App.go({ view: 'backups' }); setTimeout(() => BackupsView.edit(), 150); } },
      ...(DesktopsView.list || []).map((d) => ({ label: _t('Escritorio «{0}»', d.name), sub: `${d.protocol === 'rdp' ? 'Windows · ' : ''}${d.host}:${d.port}`, icon: d.protocol === 'rdp' ? 'server' : 'layout4',
        run: () => (d.protocol === 'rdp' ? DesktopsView.openRdp({ desktop: d.id }) : api.win.openVnc({ desktop: d.id })) })),
      { label: _t('Túneles › Nuevo túnel…'), icon: 'plus', run: () => { App.go({ view: 'tunnels' }); setTimeout(() => TunnelsView.edit(), 100); } },
      ...(TunnelsView.list || []).map((t) => ({ label: (t.state === 'on' ? _t('Apagar túnel «{0}»', t.name || t.localPort) : _t('Encender túnel «{0}»', t.name || t.localPort)), sub: `localhost:${t.localPort}`, icon: 'link',
        run: () => (t.state === 'on' ? api.tunnels.stop(t.id) : api.tunnels.start(t.id)).catch((e) => toast(e.message, true)) })),
      ...(SnippetsView.list || []).map((sn) => ({ label: _t('Ejecutar «{0}»…', sn.name), sub: sn.command.split('\n')[0].slice(0, 60), icon: 'zap',
        run: () => App.go({ view: 'snippets', snippet: sn.id }) })),
      { label: _t('Llavero › Generar clave…'), icon: 'plus', run: () => { App.go({ view: 'keys' }); KeysView.generateDialog(); } },
      { label: _t('Logs › Añadir log…'), icon: 'plus', run: () => { App.go({ view: 'logs' }); LogHub.addDialog(); } },
      { label: _t('Añadir servidor'), icon: 'plus', run: () => ServerForm.open() },
      { label: _t('Importar servidores de ~/.ssh/config…'), icon: 'download', run: () => SshImport.open() },
      { label: _t('Ajustes'), hint: Keys.label('settings'), icon: 'settings', run: () => App.go({ view: 'settings' }) },
      { label: _t('Acerca de RaxoShell, créditos y licencias'), icon: 'info', run: () => AboutView.open() },
      { label: _t('Apoyar RaxoShell (sponsors)'), icon: 'heart', run: () => AboutView.open('sponsors') },
      { label: _t('Reportar un error'), icon: 'bug', run: () => App.go({ view: 'feedback', type: 'bug' }) },
      { label: _t('Sugerir una mejora o solicitar una función'), icon: 'bulb', run: () => App.go({ view: 'feedback', type: 'idea' }) },
      { label: _t('Ajustes de alertas'), icon: 'bell', run: () => AlertSettings.open() },
    ];
    for (const p of Profiles.list) {
      if (!p.active) out.push({ label: _t('Cambiar al perfil «{0}»', p.name), sub: tn(p.count, '{0} servidor', '{0} servidores'), icon: 'layers', run: () => Profiles.switchTo(p.id) });
    }
    out.push({ label: _t('Nuevo perfil…'), icon: 'plus', run: () => Profiles.edit() });
    for (const s of State.servers) {
      const st = State.status[s.id]?.state;
      out.push({ label: s.name, sub: `${s.ssh.username}@${s.ssh.host}`, icon: 'server', dot: st, run: () => App.go({ view: 'server', id: s.id, tab: 'resumen' }) });
      for (const [key, label, , ic] of TABS) {
        if (key === 'resumen') continue;
        if (key === 'postgres' && !s.postgres?.enabled) continue;
        if (key === 'redis' && !s.redis?.enabled) continue;
        out.push({ label: `${s.name} › ${label}`, icon: ic, run: () => App.go({ view: 'server', id: s.id, tab: key }) });
      }
      out.push({ label: _t('{0} › Nueva terminal', s.name), hint: Keys.label('newTerminal'), icon: 'terminal', run: () => Terms.newTab(s.id) });
      out.push({ label: _t('Terminales › Nueva en {0}', s.name), icon: 'terminal', run: () => {
        App.go({ view: 'terminals' });
        Terms.newSession(s.id, 'tab', null, Terms.hubView());
      } });
      out.push({ label: _t('{0} › Journal del sistema', s.name), icon: 'logs', run: () => {
        App.go({ view: 'server', id: s.id, tab: 'servicios' });
        ServicesView.openLog(s.id, 'journal', null, _t('Journal del sistema'));
      } });
      out.push({ label: _t('{0} › Escritorio remoto (VNC)', s.name), icon: 'layout4', run: () => api.win.openVnc(s.id) });
      out.push({ label: _t('{0} › Terminal en ventana aparte', s.name), icon: 'terminal', run: () => api.win.openTerminals(s.id) });
      out.push({ label: _t('{0} › Uso del disco', s.name), icon: 'pie', run: () => { App.go({ view: 'server', id: s.id, tab: 'archivos' }); DiskUsage.open(s.id, '/'); } });
      out.push({ label: _t('{0} › Tareas programadas', s.name), icon: 'clock', run: () => { lsSet('svc.section', 'scheduled'); if (ServicesView.ctxs[s.id]) ServicesView.ctxs[s.id].section = 'scheduled'; App.go({ view: 'server', id: s.id, tab: 'servicios' }); } });
      out.push({ label: `${s.name} › Reconectar`, icon: 'refresh', run: () => api.servers.reconnect(s.id).catch((e) => toast(e.message, true)) });
      out.push({ label: `${s.name} › Configurar`, icon: 'settings', run: () => ServerForm.open(s) });
    }
    return out;
  },

  open() {
    if (this.dlg || Profiles.active?.locked) return;
    const all = this.items();
    let sel = 0;
    let shown = [];
    const norm = (t) => t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    const input = h('input', { type: 'text', class: 'pal-input', placeholder: _t('Ir a un servidor, pestaña o acción…'), spellcheck: false });
    const list = h('div', { class: 'pal-list' });
    const dlg = h('dialog', { class: 'palette' }, h('div', { class: 'pal-search' }, icon('search'), input), list);
    this.dlg = dlg;

    const render = () => {
      const terms = norm(input.value).split(/\s+/).filter(Boolean);
      shown = all
        .map((it, i) => {
          const l = norm(it.label + ' ' + (it.sub || ''));
          if (!terms.every((t) => l.includes(t))) return null;
          let score = i / 1000;
          if (terms.length && norm(it.label).startsWith(terms[0])) score -= 1;
          return { it, score };
        })
        .filter(Boolean).sort((a, b) => a.score - b.score).slice(0, 12).map((x) => x.it);
      sel = Math.min(sel, Math.max(0, shown.length - 1));
      list.replaceChildren(...(shown.length ? shown.map((it, i) =>
        h('div', { class: 'pal-item' + (i === sel ? ' on' : ''), onmousemove: () => { if (sel !== i) { sel = i; render(); } }, onclick: () => pick(i) },
          h('span', { class: 'pal-ic' }, icon(it.icon || 'grid')),
          h('span', { class: 'pal-label' }, it.label),
          it.dot ? h('span', { class: 'dot ' + it.dot }) : null,
          it.sub ? h('span', { class: 'faint' }, it.sub) : null,
          it.hint ? h('span', { class: 'kbd' }, it.hint) : null))
        : [h('div', { class: 'faint', style: { padding: '14px' } }, _t('Sin resultados'))]));
      list.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
    };
    const close = () => {
      dlg.close();
      dlg.remove();
      this.dlg = null;
    };
    const pick = (i) => {
      const it = shown[i];
      close();
      if (it) it.run();
    };
    input.addEventListener('input', () => { sel = 0; render(); });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(shown.length - 1, sel + 1); render(); }
      if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); render(); }
      if (e.key === 'Enter') { e.preventDefault(); pick(sel); }
    });
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
    dlg.addEventListener('click', (e) => { if (e.target === dlg) close(); });
    document.body.append(dlg);
    dlg.showModal();
    render();
    input.focus();
  },
};
