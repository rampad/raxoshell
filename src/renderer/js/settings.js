/* Ajustes de alertas + historial de eventos. */
const AlertSettings = {
  async open() {
    const [s, data] = await Promise.all([api.alerts.settings(), api.alerts.list()]);
    const dlg = h('dialog', {});
    const num = (v, min, max) => h('input', { type: 'number', value: v, min, max, class: 'num-in' });
    const chk = (v) => h('input', { type: 'checkbox', checked: !!v });
    const f = {
      notify: chk(s.notify),
      cpuOn: chk(s.cpu.enabled), cpuT: num(s.cpu.threshold, 1, 100), cpuM: num(s.cpu.minutes, 0, 120),
      memOn: chk(s.mem.enabled), memT: num(s.mem.threshold, 1, 100), memM: num(s.mem.minutes, 0, 120),
      diskOn: chk(s.disk.enabled), diskT: num(s.disk.threshold, 1, 100),
      downOn: chk(s.down.enabled), downM: num(s.down.minutes, 0, 60),
      svcOn: chk(s.services.enabled), ctrOn: chk(s.containers.enabled),
    };
    const testNote = h('p', { class: 'hint', style: { margin: '-4px 2px 12px' } });
    const rule = (on, label, ...rest) => h('label', { class: 'rule' }, on, h('span', { class: 'rule-name' }, label), h('span', { class: 'rule-cond' }, ...rest));

    // Alertas activas e historial: se pueden descartar / limpiar y se repintan al cambiar
    const activeBox = h('div', {});
    const logBox = h('div', {});
    const paint = (d) => {
      const act = d.active || [];
      activeBox.replaceChildren(...(act.length ? [
        h('div', { class: 'alert-sec-head' }, h('h4', { class: 'section-title' }, _t('Activas ({0})', act.length)),
          h('button', { type: 'button', class: 'btn small', onclick: () => api.alerts.dismiss(null).then(refresh) }, icon('check'), _t('Descartar todas'))),
        h('div', { class: 'alert-log' }, act.map((a) =>
          h('div', { class: 'alert-log-row' },
            h('span', { class: 'dot ' + (a.level === 'bad' ? 'error' : 'connecting') }),
            h('b', {}, a.server),
            h('span', { class: 'ellipsis' }, a.title),
            h('span', { class: 'faint', style: { marginLeft: 'auto', whiteSpace: 'nowrap' } }, timeAgo(a.since)),
            h('button', { type: 'button', class: 'btn small ghost', title: _t('Descartar'), onclick: () => api.alerts.dismiss([`${a.id}|${a.key}`]).then(refresh) }, icon('x'))))),
        h('p', { class: 'hint', style: { margin: '6px 2px 16px' } }, _t('Al descartar una alerta deja de contar y no vuelve a avisar hasta que se resuelva y se repita.')),
      ] : []));
      logBox.replaceChildren(
        h('div', { class: 'alert-sec-head' }, h('h4', { class: 'section-title' }, _t('Últimos eventos')),
          d.log.length ? h('button', { type: 'button', class: 'btn small ghost', onclick: () => api.alerts.clearLog().then(refresh) }, icon('trash'), _t('Limpiar historial')) : null),
        d.log.length
          ? h('div', { class: 'alert-log' }, d.log.slice(0, 20).map((e) =>
            h('div', { class: 'alert-log-row' },
              h('span', { class: 'dot ' + (e.type === 'end' ? 'online' : e.level === 'bad' ? 'error' : 'connecting') }),
              h('b', {}, e.server),
              h('span', {}, e.type === 'end' ? _t('{0} · resuelto', e.title) : e.title),
              h('span', { class: 'faint', style: { marginLeft: 'auto' } }, timeAgo(e.t)))))
          : h('p', { class: 'faint' }, _t('Todavía no se ha disparado ninguna alerta.')));
    };
    const refresh = () => api.alerts.list().then(paint);
    paint(data);

    dlg.append(h('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        const n = (el) => Number(el.value) || 0;
        await api.alerts.saveSettings({
          notify: f.notify.checked,
          cpu: { enabled: f.cpuOn.checked, threshold: n(f.cpuT), minutes: n(f.cpuM) },
          mem: { enabled: f.memOn.checked, threshold: n(f.memT), minutes: n(f.memM) },
          disk: { enabled: f.diskOn.checked, threshold: n(f.diskT) },
          down: { enabled: f.downOn.checked, minutes: n(f.downM) },
          services: { enabled: f.svcOn.checked },
          containers: { enabled: f.ctrOn.checked },
        });
        dlg.close();
        dlg.remove();
        toast(_t('Ajustes de alertas guardados'));
      },
    },
      h('div', { class: 'm-head' }, _t('Alertas')),
      h('div', { class: 'm-body' },
        h('label', { class: 'rule main' }, f.notify, h('span', { class: 'rule-name' }, _t('Mostrar notificaciones de macOS')),
          h('button', { type: 'button', class: 'btn small', style: { marginLeft: 'auto' }, onclick: async (e) => {
            e.preventDefault();
            const b = e.currentTarget;
            b.disabled = true;
            testNote.replaceChildren(_t('Enviando…'));
            try {
              await api.alerts.test();
              testNote.replaceChildren(_t('Enviada a macOS. ¿No la ves? Revisa que RaxoShell tenga las notificaciones activadas y que no estés en un modo de concentración (No molestar).'), ' ',
                h('a', { href: '#', onclick: (ev) => { ev.preventDefault(); api.alerts.openSystemSettings(); } }, _t('Abrir ajustes de notificaciones')));
            } catch (err) {
              testNote.replaceChildren(h('span', { class: 'err' }, err.message), ' ',
                h('a', { href: '#', onclick: (ev) => { ev.preventDefault(); api.alerts.openSystemSettings(); } }, _t('Abrir ajustes de notificaciones')));
            } finally { b.disabled = false; }
          } }, icon('bell'), _t('Probar'))),
        testNote,
        h('div', { class: 'rules' },
          rule(f.cpuOn, _t('CPU alta'), _t('más de'), f.cpuT, _t('% durante'), f.cpuM, 'min'),
          rule(f.memOn, _t('Memoria alta'), _t('más de'), f.memT, _t('% durante'), f.memM, 'min'),
          rule(f.diskOn, _t('Disco casi lleno'), _t('más de'), f.diskT, _t('% en cualquier disco')),
          rule(f.downOn, _t('Servidor sin conexión'), _t('durante más de'), f.downM, 'min'),
          rule(f.svcOn, _t('Servicios con fallos'), _t('algún servicio systemd en estado failed')),
          rule(f.ctrOn, _t('Contenedores con problemas'), _t('reiniciándose, muertos o unhealthy'))),
        h('p', { class: 'hint', style: { margin: '6px 2px 16px' } },
          _t('Las alertas se evalúan mientras RaxoShell está abierta (también minimizada). Avisan una vez al empezar y otra al resolverse.')),
        activeBox,
        logBox),
      h('div', { class: 'm-foot' },
        h('span', { class: 'spacer' }),
        h('button', { type: 'button', class: 'btn', onclick: () => { dlg.close(); dlg.remove(); } }, _t('Cancelar')),
        h('button', { type: 'submit', class: 'btn primary' }, _t('Guardar')))));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    dlg.showModal();
  },
};

