/* Pestaña Docker: contenedores con uso de CPU/RAM, acciones y logs. */
const DockerView = {
  ctxs: {},
  timer: null,
  current: null,

  ctx(id) {
    if (this.ctxs[id]) return this.ctxs[id];
    const c = { id, items: [], mode: 'running', log: null, loaded: false, busy: {}, error: null, section: lsGet('docker.section', 'containers'), extra: {} };
    c.search = h('input', { type: 'text', class: 'search', placeholder: _t('Buscar contenedor o imagen…'), oninput: () => this.render(id) });
    c.seg = h('div', { class: 'seg' });
    c.updated = h('span', { class: 'faint', style: { fontSize: '11.5px' } });
    c.list = h('div', { class: 'ops-list' });
    c.logSlot = h('div', { class: 'log-slot' });
    c.secSeg = h('div', { class: 'seg' }, ...[['containers', _t('Contenedores'), 'box'], ['stacks', 'Stacks', 'layers'], ['images', _t('Imágenes'), 'file'], ['volumes', _t('Volúmenes'), 'database']].map(([k, l, ic]) =>
      h('button', { class: 'seg-btn' + (c.section === k ? ' on' : ''), 'data-k': k, onclick: () => { c.section = k; lsSet('docker.section', k); this.paintSection(id); } }, icon(ic), l)));
    c.ctrTools = h('div', { class: 'ops-tools' }, c.search, c.seg);
    c.root = h('div', { class: 'ops' },
      h('div', { class: 'ops-bar' },
        c.secSeg, c.ctrTools,
        h('span', { class: 'spacer' }),
        c.updated,
        h('button', { class: 'btn', title: _t('Ver cuánto ocupa Docker y liberar espacio'), onclick: () => this.pruneDialog(id) }, icon('eraser'), _t('Limpiar…')),
        h('button', { class: 'btn icon', title: _t('Actualizar'), onclick: () => (c.section === 'containers' ? this.load(id) : this.loadSection(id, true)) }, icon('refresh'))),
      c.list,
      c.logSlot);
    this.ctxs[id] = c;
    return c;
  },

  mount(root, id) {
    const c = this.ctx(id);
    this.current = id;
    root.append(c.root);
    if (c.section !== 'containers') this.paintSection(id);
    else if (c.loaded) this.render(id);
    else c.list.replaceChildren(h('div', { class: 'empty' }, _t('Cargando contenedores…')));
    c.ctrTools.style.display = c.section === 'containers' ? '' : 'none';
    this.load(id);
    clearInterval(this.timer);
    this.timer = setInterval(() => this.current === id && this.load(id, true), 6000);
  },

  unmount() {
    clearInterval(this.timer);
    this.current = null;
  },

  // Primero la lista (rápida); el uso de CPU/RAM (docker stats tarda ~2 s) llega después.
  async load(id, silent = false) {
    const c = this.ctx(id);
    if (c.loading) {
      if (!silent) c.wantInteractive = true; // la precarga en curso no puede pedir sudo: reintentar al terminar
      return;
    }
    c.loading = true;
    try {
      c.items = silent ? await api.docker.list(id) : await Sudo.run(id, () => api.docker.list(id));
      c.loaded = true;
      c.error = null;
      this.mergeStats(c);
      c.updated.textContent = _t('Actualizado ') + new Date().toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    } catch (err) {
      c.loading = false;
      if (err.code === 'NEED_SUDO' && silent) {
        if (c.wantInteractive) { c.wantInteractive = false; this.load(id); }
        return;
      }
      c.error = err;
      if (this.current === id) this.render(id);
      return;
    }
    c.loading = false;
    c.wantInteractive = false;
    if (this.current === id) this.render(id);
    this.loadStats(id);
  },

  async loadStats(id) {
    const c = this.ctx(id);
    if (c.statsLoading || !c.items.some((x) => x.state === 'running')) return;
    c.statsLoading = true;
    try {
      c.stats = await api.docker.stats(id);
      this.mergeStats(c);
      if (this.current === id) this.render(id);
    } catch { /* sin estadísticas: se muestra igual la lista */ }
    c.statsLoading = false;
  },

  mergeStats(c) {
    for (const x of c.items) {
      const s = c.stats && c.stats[x.id];
      if (s && x.state === 'running') Object.assign(x, s);
    }
  },

  prefetch(id) {
    const c = this.ctx(id);
    if (!c.loaded && !c.loading) this.load(id, true);
  },

  // Contenedores | Stacks | Imágenes | Volúmenes
  paintSection(id) {
    const c = this.ctx(id);
    c.secSeg.querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('on', b.dataset.k === c.section));
    c.ctrTools.style.display = c.section === 'containers' ? '' : 'none';
    if (c.section === 'containers') return this.render(id);
    this.loadSection(id);
  },

  async loadSection(id, force = false) {
    const c = this.ctx(id);
    const sec = c.section;
    if (!c.extra[sec]) c.list.replaceChildren(h('div', { class: 'empty' }, _t('Cargando…')));
    else this.renderSection(id);
    if (c.extra[sec] && !force && Date.now() - c.extra[sec].t < 5000) return;
    try {
      const fn = { stacks: api.docker.stacks, images: api.docker.images, volumes: api.docker.volumes }[sec];
      const data = await Sudo.run(id, () => fn(id));
      c.extra[sec] = { t: Date.now(), data };
    } catch (e) {
      if (e.code !== 'CANCELLED') c.extra[sec] = { t: Date.now(), error: e };
    }
    if (c.section === sec && c.root.isConnected) this.renderSection(id);
  },

  renderSection(id) {
    const c = this.ctx(id);
    const x = c.extra[c.section];
    if (!x) return;
    if (x.error) {
      c.list.replaceChildren(h('div', { class: 'empty' }, h('h2', {}, x.error.code === 'NO_DOCKER' ? _t('Docker no está instalado') : _t('No se pudo leer Docker')), h('p', {}, x.error.message)));
      return;
    }
    if (c.section === 'stacks') return this.renderStacks(id, x.data);
    if (c.section === 'images') return this.renderImages(id, x.data);
    if (c.section === 'volumes') return this.renderVolumes(id, x.data);
  },

  renderStacks(id, list) {
    const c = this.ctx(id);
    if (!list.length) {
      c.list.replaceChildren(h('div', { class: 'empty' }, h('h2', {}, _t('No hay stacks de compose')), h('p', {}, _t('Aquí aparecen los proyectos levantados con docker compose.'))));
      return;
    }
    c.list.replaceChildren(h('div', { class: 'dk-stacks' }, ...list.map((s) => {
      const all = s.services.length;
      const up = s.running;
      const act = (action, label, ic, cls = '') => h('button', { class: 'btn small ' + cls, onclick: () => this.compose(id, s, action, label) }, icon(ic), label);
      return h('div', { class: 'dk-stack' + (up === all ? ' up' : up ? ' partial' : ' down') },
        h('div', { class: 'dk-shead' },
          h('span', { class: 'dot ' + (up === all ? 'online' : up ? 'connecting' : 'idle') }),
          h('b', {}, s.project), h('span', { class: 'faint' }, _t('{0} de {1} en marcha', up, all)),
          h('span', { class: 'spacer' }),
          h('button', { class: 'btn small', onclick: () => this.openLogTarget(id, 'compose', s.project, _t('Logs · {0}', s.project)) }, icon('logs'), 'Logs'),
          up ? act('restart', _t('Reiniciar'), 'refresh') : null,
          act('update', _t('Actualizar'), 'download'),
          up ? act('stop', _t('Detener'), 'stop') : act('up', _t('Levantar'), 'play'),
          h('button', { class: 'btn icon small ghost', title: _t('Más'), onclick: (e) => {
            const r = e.currentTarget.getBoundingClientRect();
            FilesView.openMenu([
              { icon: 'play', label: _t('Levantar (up -d)'), run: () => this.compose(id, s, 'up', _t('Levantar')) },
              { icon: 'download', label: _t('Actualizar imágenes y recrear (pull + up)'), run: () => this.compose(id, s, 'update', _t('Actualizar')) },
              { icon: 'folderOpen', label: _t('Abrir la carpeta en Archivos'), disabled: !s.workdir, run: () => { App.go({ view: 'server', id, tab: 'archivos' }); setTimeout(() => FilesView.go(id, s.workdir), 50); } },
              '-',
              { icon: 'trash', label: _t('Bajar el stack (down)…'), danger: true, run: () => this.compose(id, s, 'down', _t('Bajar')) },
            ], r.right, r.bottom + 4, { alignRight: true });
          } }, icon('more'))),
        h('div', { class: 'faint mono dk-path' }, [s.workdir, ...s.files.map((f) => f.replace(s.workdir + '/', ''))].filter(Boolean).join(' · ')),
        h('div', { class: 'dk-services' }, ...s.services.map((v) => h('span', { class: 'chip ' + (v.state === 'running' ? 'ok' : 'muted'), title: `${v.name} · ${v.image}` },
          h('span', { class: 'dot ' + (v.state === 'running' ? 'online' : 'idle') }), v.service))));
    })));
  },

  async compose(id, s, action, label) {
    const warn = { down: _t('¿Bajar el stack «{0}»? Se detienen y eliminan sus contenedores y redes (los volúmenes con datos se conservan).', s.project),
      stop: _t('¿Detener el stack «{0}»?', s.project), update: _t('¿Actualizar «{0}»? Descarga las imágenes nuevas y recrea los contenedores que cambien (puede cortar el servicio unos segundos).', s.project) }[action];
    if (warn && !confirm(warn)) return;
    try {
      const { command, sudo } = await api.docker.composeCommand(id, s.project, action);
      await TaskRun.open({ id, title: `${label} · ${s.project}`, command, sudo });
    } catch (e) { toast(e.message, true); }
    this.loadSection(id, true);
  },

  renderImages(id, list) {
    const c = this.ctx(id);
    if (!list.length) { c.list.replaceChildren(h('div', { class: 'empty' }, _t('No hay imágenes'))); return; }
    const unused = list.filter((x) => !x.used).length;
    c.list.replaceChildren(
      h('div', { class: 'dk-info faint' }, tn(list.length, '{0} imagen', '{0} imágenes'), ' · ', tn(unused, '{0} sin usar', '{0} sin usar')),
      h('table', { class: 'data ops-table' },
        h('thead', {}, h('tr', {}, h('th', {}, _t('Imagen')), h('th', {}, 'ID'), h('th', {}, _t('Tamaño')), h('th', {}, _t('Creada')), h('th', {}, _t('Uso')), h('th', {}))),
        h('tbody', {}, ...list.map((x) => h('tr', {},
          h('td', { class: 'mono strong' }, x.repo === '<none>' ? h('span', { class: 'faint' }, _t('(sin nombre)')) : `${x.repo}:${x.tag}`),
          h('td', { class: 'mono faint' }, x.short),
          h('td', {}, x.size), h('td', { class: 'faint' }, x.created),
          h('td', {}, x.used ? h('span', { class: 'chip ok' }, _t('en uso')) : h('span', { class: 'chip muted' }, _t('sin usar'))),
          h('td', { class: 'actions' }, h('button', { class: 'btn small danger', disabled: x.used, title: x.used ? _t('La usa algún contenedor') : _t('Borrar la imagen'),
            onclick: async () => {
              if (!confirm(_t('¿Borrar la imagen {0}?', x.repo === '<none>' ? x.short : `${x.repo}:${x.tag}`))) return;
              try { await Sudo.run(id, () => api.docker.remove(id, 'image', x.repo === '<none>' || x.tag === '<none>' ? x.id : `${x.repo}:${x.tag}`)); toast(_t('Imagen borrada')); } catch (e) { if (e.code !== 'CANCELLED') toast(e.message, true); }
              this.loadSection(id, true);
            } }, icon('trash'))))))));
  },

  renderVolumes(id, list) {
    const c = this.ctx(id);
    if (!list.length) { c.list.replaceChildren(h('div', { class: 'empty' }, _t('No hay volúmenes'))); return; }
    c.list.replaceChildren(
      h('div', { class: 'dk-info faint' }, _t('Los volúmenes guardan los datos de los contenedores (bases de datos, subidas…). Borrar uno borra sus datos para siempre.')),
      h('table', { class: 'data ops-table' },
        h('thead', {}, h('tr', {}, h('th', {}, _t('Volumen')), h('th', {}, 'Driver'), h('th', {}, _t('Lo usa')), h('th', {}))),
        h('tbody', {}, ...list.map((v) => h('tr', {},
          h('td', {}, h('div', { class: 'mono strong' }, v.name.length > 40 ? v.name.slice(0, 12) + '…' : v.name), v.compose ? h('div', { class: 'faint', style: { fontSize: '11px' } }, 'compose · ' + v.compose) : null),
          h('td', { class: 'faint' }, v.driver),
          h('td', {}, v.usedBy.length ? v.usedBy.join(', ') : h('span', { class: 'chip muted' }, _t('sin usar'))),
          h('td', { class: 'actions' }, h('button', { class: 'btn small danger', disabled: v.usedBy.length > 0, title: v.usedBy.length ? _t('Lo usa algún contenedor') : _t('Borrar el volumen y sus datos'),
            onclick: async () => {
              const typed = await askText({ title: _t('Borrar el volumen'), label: _t('Se borran para siempre los datos de «{0}». Escribe su nombre para confirmar.', v.name), ok: _t('Borrar') });
              if (typed !== v.name) { if (typed) toast(_t('El nombre no coincide'), true); return; }
              try { await Sudo.run(id, () => api.docker.remove(id, 'volume', v.name)); toast(_t('Volumen borrado')); } catch (e) { if (e.code !== 'CANCELLED') toast(e.message, true); }
              this.loadSection(id, true);
            } }, icon('trash'))))))));
  },

  // Cuánto ocupa Docker y limpieza
  async pruneDialog(id) {
    let df;
    try { df = await Sudo.run(id, () => api.docker.df(id)); } catch (e) { if (e.code !== 'CANCELLED') toast(e.message, true); return; }
    const by = Object.fromEntries(df.map((x) => [x.type, x]));
    const opts = [
      ['containers', _t('Contenedores detenidos'), by.Containers, false],
      ['images', _t('Imágenes que no usa ningún contenedor'), by.Images, false],
      ['cache', _t('Caché de compilación (build)'), by['Build Cache'], false],
      ['networks', _t('Redes sin usar'), null, false],
      ['volumes', _t('Volúmenes sin usar (¡borra datos!)'), by['Local Volumes'], true],
    ];
    const dlg = h('dialog', { class: 'small-dialog dk-prune' });
    const boxes = {};
    const close = () => { dlg.close(); dlg.remove(); };
    dlg.append(h('form', { onsubmit: async (e) => {
      e.preventDefault();
      const what = Object.entries(boxes).filter(([, b]) => b.checked).map(([k]) => k);
      if (!what.length) return;
      if (what.includes('volumes') && !confirm(_t('Vas a borrar los volúmenes que ningún contenedor usa, con sus datos. ¿Seguro?'))) return;
      close();
      try {
        const { command, sudo } = await api.docker.pruneCommand(id, what);
        await TaskRun.open({ id, title: _t('Limpiar Docker · {0}', server(id).name), command, sudo, okText: _t('Espacio liberado') });
      } catch (e2) { toast(e2.message, true); }
      const c = this.ctx(id);
      c.extra = {};
      if (c.section === 'containers') this.load(id); else this.loadSection(id, true);
    } },
      h('div', { class: 'm-head' }, _t('Limpiar Docker')),
      h('div', { class: 'm-body' },
        h('table', { class: 'sec-table' }, h('tbody', {}, ...df.map((x) => h('tr', {}, h('td', {}, x.type), h('td', { class: 'faint' }, tn(x.total, '{0} en total', '{0} en total') + (x.active ? ' · ' + _t('{0} en uso', x.active) : '')), h('td', { class: 'num' }, x.size), h('td', { class: 'num faint' }, _t('recuperable: {0}', x.reclaimable)))))),
        h('div', { class: 'dk-pchecks' }, ...opts.map(([k, label, info, danger]) => {
          boxes[k] = h('input', { type: 'checkbox', checked: !danger && k !== 'networks' });
          return h('label', { class: 'prof-radio' + (danger ? ' danger' : '') }, boxes[k], h('span', {}, label, info ? h('span', { class: 'faint' }, ' · ' + info.reclaimable) : null));
        }))),
      h('div', { class: 'm-foot' }, h('span', { class: 'spacer' }),
        h('button', { type: 'button', class: 'btn', onclick: close }, _t('Cancelar')),
        h('button', { type: 'submit', class: 'btn primary' }, icon('eraser'), _t('Limpiar')))));
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
    document.body.append(dlg);
    dlg.showModal();
  },

  // Terminal dentro del contenedor (bash si lo tiene, si no sh)
  async execTerminal(id, x) {
    let mode = { sudo: false };
    try { mode = await api.docker.mode(id); } catch { /* sin datos: sin sudo */ }
    const inner = "sh -c 'command -v bash >/dev/null 2>&1 && exec bash || exec sh'";
    Terms.serverView(id).pendingCmd = ` ${mode.sudo ? 'sudo ' : ''}docker exec -it ${x.name} ${inner}
`;
    App.go({ view: 'server', id, tab: 'terminal' });
  },

  async inspect(id, x) {
    let d;
    try { d = await Sudo.run(id, () => api.docker.inspect(id, x.id)); } catch (e) { if (e.code !== 'CANCELLED') toast(e.message, true); return; }
    const dlg = h('dialog', { class: 'small-dialog dk-inspect' });
    const close = () => { dlg.close(); dlg.remove(); };
    const row = (k, v) => (v || v === 0 ? h('div', { class: 'pd-row' }, h('span', { class: 'faint' }, k), h('span', {}, v)) : null);
    const sec = (title, ...kids) => h('div', { class: 'dk-isec' }, h('h4', {}, title), ...kids);
    dlg.append(h('div', { class: 'm-head' }, d.name, h('span', { class: 'spacer' }), h('button', { class: 'btn icon small ghost', onclick: close }, icon('x'))),
      h('div', { class: 'm-body' },
        row(_t('Imagen'), h('span', { class: 'mono' }, d.image)),
        row(_t('Estado'), d.status + (d.health ? ` · ${d.health}` : '')),
        row(_t('Reinicios'), `${d.restarts} · ${_t('política: {0}', d.restartPolicy)}`),
        row(_t('Arrancó'), d.started ? new Date(d.started).toLocaleString(locale()) : ''),
        row(_t('Comando'), h('span', { class: 'mono' }, d.cmd)),
        row(_t('Carpeta de trabajo'), d.workdir ? h('span', { class: 'mono' }, d.workdir) : null),
        row(_t('Redes'), d.networks.join(', ')),
        d.ports.length ? sec(_t('Puertos'), ...d.ports.map((p) => h('div', { class: 'mono dk-line' }, `${p.port}${p.host ? ' ← ' + p.host : ' ' + _t('(solo interno)')}`))) : null,
        d.mounts.length ? sec(_t('Volúmenes y carpetas'), ...d.mounts.map((m) => h('div', { class: 'mono dk-line' }, `${m.source} → ${m.dest}${m.rw ? '' : ' (ro)'}`, h('span', { class: 'faint' }, ` · ${m.type}`)))) : null,
        d.env.length ? sec(_t('Variables de entorno'), h('div', { class: 'faint', style: { fontSize: '11.5px', marginBottom: '4px' } }, _t('Las que parecen contraseñas se ocultan.')),
          ...d.env.map((e) => h('div', { class: 'mono dk-line' }, h('b', {}, e.k), '=', e.v))) : null));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    dlg.showModal();
  },

  render(id) {
    const c = this.ctx(id);
    if (c.section !== 'containers') return; // otra sección ocupa la lista
    if (c.error && !c.loaded) {
      const e = c.error;
      c.list.replaceChildren(h('div', { class: 'empty' },
        h('h2', {}, e.code === 'NO_DOCKER' ? _t('Docker no está instalado') : _t('No se pudo leer Docker')),
        h('p', {}, e.code === 'NO_DOCKER' ? _t('Este servidor no tiene el comando docker.') : e.message),
        e.code !== 'NO_DOCKER' ? h('button', { class: 'btn', onclick: () => this.load(id) }, icon('refresh'), _t('Reintentar')) : null));
      c.seg.replaceChildren();
      return;
    }
    const running = c.items.filter((x) => x.state === 'running');
    const segs = [['running', _t('En ejecución'), running.length], ['all', _t('Todos'), c.items.length]];
    c.seg.replaceChildren(...segs.map(([k, label, n]) =>
      h('button', { class: 'seg-btn' + (c.mode === k ? ' on' : ''), onclick: () => { c.mode = k; this.render(id); } },
        label, h('span', { class: 'count' }, n))));

    const base = c.mode === 'running' ? running : c.items;
    const f = c.search.value.trim().toLowerCase();
    const rows = base.filter((x) => !f || `${x.name} ${x.image} ${x.compose}`.toLowerCase().includes(f));
    if (!rows.length) {
      c.list.replaceChildren(h('div', { class: 'empty' }, c.items.length ? _t('Sin resultados') : _t('No hay contenedores')));
      return;
    }
    c.list.replaceChildren(h('table', { class: 'data ops-table' },
      h('thead', {}, h('tr', {},
        h('th', { style: { width: '28px' } }), h('th', {}, _t('Contenedor')), h('th', {}, _t('Imagen')), h('th', {}, _t('Estado')),
        h('th', { class: 'num' }, 'CPU'), h('th', {}, _t('Memoria')), h('th', {}, _t('Puertos')), h('th', {}))),
      h('tbody', {}, rows.map((x) => this.row(id, x)))));
  },

  row(id, x) {
    const c = this.ctx(id);
    const busy = c.busy[x.id];
    const running = x.state === 'running';
    const dotCls = running ? 'online' : x.state === 'restarting' || x.state === 'paused' ? 'connecting' : x.state === 'dead' ? 'error' : 'idle';
    const act = (action, label, ic, cls = '') =>
      h('button', { class: `btn small ${cls}`, disabled: !!busy, title: label, onclick: () => this.action(id, x, action) }, icon(ic), label);
    const ports = (x.ports || '').split(',').map((p) => p.trim()).filter((p) => p.includes('->'))
      .map((p) => p.replace(/^0\.0\.0\.0:|^\[::\]:|^:::/, '')).filter((p, i, a) => a.indexOf(p) === i);
    return h('tr', { class: c.log && c.log.target === x.id ? 'sel' : '' },
      h('td', {}, h('span', { class: 'dot ' + dotCls })),
      h('td', {},
        h('div', { class: 'mono strong' }, x.name),
        x.compose ? h('div', { class: 'faint', style: { fontSize: '11px' } }, 'compose · ' + x.compose) : null),
      h('td', { class: 'mono muted ellipsis', title: x.image, style: { maxWidth: '220px' } }, x.image),
      h('td', {}, h('span', { class: 'state ' + (running ? 'ok' : x.state === 'dead' ? 'bad' : '') }, busy ? busy + '…' : x.status)),
      h('td', { class: 'num' }, running ? (x.cpu !== undefined ? `${x.cpu.toFixed(1)}%` : h('span', { class: 'skeleton' })) : '—'),
      h('td', { class: 'mem-cell' }, running ? (x.mem ? [
        h('div', { class: 'faint', style: { fontSize: '11.5px' } }, x.mem.replace(/ \/ .*/, '')),
        bar(x.memPerc)] : h('span', { class: 'skeleton wide' })) : '—'),
      h('td', { class: 'mono faint', style: { fontSize: '11.5px', whiteSpace: 'nowrap' } }, ports.join(', ') || '—'),
      h('td', { class: 'actions' },
        h('button', { class: 'btn small', onclick: () => this.openLog(id, x) }, icon('logs'), 'Logs'),
        running ? h('button', { class: 'btn small', title: _t('Terminal dentro del contenedor (docker exec)'), onclick: () => this.execTerminal(id, x) }, icon('terminal')) : null,
        running ? act('restart', _t('Reiniciar'), 'refresh') : null,
        running ? act('stop', _t('Detener'), 'stop', 'danger') : act('start', _t('Iniciar'), 'play'),
        h('button', { class: 'btn icon small ghost', title: _t('Más'), onclick: (e) => {
          const r = e.currentTarget.getBoundingClientRect();
          FilesView.openMenu([
            running ? { icon: 'terminal', label: _t('Terminal dentro'), run: () => this.execTerminal(id, x) } : null,
            { icon: 'eye', label: _t('Inspeccionar…'), run: () => this.inspect(id, x) },
            x.state === 'paused' ? { icon: 'play', label: _t('Reanudar'), run: () => this.action(id, x, 'unpause') } : running ? { icon: 'pause', label: _t('Pausar'), run: () => this.action(id, x, 'pause') } : null,
            '-',
            { icon: 'trash', label: _t('Eliminar el contenedor…'), danger: true, disabled: running, hint: running ? _t('detenlo antes') : '', run: () => this.action(id, x, 'rm') },
          ], r.right, r.bottom + 4, { alignRight: true });
        } }, icon('more'))));
  },

  async action(id, x, action) {
    const c = this.ctx(id);
    if (action === 'stop' && !confirm(_t('¿Detener el contenedor {0} en {1}?', x.name, server(id).name))) return;
    if (action === 'rm' && !confirm(_t('¿Eliminar el contenedor {0}? Sus volúmenes con nombre se conservan.', x.name))) return;
    c.busy[x.id] = { start: _t('Iniciando'), stop: _t('Deteniendo'), restart: _t('Reiniciando'), pause: _t('Pausando'), unpause: _t('Reanudando'), rm: _t('Eliminando') }[action];
    this.render(id);
    try {
      await Sudo.run(id, () => api.docker.action(id, x.id, action));
      toast(`${x.name}: ${{ start: _t('iniciado'), stop: _t('detenido'), restart: _t('reiniciado'), pause: _t('pausado'), unpause: _t('reanudado'), rm: _t('eliminado') }[action]}`);
    } catch (err) {
      if (err.code !== 'CANCELLED') toast(err.message, true);
    } finally {
      delete c.busy[x.id];
      await this.load(id);
    }
  },

  openLogTarget(id, kind, target, title) {
    const c = this.ctx(id);
    if (c.log) c.log.panel.destroy();
    const panel = createLogPanel({ id, kind, target, title, onClose: () => { c.log = null; } });
    c.log = { panel, target };
    c.logSlot.replaceChildren(panel.el);
  },

  openLog(id, x) {
    const c = this.ctx(id);
    if (c.log) c.log.panel.destroy();
    const panel = createLogPanel({ id, kind: 'docker', target: x.id, title: _t('Logs · {0}', x.name), onClose: () => { c.log = null; this.render(id); } });
    c.log = { panel, target: x.id };
    c.logSlot.replaceChildren(panel.el);
    this.render(id);
  },

  destroy(id) {
    const c = this.ctxs[id];
    if (c && c.log) c.log.panel.destroy();
    delete this.ctxs[id];
  },
};