function timeAgo(t) {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return _t('hace un momento');
  if (s < 3600) return _t('hace {0} min', Math.round(s / 60));
  if (s < 86400) return _t('hace {0} h', Math.round(s / 3600));
  return _t('hace {0} d', Math.round(s / 86400));
}

/* Pantalla de Ajustes generales (⌘,). Los cambios se guardan al momento. */

// ¿Está instalada la fuente? (document.fonts.check da true con fuentes inexistentes): se compara el ancho del texto.
function fontInstalled(name) {
  const c = (fontInstalled.c = fontInstalled.c || document.createElement('canvas').getContext('2d'));
  const sample = 'mmmmmmmmmmlli10OO@#';
  return ['monospace', 'serif'].some((base) => {
    c.font = `40px ${base}`;
    const w0 = c.measureText(sample).width;
    c.font = `40px '${name}', ${base}`;
    return c.measureText(sample).width !== w0;
  });
}

const SettingsView = {
  async mount(view) {
    const route = State.route;
    const [s, info, data, loginItem] = await Promise.all([api.app.settings(), api.app.info(), api.app.dataInfo(), api.app.loginItem().catch(() => false)]);
    if (State.route !== route) return; // ya se navegó a otra pantalla
    this.s = s;
    const saved = h('span', { class: 'set-saved' });
    let savedTimer;
    const save = async (patch) => {
      this.s = await api.app.saveSettings({ ...this.s, ...patch });
      App.applySettings(this.s);
      saved.textContent = _t('Guardado');
      saved.classList.add('on');
      clearTimeout(savedTimer);
      savedTimer = setTimeout(() => saved.classList.remove('on'), 1400);
    };
    const select = (key, opts, cast = (v) => v) => {
      const el = h('select', { onchange: () => save({ [key]: cast(el.value) }) },
        ...opts.map(([v, label]) => h('option', { value: v, selected: String(s[key]) === String(v) }, label)));
      return el;
    };
    const row = (title, hint, control) => h('div', { class: 'set-row' },
      h('div', { class: 'set-label' }, h('div', {}, title), hint ? h('div', { class: 'set-hint' }, hint) : null),
      h('div', { class: 'set-control' }, control));
    const section = (title, ...rows) => h('section', { class: 'set-section' }, h('h3', {}, title), h('div', { class: 'set-card' }, ...rows));

    // Terminal: tamaño con vista previa
    const preview = h('div', { class: 'set-term-preview', style: { fontSize: s.termFontSize + 'px' } },
      h('div', {}, h('span', { class: 'p-user' }, _t('ubuntu@servidor')), ':', h('span', { class: 'p-dir' }, '~/app'), '$ systemctl status nginx'),
      h('div', {}, h('span', { class: 'p-err' }, 'Failed'), ' to start worker · ', h('span', { class: 'p-warn' }, 'warning'), ': disk 91%'));
    preview.style.fontFamily = termFont(s.termFontFamily);
    const sizeVal = h('span', { class: 'set-val' }, s.termFontSize + ' pt');
    const size = h('input', { type: 'range', min: 10, max: 22, step: 1, value: s.termFontSize,
      oninput: () => { preview.style.fontSize = size.value + 'px'; sizeVal.textContent = size.value + ' pt'; },
      onchange: () => save({ termFontSize: Number(size.value) }) });
    const blink = h('input', { type: 'checkbox', checked: s.termCursorBlink, onchange: () => save({ termCursorBlink: blink.checked }) });
    const paintPreview = (key) => {
      const t = termTheme(key).theme;
      Object.assign(preview.style, { background: t.background, color: t.foreground, borderColor: termTheme(key).light ? '#d0d7de' : '' });
      preview.querySelector('.p-user').style.color = t.green;
      preview.querySelector('.p-dir').style.color = t.blue;
      preview.querySelector('.p-err').style.color = t.red;
      preview.querySelector('.p-warn').style.color = t.yellow;
    };
    // Galería de temas: cada tarjeta es una mini terminal con sus colores.
    const themeGrid = h('div', { class: 'theme-grid' });
    const autoCard = () => {
      const d = TERM_THEMES.raxoshell.theme;
      const l = TERM_THEMES.githublight.theme;
      const half = (t) => h('div', { style: { background: t.background, color: t.foreground, padding: '8px 9px' } },
        h('div', {}, h('span', { style: { color: t.green } }, 'user'), '$ ls'),
        h('div', {}, h('span', { style: { color: t.red } }, 'err'), ' ', h('span', { style: { color: t.blue } }, 'ok')));
      return h('button', { class: 'theme-card' + ((this.s.termTheme || 'auto') === 'auto' ? ' on' : ''), title: _t('Sigue la apariencia de la app'),
        onclick: async () => { await save({ termTheme: 'auto' }); renderThemes(); paintPreview('auto'); } },
        h('div', { class: 'theme-mini theme-auto' }, half(d), half(l)),
        h('span', { class: 'theme-name' }, _t('Automático')));
    };
    const renderThemes = () => themeGrid.replaceChildren(autoCard(), ...Object.entries(TERM_THEMES).map(([key, th]) => {
      const t = th.theme;
      return h('button', { class: 'theme-card' + ((this.s.termTheme || 'auto') === key ? ' on' : ''), title: th.name,
        onclick: async () => { await save({ termTheme: key }); renderThemes(); paintPreview(key); } },
        h('div', { class: 'theme-mini', style: { background: t.background, color: t.foreground } },
          h('div', {}, h('span', { style: { color: t.green } }, 'user@srv'), ':', h('span', { style: { color: t.blue } }, '~'), '$ ls'),
          h('div', {}, h('span', { style: { color: t.red } }, 'error'), ' ', h('span', { style: { color: t.yellow } }, 'warn'), ' ', h('span', { style: { color: t.magenta } }, 'ok')),
          h('div', { class: 'theme-swatches' }, ...['red', 'green', 'yellow', 'blue', 'magenta', 'cyan'].map((c) => h('i', { style: { background: t[c] } })))),
        h('span', { class: 'theme-name' }, th.name));
    }));
    renderThemes();
    const fontSel = h('select', { onchange: () => { preview.style.fontFamily = termFont(fontSel.value); save({ termFontFamily: fontSel.value }); } },
      ...TERM_FONTS.filter(([name]) => (IS_LINUX ? ['DejaVu Sans Mono', 'Ubuntu Mono', 'Liberation Mono'] : IS_WIN ? ['Cascadia Mono', 'Consolas', 'Courier New'] : ['SF Mono', 'Menlo', 'Monaco', 'Courier New']).includes(name) || fontInstalled(name))
        .map(([name]) => h('option', { value: name, selected: (TERM_FONTS.some((f) => f[0] === s.termFontFamily) ? s.termFontFamily : TERM_FONTS[0][0]) === name }, name)));

    // Datos
    const histInfo = h('span', {});
    const renderHist = (d) => {
      histInfo.textContent = d.history.rows
        ? _t('{0} · desde {1} (se guardan {2} días)', fmtBytes(d.history.size), new Date(d.history.since).toLocaleDateString(locale(), { day: 'numeric', month: 'short' }), d.history.keepDays)
        : _t('Vacío');
    };
    renderHist(data);
    const store = info.mas ? 'App Store' : _t('descarga directa');

    paintPreview(s.termTheme || 'auto');
    view.append(
      h('div', { class: 'header' }, h('div', {}, h('h1', {}, _t('Ajustes')), h('div', { class: 'sub' }, _t('Los cambios se guardan al momento'))), h('span', { class: 'spacer' }), saved),
      h('div', { class: 'tab-body' }, h('div', { class: 'set-wrap' },
        h('div', { class: 'set-about' },
          h('img', { src: 'icon.png', alt: '', width: 72, height: 72 }),
          h('div', {},
            h('div', { class: 'set-app' }, info.name || 'RaxoShell'),
            h('div', { class: 'set-hint' }, _t('Versión {0} · {1}', info.version, store)),
            h('div', { class: 'set-hint faint' }, `Electron ${info.electron} · Chromium ${info.chrome.split('.')[0]}`)),
          h('span', { class: 'spacer' }),
          h('div', { class: 'set-about-btns' },
            h('button', { type: 'button', class: 'btn small', onclick: () => AboutView.open() }, icon('info'), _t('Acerca de y créditos')),
            h('button', { type: 'button', class: 'btn small', onclick: () => AboutView.open('licenses') }, icon('scale'), _t('Licencias')),
            h('button', { type: 'button', class: 'btn small', onclick: () => AboutView.open('sponsors') }, icon('heart'), _t('Apoyar')))),

        section('General',
          row(_t('Apariencia'), _t('«Automático» sigue al modo claro u oscuro de macOS.'),
            h('div', { class: 'seg' }, ...[['auto', _t('Automático'), 'refresh'], ['light', _t('Claro'), 'sun'], ['dark', _t('Oscuro'), 'moon']].map(([v, l, ic]) =>
              h('button', { class: 'seg-btn' + ((this.s.appearance || 'auto') === v ? ' on' : ''), onclick: async (e) => {
                await save({ appearance: v });
                e.currentTarget.parentNode.querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('on', b === e.currentTarget));
              } }, icon(ic), l)))),
          row(_t('Idioma'), _t('«Automático» usa el idioma de tu Mac. Al cambiarlo se recarga la ventana.'), (() => {
            const el = h('select', { onchange: async () => {
              const open = Terms.sessions.length + LogHub.streams.length;
              if (open && !confirm(_t('Para cambiar el idioma se recarga la ventana y se cerrarán las {0} terminales o logs abiertos. ¿Continuar?', open))) {
                el.value = this.s.language || 'auto';
                return;
              }
              await api.app.saveSettings({ ...this.s, language: el.value });
              location.reload();
            } },
              ...[['auto', _t('Automático (idioma del Mac)')], ['es', 'Español'], ['en', 'English']].map(([v, l]) =>
                h('option', { value: v, selected: (s.language || 'auto') === v }, l)));
            return el;
          })()),
          row(_t('Modo'), _t('«Solo terminal»: una app de terminales SSH, sin vigilar métricas ni alertas en segundo plano (gasta menos). Al cambiar se recarga la ventana.'),
            h('div', { class: 'seg' }, ...[['full', _t('Completo'), 'grid'], ['terminal', _t('Solo terminal'), 'terminal']].map(([v, l, ic]) =>
              h('button', { class: 'seg-btn' + ((this.s.appMode || 'full') === v ? ' on' : ''), onclick: async () => {
                if ((this.s.appMode || 'full') === v) return;
                const open = Terms.sessions.length;
                if (open && !confirm(_t('Se recargará la ventana y se cerrarán las {0} terminales abiertas. ¿Continuar?', open))) return;
                await api.app.saveSettings({ ...this.s, appMode: v });
                try { sessionStorage.setItem('profile.switched', JSON.stringify({ route: { view: v === 'terminal' ? 'terminals' : 'overview' }, name: Profiles.active?.name })); } catch { /* sin almacenamiento */ }
                location.reload();
              } }, icon(ic), l)))),
          row(_t('Al abrir la app'), _t('Qué pantalla se muestra al arrancar'), select('startView', [['overview', _t('Vista general')], ['last', _t('Donde lo dejé')]])),
          row(_t('Actualizar métricas cada'), _t('Más tiempo = menos tráfico SSH y menos batería. Las gráficas en vivo siempre muestran 6 minutos.'),
            select('pollSeconds', [2, 3, 5, 10, 30].map((n) => [n, _t('{0} segundos', n)]), Number))),

        section('Terminal',
          h('div', { class: 'set-row set-col' }, h('div', { class: 'set-label' }, _t('Tema de colores')), themeGrid),
          row(_t('Tipo de letra'), _t('Solo aparecen las fuentes instaladas en este Mac.'), fontSel),
          row(_t('Tamaño de letra'), null, h('div', { class: 'set-range' }, size, sizeVal)),
          h('div', { class: 'set-row' }, preview),
          row(_t('Forma del cursor'), null, select('termCursorStyle', [['block', _t('Bloque ▇')], ['bar', _t('Barra ▏')], ['underline', _t('Subrayado ▁')]])),
          row(_t('Historial por terminal'), _t('Líneas que puedes volver a ver con el scroll. Más líneas usan más memoria (~2 MB por cada 1.000 en una terminal ancha).'),
            select('termScrollback', [[1000, _t('1.000 líneas')], [5000, _t('5.000 líneas')], [10000, _t('10.000 líneas')], [20000, _t('20.000 líneas')]], Number)),
          row(_t('Cursor parpadeante'), null, blink),
          row(_t('Una conexión SSH por terminal'), _t('Cada terminal es una sesión nueva, como «ssh» en la Terminal del Mac: muestra el mensaje de bienvenida del servidor. Desactívalo para abrirlas al instante dentro de la conexión que ya está abierta.'),
            (() => { const c = h('input', { type: 'checkbox', checked: s.termNewConnection !== false, onchange: () => save({ termNewConnection: c.checked }) }); return c; })()),
          row(_t('Eco predictivo'), _t('Se activa o desactiva en cada servidor (Configurar → SSH).'), h('span', { class: 'faint' }, _t('Por servidor')))),

        Profiles.settingsSection(section, row),

        this.menuBarSection(s, save, row, section, loginItem),

        section(_t('Alertas'),
          row(_t('Avisos de CPU, memoria, disco, servicios y contenedores'), _t('Umbrales, notificaciones de macOS e historial de alertas.'),
            h('button', { class: 'btn', onclick: () => AlertSettings.open() }, icon('bell'), _t('Configurar alertas…')))),

        info.mas ? null : Updates.settingsSection(section, row, s, save, info),

        section(_t('Datos y privacidad'),
          h('div', { class: 'set-row set-note' }, icon('lock'),
            h('div', {}, _t('Tus servidores se guardan solo en este Mac. Las contraseñas, passphrases y claves importadas van cifradas con el Llavero de macOS. RaxoShell no envía tus datos a ningún sitio: solo se conecta a tus servidores y, si lo dejas activado, consulta en GitHub si hay una versión nueva.'))),
          row(_t('Copia de la configuración'), _t('Servidores, perfiles, llavero, comandos, túneles y ajustes en un archivo cifrado con contraseña. Para pasar RaxoShell a otro Mac.'),
            h('div', { class: 'set-inline' },
              h('button', { class: 'btn', onclick: () => Backup.importFlow() }, icon('upload'), _t('Importar…')),
              h('button', { class: 'btn', onclick: () => Backup.exportDialog() }, icon('download'), _t('Exportar…')))),
          row(_t('Historial de métricas'), histInfo,
            h('button', { class: 'btn danger', onclick: async () => {
              if (!confirm(_t('¿Borrar el historial de métricas de todos los servidores?\n\nLas gráficas de 1 h / 24 h / 7 días empezarán de cero. No afecta a los servidores.'))) return;
              await api.app.clearHistory();
              renderHist(await api.app.dataInfo());
              for (const k of Object.keys(State.history)) State.history[k] = [];
              toast(_t('Historial borrado'));
            } }, icon('trash'), _t('Borrar…'))),
          row(_t('Carpeta de datos'), h('span', { class: 'mono set-path' }, data.dir.replace(/^\/Users\/[^/]+/, '~')),
            h('button', { class: 'btn', onclick: () => api.app.revealData() }, icon('folderOpen'), _t('Abrir en Finder')))),

        Keys.settingsSection(section, save))));
  },
  unmount() { Keys.stopRecording?.(); },
  update() {},
  renderProfiles() { Profiles.renderSettings?.(); },

  // Ajustes → Barra de menús: mostrar/ocultar el widget y qué enseña. Cada cambio se ve al momento en el widget.
  menuBarSection(s, save, row, section, loginItem) {
    const tr = () => this.s.tray || {};
    const saveTray = (patch) => save({ tray: { ...tr(), ...patch } });
    const box = (checked, onchange) => { const c = h('input', { type: 'checkbox', checked, onchange: () => onchange(c.checked) }); return c; };
    // botones que se activan/desactivan (métricas, accesos)
    const toggles = (key, options) => {
      const wrap = h('div', { class: 'set-toggles' });
      const paint = () => wrap.replaceChildren(...options.map(([v, label, ic]) => {
        const on = (tr()[key] || []).includes(v);
        return h('button', { class: 'set-toggle' + (on ? ' on' : ''), onclick: async () => {
          const cur = tr()[key] || [];
          await saveTray({ [key]: on ? cur.filter((x) => x !== v) : [...cur, v] });
          paint();
        } }, ic ? icon(ic) : null, label);
      }));
      paint();
      return wrap;
    };
    const serverSel = h('select', { onchange: () => saveTray({ badgeServer: serverSel.value }) },
      ...State.servers.map((x) => h('option', { value: x.id, selected: (tr().badgeServer || State.servers[0]?.id) === x.id }, x.name)));
    const badgeSel = h('select', { onchange: () => { serverSel.hidden = badgeSel.value !== 'cpu'; saveTray({ badge: badgeSel.value, badgeServer: serverSel.value || null }); } },
      ...[['issues', _t('Nº de avisos (alertas + sin conexión)')], ['offline', _t('Nº de servidores sin conexión')], ['cpu', _t('CPU de un servidor')], ['none', _t('Nada, solo el icono')]]
        .map(([v, l]) => h('option', { value: v, selected: (tr().badge || 'issues') === v }, l)));
    serverSel.hidden = badgeSel.value !== 'cpu';
    const layoutSeg = h('div', { class: 'seg' }, ...[['detailed', _t('Detallado'), 'layout2'], ['compact', _t('Compacto'), 'logs']].map(([v, l, ic]) =>
      h('button', { class: 'seg-btn' + ((tr().layout || 'detailed') === v ? ' on' : ''), onclick: async (e) => {
        const btn = e.currentTarget;
        await saveTray({ layout: v });
        btn.parentNode.querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('on', b === btn));
      } }, icon(ic), l)));
    const hiddenList = h('div', { class: 'set-servers' }, ...(State.servers.length ? State.servers.map((x) =>
      h('label', { class: 'set-srv' },
        box(!(tr().hidden || []).includes(x.id), (on) => {
          const cur = tr().hidden || [];
          saveTray({ hidden: on ? cur.filter((i) => i !== x.id) : [...cur, x.id] });
        }),
        h('span', { class: 'dot ' + (State.status[x.id]?.state || 'connecting') }), x.name)) : [h('span', { class: 'faint' }, _t('Aún no has añadido servidores.'))]));
    const login = box(loginItem, async (on) => {
      const now = await api.app.setLoginItem(on);
      login.checked = now;
    });
    const opts = [
      row(_t('Junto al icono'), _t('Lo que aparece al lado del icono en la barra de menús.'), h('div', { class: 'set-inline' }, badgeSel, serverSel)),
      row(_t('Diseño'), _t('Compacto: una línea por servidor, ideal si tienes muchos.'), layoutSeg),
      h('div', { class: 'set-row set-col' }, h('div', { class: 'set-label' }, _t('Métricas')),
        toggles('metrics', [['cpu', 'CPU', 'cpu'], ['ram', 'RAM', 'memory'], ['disk', _t('Disco'), 'disk'], ['net', _t('Red'), 'activity'], ['load', _t('Carga'), 'gauge']])),
      h('div', { class: 'set-row set-col' }, h('div', { class: 'set-label' }, _t('Botones de acceso rápido'), h('div', { class: 'set-hint' }, _t('Aparecen al pasar el ratón sobre un servidor y abren esa pestaña.'))),
        toggles('actions', [['terminal', _t('Terminal'), 'terminal'], ['archivos', _t('Archivos'), 'folder'], ['servicios', _t('Servicios'), 'services'],
          ['docker', 'Docker', 'box'], ['postgres', 'Postgres', 'database'], ['redis', 'Redis', 'layers']])),
      h('div', { class: 'set-row set-col' }, h('div', { class: 'set-label' }, _t('Servidores en el panel')), hiddenList),
    ];
    const show = box(s.menuBar !== false, async (on) => {
      await save({ menuBar: on });
      for (const el of opts) el.classList.toggle('set-off', !on);
    });
    for (const el of opts) el.classList.toggle('set-off', s.menuBar === false);
    const sec = section(_t('Barra de menús'),
      row(_t('Mostrar en la barra de menús'), _t('Icono junto al reloj con el estado de tus servidores y acceso rápido a terminal, archivos y servicios.'), show),
      row(_t('Abrir RaxoShell al iniciar sesión'), _t('Para tener el widget siempre disponible al encender el Mac.'), login),
      ...opts);
    sec.id = 'set-menubar';
    if (State.route.section === 'menubar') requestAnimationFrame(() => sec.scrollIntoView({ block: 'start' }));
    return sec;
  },
};
