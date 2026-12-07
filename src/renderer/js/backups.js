/* Barra lateral → Copias de seguridad: imagen completa, carpetas, bases de datos y volúmenes Docker de tus servidores,
   guardados en el Mac, en S3 o en otro servidor. Cifradas, incrementales, programadas; y restaurar. */
const BK_TYPES = {
  full: ['server', _t('Imagen completa'), _t('Todo el sistema: archivos, bases de datos (volcadas en limpio) e inventario para reconstruirlo en otro servidor.')],
  folders: ['folder', _t('Carpetas'), _t('Solo las carpetas que elijas (tu web, tu app, /etc…).')],
  databases: ['database', _t('Bases de datos'), _t('Volcados de PostgreSQL, MySQL/MariaDB y Redis, también los que corren en Docker.')],
  docker: ['box', _t('Volúmenes Docker'), _t('Los datos de tus contenedores (/var/lib/docker/volumes).')],
};
const S3_PRESETS = [
  ['Backblaze B2', 's3.us-west-004.backblazeb2.com', 'us-west-004'],
  ['Cloudflare R2', '<cuenta>.r2.cloudflarestorage.com', 'auto'],
  ['Amazon S3', 's3.eu-west-1.amazonaws.com', 'eu-west-1'],
  ['Wasabi', 's3.eu-central-1.wasabisys.com', 'eu-central-1'],
];
const WEEK = [_t('domingo'), _t('lunes'), _t('martes'), _t('miércoles'), _t('jueves'), _t('viernes'), _t('sábado')];

const BackupsView = {
  list: [],
  progress: {},
  inited: false,

  init() {
    if (this.inited) return;
    this.inited = true;
    api.backups.onProgress((id, p) => { this.progress[id] = p; this.paintProgress(id); });
    api.backups.onDone((id, r) => {
      delete this.progress[id];
      if (!r.ok && r.code !== 'CANCELLED' && r.code !== 'NEED_SUDO') toast(_t('La copia falló: {0}', r.error), true);
      this.reload();
    });
  },

  async mount(view) {
    this.init();
    this.body = h('div', { class: 'bk-wrap' });
    view.append(
      h('div', { class: 'header' },
        h('div', {}, h('h1', {}, _t('Copias de seguridad')), h('div', { class: 'sub' }, _t('De tus servidores al Mac, a S3 o a otro servidor · cifradas en este Mac'))),
        h('span', { class: 'spacer' }),
        h('button', { class: 'btn primary', onclick: () => this.edit() }, icon('plus'), _t('Nueva copia'))),
      h('div', { class: 'tab-body' }, this.body));
    await this.reload();
  },
  unmount() {},
  update() {},

  async reload() {
    this.list = await api.backups.list().catch(() => []);
    for (const j of this.list) if (j.running) this.progress[j.id] = j.running;
    if (App.current === this) this.render();
  },

  schedText(j) {
    const s = j.schedule || {};
    if (s.freq === 'daily') return _t('Cada día a las {0}', s.at);
    if (s.freq === 'weekly') return _t('Cada {0} a las {1}', WEEK[s.weekday || 0], s.at);
    return _t('Manual');
  },
  destText(j) {
    const d = j.dest || {};
    if (d.kind === 's3') return `S3 · ${d.bucket}${d.prefix ? '/' + d.prefix : ''}`;
    if (d.kind === 'server') return `${server(d.serverId)?.name || '?'} · ${d.dir}`;
    return (d.path || '').replace(/^\/Users\/[^/]+/, '~');
  },

  render() {
    if (!this.body) return;
    if (!this.list.length) {
      this.body.replaceChildren(h('div', { class: 'term-hub-empty' },
        h('div', { class: 'big' }, icon('download')),
        h('h3', {}, _t('Aún no hay copias de seguridad')),
        h('p', { class: 'muted' }, _t('Copia la imagen completa de un servidor, sus carpetas o sus bases de datos. RaxoShell usa lo que ya tiene el servidor (tar, gzip, pg_dump…): no instala nada.')),
        h('button', { class: 'btn primary', onclick: () => this.edit() }, icon('plus'), _t('Nueva copia'))));
      return;
    }
    this.body.replaceChildren(...this.list.map((j) => this.card(j)));
  },

  card(j) {
    const s = server(j.serverId);
    const [ic, typeLabel] = BK_TYPES[j.type] || BK_TYPES.full;
    const st = j.lastStatus;
    const prog = h('div', { class: 'bk-prog', 'data-id': j.id });
    const more = h('button', { class: 'btn icon small ghost', title: _t('Más') }, icon('more'));
    FilesView.dropdown(more, () => [
      { icon: 'edit', label: _t('Editar…'), run: () => this.edit(j) },
      { icon: 'clock', label: _t('Historial…'), run: () => this.history(j) },
      '-',
      { icon: 'trash', label: _t('Borrar esta copia…'), danger: true, run: async () => {
        if (!confirm(_t('¿Borrar la copia «{0}»? Las copias ya guardadas en el destino no se borran.', j.name))) return;
        await api.backups.remove(j.id).catch((e) => toast(e.message, true));
        this.reload();
      } },
    ]);
    const el = h('div', { class: 'bk-card' + (st === 'error' ? ' err' : '') },
      h('span', { class: 'dt-ic' }, icon(ic)),
      h('div', { class: 'bk-main' },
        h('div', { class: 'bk-title' }, h('b', {}, j.name), h('span', { class: 'chip muted' }, typeLabel),
          j.encrypt ? h('span', { class: 'chip ok', title: _t('Cifrada con contraseña en este Mac') }, icon('lock'), _t('cifrada')) : null,
          j.incremental ? h('span', { class: 'chip info' }, _t('incremental')) : null),
        h('div', { class: 'faint bk-sub' }, `${s?.name || '?'} → ${this.destText(j)} · ${this.schedText(j)}${j.next ? ' · ' + _t('próxima {0}', new Date(j.next).toLocaleString(locale(), { weekday: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })) : ''}`),
        h('div', { class: 'bk-last' },
          !j.lastRun ? h('span', { class: 'faint' }, _t('Todavía no se ha hecho ninguna'))
            : st === 'error' ? h('span', { class: 'err' }, icon('alert'), _t('Falló {0}: {1}', timeAgo(j.lastRun), j.lastError || ''))
              : h('span', { class: st === 'warn' ? 'warn-text' : 'ok-text' }, icon(st === 'warn' ? 'alert' : 'check'), _t('Última {0} · {1}', timeAgo(j.lastRun), fmtBytes(j.lastSize || 0)))),
        prog),
      h('div', { class: 'bk-acts' },
        h('button', { class: 'btn small', onclick: () => this.restore(j) }, icon('refresh'), _t('Restaurar…')),
        h('button', { class: 'btn small primary bk-runbtn', onclick: () => this.run(j) }, icon('play'), _t('Copiar ahora')),
        more));
    requestAnimationFrame(() => this.paintProgress(j.id));
    return el;
  },

  paintProgress(id) {
    const el = this.body?.querySelector(`.bk-prog[data-id="${id}"]`);
    if (!el) return;
    const p = this.progress[id];
    const card = el.closest('.bk-card');
    card?.querySelector('.bk-runbtn')?.toggleAttribute('disabled', !!p);
    if (!p) { el.replaceChildren(); return; }
    const now = Date.now();
    el.__t0 = el.__t0 || now; el.__b0 = el.__b0 ?? p.bytes;
    const rate = (p.bytes - el.__b0) / Math.max(1, (now - el.__t0) / 1000);
    fill(el, h('span', { class: 'sn-spin' }), h('span', {}, p.phase), h('span', { class: 'faint' }, `${fmtBytes(p.bytes)}${rate > 0 ? ' · ' + fmtRate(rate) : ''}`),
      h('button', { class: 'btn small ghost', onclick: () => api.backups.cancel(id) }, _t('Cancelar')));
  },

  async run(j) {
    this.progress[j.id] = { phase: _t('Preparando…'), bytes: 0 };
    this.paintProgress(j.id);
    try {
      const r = await Sudo.run(j.serverId, () => api.backups.run(j.id));
      toast(r.warnings.length ? _t('Copia hecha con avisos: {0}', r.warnings[0]) : _t('Copia hecha · {0} en {1} s', fmtBytes(r.size), Math.round(r.ms / 1000)), !!r.warnings.length);
    } catch (e) {
      delete this.progress[j.id];
      if (e.code !== 'CANCELLED') toast(e.message, true);
    }
    this.reload();
  },

  history(j) {
    const dlg = h('dialog', { class: 'small-dialog bk-hist' });
    const close = () => { dlg.close(); dlg.remove(); };
    dlg.append(h('div', { class: 'm-head' }, _t('Historial · {0}', j.name), h('span', { class: 'spacer' }), h('button', { class: 'btn icon small ghost', onclick: close }, icon('x'))),
      h('div', { class: 'm-body' }, j.history.length ? h('table', { class: 'sec-table' }, h('tbody', {}, ...j.history.map((x) => h('tr', {},
        h('td', {}, new Date(x.at).toLocaleString(locale())),
        h('td', {}, x.level === 'inc' ? _t('incremental') : _t('completa')),
        h('td', { class: x.status === 'error' ? 'err' : x.status === 'warn' ? 'warn-text' : 'ok-text' }, x.status === 'error' ? x.error : x.status === 'warn' ? (x.warnings || [])[0] : 'OK'),
        h('td', { class: 'num' }, x.size ? fmtBytes(x.size) : ''), h('td', { class: 'num faint' }, x.ms ? `${Math.round(x.ms / 1000)} s` : '')))))
        : h('p', { class: 'faint' }, _t('Sin ejecuciones todavía.'))));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    dlg.showModal();
  },

  // ---------- Crear / editar ----------
  edit(j = null) {
    const isNew = !j;
    j = j ? JSON.parse(JSON.stringify(j)) : { type: 'full', dest: { kind: 'local' }, encrypt: true, incremental: false, fullEvery: 7, schedule: { freq: 'daily', at: '03:00', weekday: 0 }, keep: 7, dbs: { postgres: true, mysql: true, redis: true, containers: [] } };
    const dlg = h('dialog', { class: 'small-dialog bkj-dialog' });
    const err = h('span', { class: 'err' });
    const close = () => { dlg.close(); dlg.remove(); };
    const lbl = (t, el, cls = '') => h('label', { class: 'kd-row ' + cls }, h('span', {}, t), el);
    const srv = h('select', { onchange: () => { detect(); paintDest(); } }, ...State.servers.map((s) => h('option', { value: s.id, selected: s.id === (j.serverId || State.route.id) }, s.name)));
    const name = h('input', { type: 'text', value: j.name || '', placeholder: _t('Diaria de producción, web, base de datos…') });
    let type = j.type;
    const typeSeg = h('div', { class: 'bk-types' });
    const typeHint = h('div', { class: 'faint bk-hint' });
    const paths = h('textarea', { rows: 3, class: 'mono', placeholder: '/var/www\n/etc/nginx\n/home/app', spellcheck: false });
    paths.value = (j.paths || []).join('\n');
    const excludes = h('textarea', { rows: 2, class: 'mono', placeholder: '/var/www/cache\n*.log', spellcheck: false });
    excludes.value = (j.excludes || []).join('\n');
    const pathsRow = lbl(_t('Carpetas (una por línea)'), paths);
    const exRow = lbl(_t('Excluir (opcional)'), excludes);
    const dbBox = h('div', { class: 'bk-dbs' });
    const dbRow = h('div', { class: 'kd-row' }, h('span', {}, _t('Bases de datos')), dbBox);
    const sel = { ...j.dbs, containers: [...(j.dbs?.containers || [])] };
    let found = null;
    const detect = async () => {
      dbBox.replaceChildren(h('span', { class: 'faint' }, h('span', { class: 'sn-spin' }), ' ', _t('Buscando bases de datos en el servidor…')));
      try { found = await api.backups.probe(srv.value); } catch (e) { dbBox.replaceChildren(h('span', { class: 'faint' }, e.message)); return; }
      const opts = [
        ...found.system.map((k) => [k, { postgres: 'PostgreSQL', mysql: 'MySQL / MariaDB', redis: 'Redis' }[k], () => sel[k], (v) => { sel[k] = v; }]),
        ...found.containers.map((c) => [`c:${c.name}`, _t('{0} (Docker · {1})', c.name, c.image), () => sel.containers.includes(c.name) || (isNew && !sel.__touched), (v) => {
          sel.__touched = true; sel.containers = v ? [...new Set([...sel.containers, c.name])] : sel.containers.filter((x) => x !== c.name);
        }]),
      ];
      if (isNew) for (const c of found.containers) if (!sel.containers.includes(c.name)) sel.containers.push(c.name);
      dbBox.replaceChildren(...(opts.length ? opts.map(([k, l, get, set]) => {
        const cb = h('input', { type: 'checkbox', checked: !!get(), onchange: () => set(cb.checked) });
        return h('label', { class: 'prof-radio' }, cb, l);
      }) : [h('span', { class: 'faint' }, _t('No se encontró ninguna base de datos en marcha'))]),
      h('button', { type: 'button', class: 'btn small ghost', onclick: detect }, icon('refresh'), _t('Volver a buscar')));
    };
    const paintType = () => {
      fill(typeSeg, ...Object.entries(BK_TYPES).map(([k, [ic, l]]) => h('button', { type: 'button', class: 'bk-type' + (type === k ? ' on' : ''), onclick: () => { type = k; paintType(); } }, icon(ic), l)));
      typeHint.textContent = BK_TYPES[type][2];
      pathsRow.style.display = type === 'folders' ? '' : 'none';
      exRow.style.display = type === 'full' || type === 'folders' ? '' : 'none';
      dbRow.style.display = type === 'full' || type === 'databases' ? '' : 'none';
      incRow.style.display = type === 'databases' ? 'none' : '';
    };
    // destino
    let dk = j.dest.kind;
    const d = j.dest;
    const lpath = h('span', { class: 'mono bk-path' }, (d.path || '').replace(/^\/Users\/[^/]+/, '~') || _t('(sin elegir)'));
    let localPath = d.path || '';
    const ep = h('input', { type: 'text', value: d.endpoint || '', placeholder: 's3.us-west-004.backblazeb2.com', spellcheck: false });
    const region = h('input', { type: 'text', value: d.region || '', placeholder: 'auto' });
    const bucketIn = h('input', { type: 'text', value: d.bucket || '', spellcheck: false });
    const ak = h('input', { type: 'text', value: d.accessKey || '', spellcheck: false, autocomplete: 'off' });
    const sk = h('input', { type: 'password', placeholder: d.secretKey === '__saved__' ? _t('•••••• (guardada)') : '', autocomplete: 'off' });
    const prefix = h('input', { type: 'text', value: d.prefix || '', placeholder: 'raxoshell', spellcheck: false });
    const pathStyle = h('input', { type: 'checkbox', checked: d.pathStyle !== false });
    const dsrv = h('select', {});
    const ddir = h('input', { type: 'text', value: d.dir || '~/copias-raxoshell', spellcheck: false });
    const destSeg = h('div', { class: 'seg' });
    const destBox = h('div', { class: 'bk-dest' });
    const paintDest = () => {
      fill(destSeg, ...[['local', _t('Este Mac'), 'folder'], ['s3', 'S3', 'layers'], ['server', _t('Otro servidor'), 'server']].map(([k, l, ic]) =>
        h('button', { type: 'button', class: 'seg-btn' + (dk === k ? ' on' : ''), onclick: () => { dk = k; if (k !== 'local' && isNew) enc.checked = true; paintDest(); paintEnc(); } }, icon(ic), l)));
      fill(dsrv, ...State.servers.filter((s) => s.id !== srv.value).map((s) => h('option', { value: s.id, selected: s.id === d.serverId }, s.name)));
      if (dk === 'local') fill(destBox, h('div', { class: 'bk-local' }, lpath, h('button', { type: 'button', class: 'btn small', onclick: async () => {
        const p = await api.backups.pickFolder(); if (p) { localPath = p; lpath.textContent = p.replace(/^\/Users\/[^/]+/, '~'); }
      } }, icon('folderOpen'), _t('Elegir…'))), h('div', { class: 'faint bk-hint' }, _t('Puede ser un disco externo o una carpeta de iCloud Drive / Dropbox.')));
      else if (dk === 's3') fill(destBox,
        h('div', { class: 'tun-presets' }, ...S3_PRESETS.map(([l, e, r]) => h('button', { type: 'button', class: 'chip clickable', onclick: () => { ep.value = e; region.value = r; ep.focus(); } }, l))),
        h('div', { class: 'bk-grid' }, lbl(_t('Endpoint'), ep, 'wide'), lbl(_t('Región'), region), lbl(_t('Bucket'), bucketIn), lbl(_t('Carpeta dentro del bucket'), prefix), lbl(_t('Clave de acceso (Key ID)'), ak), lbl(_t('Clave secreta'), sk)),
        h('label', { class: 'prof-radio' }, pathStyle, _t('Direcciones con la ruta del bucket (recomendado salvo en Amazon S3)')));
      else fill(destBox, h('div', { class: 'bk-grid' }, lbl(_t('Servidor de destino'), dsrv), lbl(_t('Carpeta en ese servidor'), ddir, 'wide')),
        h('div', { class: 'faint bk-hint' }, _t('Se copia por SSH con tu conexión: no hace falta abrir nada entre los dos servidores.')));
    };
    const destValue = () => (dk === 'local' ? { kind: 'local', path: localPath }
      : dk === 's3' ? { kind: 's3', endpoint: ep.value.trim(), region: region.value.trim() || 'auto', bucket: bucketIn.value.trim(), accessKey: ak.value.trim(), secretKey: sk.value || (d.secretKey === '__saved__' ? '__saved__' : ''), prefix: prefix.value.trim(), pathStyle: pathStyle.checked }
        : { kind: 'server', serverId: dsrv.value, dir: ddir.value.trim() });
    const testBtn = h('button', { type: 'button', class: 'btn small', onclick: async () => {
      testBtn.disabled = true;
      try { await api.backups.testDest(destValue(), j.id); toast(_t('Destino correcto: se puede escribir')); } catch (e) { toast(e.message, true); }
      testBtn.disabled = false;
    } }, icon('check'), _t('Probar destino'));
    // cifrado
    const enc = h('input', { type: 'checkbox', checked: !!j.encrypt, onchange: () => paintEnc() });
    const pw1 = h('input', { type: 'password', placeholder: j.password === '__saved__' ? _t('•••••• (guardada; escribe para cambiarla)') : _t('Contraseña de las copias'), autocomplete: 'new-password' });
    const pw2 = h('input', { type: 'password', placeholder: _t('Repítela'), autocomplete: 'new-password' });
    const encBox = h('div', { class: 'bk-grid' }, pw1, pw2);
    const paintEnc = () => { encBox.style.display = enc.checked ? '' : 'none'; };
    const inc = h('input', { type: 'checkbox', checked: !!j.incremental });
    const every = h('input', { type: 'number', min: 2, max: 60, value: j.fullEvery || 7, class: 'num-in' });
    const incRow = h('label', { class: 'prof-radio' }, inc, h('span', {}, _t('Incremental: solo copia lo que cambió; una completa cada'), ' ', every, ' ', _t('copias')));
    const freq = h('select', { onchange: () => paintSched() }, ...[['manual', _t('Manual')], ['daily', _t('Cada día')], ['weekly', _t('Cada semana')]].map(([v, l]) => h('option', { value: v, selected: j.schedule.freq === v }, l)));
    const at = h('input', { type: 'time', value: j.schedule.at || '03:00' });
    const wd = h('select', {}, ...WEEK.map((w, i) => h('option', { value: i, selected: i === (j.schedule.weekday || 0) }, w)));
    const keep = h('input', { type: 'number', min: 1, max: 365, value: j.keep || 7, class: 'num-in' });
    const paintSched = () => { at.style.display = freq.value === 'manual' ? 'none' : ''; wd.style.display = freq.value === 'weekly' ? '' : 'none'; };
    dlg.append(h('form', { onsubmit: async (e) => {
      e.preventDefault();
      err.textContent = '';
      if (enc.checked && (pw1.value || j.password !== '__saved__') && pw1.value !== pw2.value) { err.textContent = _t('Las contraseñas no coinciden'); return; }
      if (enc.checked && pw1.value && pw1.value.length < 8) { err.textContent = _t('La contraseña tiene que tener al menos 8 caracteres'); return; }
      const out = {
        id: j.id, serverId: srv.value, name: name.value.trim() || `${BK_TYPES[type][1]} · ${server(srv.value)?.name}`, type,
        paths: paths.value.split('\n').map((x) => x.trim()).filter(Boolean), excludes: excludes.value.split('\n').map((x) => x.trim()).filter(Boolean),
        dbs: { postgres: !!sel.postgres, mysql: !!sel.mysql, redis: !!sel.redis, containers: sel.containers || [] },
        dest: destValue(), encrypt: enc.checked, password: pw1.value || (j.password === '__saved__' ? '__saved__' : ''),
        incremental: inc.checked, fullEvery: Number(every.value), schedule: { freq: freq.value, at: at.value, weekday: Number(wd.value) }, keep: Number(keep.value),
      };
      try {
        await api.backups.save(out);
        close();
        toast(isNew ? _t('Copia creada') : _t('Copia guardada'));
        this.reload();
      } catch (e2) { err.textContent = e2.message; }
    } },
      h('div', { class: 'm-head' }, isNew ? _t('Nueva copia de seguridad') : _t('Editar «{0}»', j.name)),
      h('div', { class: 'm-body bk-form' },
        h('div', { class: 'bk-grid' }, lbl(_t('Servidor'), srv), lbl(_t('Nombre'), name)),
        h('div', { class: 'kd-row' }, h('span', {}, _t('Qué copiar')), typeSeg, typeHint),
        pathsRow, exRow, dbRow,
        h('div', { class: 'kd-row' }, h('span', {}, _t('Dónde guardarla')), h('div', { class: 'bk-destbar' }, destSeg, testBtn), destBox),
        h('label', { class: 'prof-radio' }, enc, h('span', {}, _t('Cifrar con contraseña (en este Mac, antes de guardarla)'))),
        encBox,
        h('p', { class: 'faint bk-hint', style: { margin: '0 0 8px' } }, _t('Guárdala también en otro sitio: sin ella no se pueden restaurar las copias. RaxoShell la guarda cifrada en el Llavero para las copias programadas.')),
        incRow,
        h('div', { class: 'bk-sched' }, h('span', {}, _t('Programación')), freq, wd, at, h('span', { class: 'spacer' }), h('span', {}, _t('Conservar las últimas')), keep),
        h('p', { class: 'faint bk-hint' }, _t('Las copias programadas se hacen mientras RaxoShell está abierta (también minimizada o en la barra de menús). Si el Mac estaba apagado, se hace al abrirla.'))),
      h('div', { class: 'm-foot' }, err, h('span', { class: 'spacer' }),
        h('button', { type: 'button', class: 'btn', onclick: close }, _t('Cancelar')),
        h('button', { type: 'submit', class: 'btn primary' }, isNew ? _t('Crear copia') : _t('Guardar')))));
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
    document.body.append(dlg);
    paintType(); paintDest(); paintEnc(); paintSched();
    dlg.showModal();
    if (State.servers.length) detect();
  },

  // ---------- Restaurar ----------
  async restore(j) {
    const dlg = h('dialog', { class: 'bk-restore' });
    const close = () => { dlg.close(); dlg.remove(); };
    const runsEl = h('div', { class: 'bk-runs' }, h('div', { class: 'empty' }, h('span', { class: 'sn-spin' }), ' ', _t('Leyendo las copias del destino…')));
    const detail = h('div', { class: 'bk-detail' });
    const log = h('div', { class: 'bk-log' });
    dlg.append(h('div', { class: 'm-head' }, _t('Restaurar · {0}', j.name), h('span', { class: 'spacer' }), h('button', { class: 'btn icon small ghost', onclick: close }, icon('x'))),
      h('div', { class: 'bk-rbody' }, runsEl, h('div', { class: 'bk-rmain' }, detail, log)));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    dlg.showModal();
    // progreso de las restauraciones
    const offP = api.backups.onRestoreProgress((_id, p) => { if (p.phase) this.logLine(log, p.phase, 'phase'); if (p.line) this.logLine(log, p.line); });
    dlg.addEventListener('close', () => offP?.());
    let runs;
    try { runs = await api.backups.runs(j.id); } catch (e) { runsEl.replaceChildren(h('div', { class: 'empty err' }, e.message)); return; }
    if (!runs.length) { runsEl.replaceChildren(h('div', { class: 'empty' }, _t('No hay copias en el destino todavía.'))); return; }
    const pick = (r) => {
      runsEl.querySelectorAll('.bk-run').forEach((x) => x.classList.toggle('on', x.dataset.id === r.runId));
      this.runDetail(j, r, detail, log);
    };
    runsEl.replaceChildren(...runs.map((r) => h('button', { class: 'bk-run', 'data-id': r.runId, onclick: () => pick(r) },
      h('div', {}, h('b', {}, new Date(r.startedAt).toLocaleString(locale(), { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }))),
      h('div', { class: 'faint' }, `${r.level === 'inc' ? _t('incremental') : _t('completa')} · ${fmtBytes(r.size)}${r.warnings?.length ? ' · ⚠' : ''}`))));
    pick(runs[0]);
  },

  logLine(el, text, cls = '') {
    el.append(h('div', { class: cls }, text));
    el.scrollTop = el.scrollHeight;
    el.classList.add('on');
  },

  runDetail(j, r, el, log) {
    log.replaceChildren(); log.classList.remove('on');
    const tabs = [['files', _t('Archivos')], ['dbs', _t('Bases de datos')], ...(j.type === 'full' ? [['image', _t('Imagen completa')]] : []), ['inv', _t('Inventario')]];
    const hasFiles = r.items.some((x) => x.kind === 'files');
    const dbs = r.items.filter((x) => x.kind !== 'files' && x.kind !== 'inventory');
    let tab = hasFiles ? 'files' : 'dbs';
    const seg = h('div', { class: 'seg' });
    const box = h('div', { class: 'bk-tabbox' });
    const paint = () => {
      fill(seg, ...tabs.filter(([k]) => (k === 'files' ? hasFiles : k === 'dbs' ? dbs.length : true)).map(([k, l]) => h('button', { class: 'seg-btn' + (tab === k ? ' on' : ''), onclick: () => { tab = k; paint(); } }, l)));
      if (tab === 'files') this.filesTab(j, r, box, log);
      else if (tab === 'dbs') this.dbsTab(j, r, dbs, box, log);
      else if (tab === 'image') this.imageTab(j, r, box, log);
      else this.invTab(j, r, box);
    };
    fill(el,
      h('div', { class: 'bk-rhead' }, h('b', {}, r.runId), h('span', { class: 'chip muted' }, r.level === 'inc' ? _t('incremental') : _t('completa')), r.encrypted ? h('span', { class: 'chip ok' }, icon('lock'), _t('cifrada')) : null,
        h('span', { class: 'faint' }, `${r.server.name} · ${fmtBytes(r.size)}`)),
      r.warnings?.length ? h('div', { class: 'bk-warns' }, ...r.warnings.slice(0, 3).map((w) => h('div', {}, icon('alert'), w))) : null,
      seg, box);
    paint();
  },

  async filesTab(j, r, box, log) {
    box.replaceChildren(h('div', { class: 'empty' }, h('span', { class: 'sn-spin' }), ' ', _t('Leyendo el contenido de la copia…')));
    let files;
    try { files = await api.backups.files(j.id, r.runId); } catch (e) { box.replaceChildren(h('div', { class: 'empty err' }, e.message)); return; }
    const chosen = new Set();
    const search = h('input', { type: 'text', class: 'search', placeholder: _t('Buscar en la copia ({0} elementos)…', files.length), oninput: () => paintList() });
    const list = h('div', { class: 'bk-files' });
    const count = h('span', { class: 'faint' });
    const paintList = () => {
      const f = search.value.trim().toLowerCase();
      const rows = (f ? files.filter((x) => x.path.toLowerCase().includes(f)) : files).slice(0, 600);
      list.replaceChildren(...rows.map((x) => {
        const cb = h('input', { type: 'checkbox', checked: chosen.has(x.path), onchange: () => { cb.checked ? chosen.add(x.path) : chosen.delete(x.path); count.textContent = chosen.size ? tn(chosen.size, '{0} elegido', '{0} elegidos') : _t('Nada elegido: se restaura todo'); } });
        return h('label', { class: 'bk-file' }, cb, icon(x.dir ? 'folder' : 'file'), h('span', { class: 'mono' }, x.path), h('span', { class: 'faint' }, x.dir ? '' : fmtBytes(x.size)));
      }));
    };
    count.textContent = _t('Nada elegido: se restaura todo');
    paintList();
    const go = async (fn) => { log.replaceChildren(); try { await fn(); } catch (e) { if (e.code !== 'CANCELLED') this.logLine(log, e.message, 'err'); } };
    fill(box, h('div', { class: 'bk-ftools' }, search, count), list,
      h('div', { class: 'bk-ractions' },
        h('button', { class: 'btn', onclick: () => go(async () => {
          const out = await api.backups.restoreFilesMac(j.id, r.runId, { paths: [...chosen] });
          if (out) this.logLine(log, _t('Descargado en {0}', out.dir), 'ok-text');
        }) }, icon('download'), _t('Descargar al Mac…')),
        h('button', { class: 'btn primary', onclick: () => this.restoreFilesDialog(j, r, [...chosen], log) }, icon('upload'), _t('Restaurar en un servidor…'))));
  },

  restoreFilesDialog(j, r, paths, log) {
    const srvSel = h('select', {}, ...State.servers.map((s) => h('option', { value: s.id, selected: s.id === j.serverId }, s.name)));
    let mode = 'aside';
    const modes = h('div', { class: 'bk-modes' });
    const confirmIn = h('input', { type: 'text', placeholder: _t('escribe RESTAURAR'), spellcheck: false });
    const confirmRow = h('label', { class: 'kd-row' }, h('span', {}, _t('Para confirmar, escribe RESTAURAR')), confirmIn);
    const paintModes = () => {
      fill(modes, ...[['aside', _t('En una carpeta aparte'), _t('En /root/raxoshell-restaurado-… del servidor. No toca nada: luego copias lo que necesites.')],
        ['inplace', _t('En su sitio'), _t('Deja las carpetas exactamente como estaban en la copia: sobrescribe archivos y BORRA lo que se creó después.')]].map(([k, l, d]) =>
        h('label', { class: 'bk-mode' + (mode === k ? ' on' : '') + (k === 'inplace' ? ' danger' : '') }, h('input', { type: 'radio', name: 'bkmode', checked: mode === k, onchange: () => { mode = k; paintModes(); } }), h('div', {}, h('b', {}, l), h('div', { class: 'faint' }, d)))));
      confirmRow.style.display = mode === 'inplace' ? '' : 'none';
    };
    paintModes();
    UsersView.smallForm(_t('Restaurar archivos'), [
      h('p', { class: 'muted', style: { marginTop: 0 } }, paths.length ? tn(paths.length, 'Se restaura {0} elemento elegido.', 'Se restauran {0} elementos elegidos.') : _t('Se restaura todo el contenido de la copia.')),
      h('label', { class: 'kd-row' }, h('span', {}, _t('Servidor')), srvSel), modes, confirmRow,
    ], _t('Restaurar'), async () => {
      if (mode === 'inplace' && confirmIn.value.trim().toUpperCase() !== 'RESTAURAR') throw new Error(_t('Escribe RESTAURAR para confirmar'));
      log.replaceChildren();
      const sid = srvSel.value;
      (async () => {
        try {
          const out = await Sudo.run(sid, () => api.backups.restoreFilesServer(j.id, r.runId, { paths, serverId: sid, mode }));
          this.logLine(log, mode === 'inplace' ? _t('Restaurado en su sitio en {0}', server(sid)?.name) : _t('Restaurado en {0}:{1}', server(sid)?.name, out.dir), 'ok-text');
          for (const w of out.warnings || []) this.logLine(log, w, 'warn-text');
        } catch (e) { if (e.code !== 'CANCELLED') this.logLine(log, e.message, 'err'); }
      })();
    });
  },

  dbsTab(j, r, dbs, box, log) {
    fill(box, h('div', { class: 'bk-dblist' }, ...dbs.map((it) => {
      const restorable = it.kind !== 'redis';
      return h('div', { class: 'dt-row' },
        h('span', { class: 'dt-ic' }, icon('database')),
        h('div', { class: 'dt-main' }, h('b', {}, it.label), h('div', { class: 'faint dt-sub' }, fmtBytes(it.size))),
        h('button', { class: 'btn small', onclick: async () => { try { await api.backups.download(j.id, r.runId, it.file, { gunzip: /\.gz(\.rx)?$/.test(it.file) }); } catch (e) { toast(e.message, true); } } }, icon('download'), _t('Descargar…')),
        restorable ? h('button', { class: 'btn small primary', onclick: () => {
          const srvSel = h('select', {}, ...State.servers.map((s) => h('option', { value: s.id, selected: s.id === j.serverId }, s.name)));
          const cont = it.container ? h('input', { type: 'text', value: it.container, spellcheck: false }) : null;
          UsersView.smallForm(_t('Restaurar {0}', it.label), [
            h('label', { class: 'kd-row' }, h('span', {}, _t('En el servidor')), srvSel),
            cont ? h('label', { class: 'kd-row' }, h('span', {}, _t('En el contenedor')), cont) : null,
          ].filter(Boolean), _t('Restaurar'), async () => {
            if (!confirm(_t('Se cargará el volcado en {0}: las bases de datos que contiene se reemplazan por las de la copia. ¿Continuar?', server(srvSel.value)?.name))) return false;
            log.replaceChildren();
            try {
              const out = await Sudo.run(srvSel.value, () => api.backups.restoreDb(j.id, r.runId, it.file, { serverId: srvSel.value, container: cont?.value }));
              this.logLine(log, _t('{0} restaurada', it.label), 'ok-text');
              for (const w of out.warnings || []) this.logLine(log, w, 'faint');
            } catch (e) { if (e.code !== 'CANCELLED') this.logLine(log, e.message, 'err'); }
          }, _t('Se reemplazan las bases de datos que contiene la copia; las demás no se tocan.'));
        } }, icon('upload'), _t('Restaurar…')) : h('span', { class: 'faint', title: _t('Para Redis: descárgalo, para el servicio y sustituye dump.rdb') }, _t('solo descarga')));
    })));
  },

  imageTab(j, r, box, log) {
    const srvSel = h('select', {}, ...State.servers.map((s) => h('option', { value: s.id, selected: s.id !== j.serverId }, s.name)));
    const cb = (on) => h('input', { type: 'checkbox', checked: on });
    const pk = cb(true); const fl = cb(true); const db = cb(true); const ssh = cb(true);
    const confirmIn = h('input', { type: 'text', spellcheck: false, placeholder: _t('nombre del servidor de destino') });
    fill(box, h('div', { class: 'bk-image' },
      h('p', {}, _t('Reconstruye el servidor de la copia en otro (también de otro proveedor): instala la misma versión de Ubuntu en el destino, añádelo a RaxoShell y elígelo aquí.')),
      h('label', { class: 'kd-row' }, h('span', {}, _t('Servidor de destino')), srvSel),
      h('label', { class: 'prof-radio' }, pk, _t('Reinstalar los paquetes que había (apt)')),
      h('label', { class: 'prof-radio' }, fl, _t('Restaurar todos los archivos (sin tocar discos, red, nombre ni arranque del destino)')),
      h('label', { class: 'prof-radio' }, ssh, _t('Conservar las claves SSH del destino (recomendado: si no, su huella cambia)')),
      h('label', { class: 'prof-radio' }, db, _t('Restaurar las bases de datos del sistema')),
      h('div', { class: 'bk-warns' }, h('div', {}, icon('alert'), _t('Sobrescribe el servidor de destino. Hazlo en un servidor nuevo, no en uno con datos que quieras conservar.'))),
      h('label', { class: 'kd-row' }, h('span', {}, _t('Para confirmar, escribe el nombre del servidor de destino')), confirmIn),
      h('div', { class: 'bk-ractions' }, h('button', { class: 'btn danger', onclick: async () => {
        const target = server(srvSel.value);
        if (confirmIn.value.trim() !== target?.name) return toast(_t('Escribe exactamente «{0}»', target?.name), true);
        log.replaceChildren();
        try {
          const res = await Sudo.run(target.id, () => api.backups.restoreImage(j.id, r.runId, { serverId: target.id, packages: pk.checked, files: fl.checked, dbs: db.checked, keepSshKeys: ssh.checked }));
          const off = api.backups.onRestoreDone((id, d) => {
            if (id !== res.opId) return;
            off();
            this.logLine(log, d.ok ? _t('Imagen restaurada en {0}. Reinícialo para que todo arranque con la configuración restaurada.', target.name) : d.error, d.ok ? 'ok-text' : 'err');
          });
        } catch (e) { if (e.code !== 'CANCELLED') this.logLine(log, e.message, 'err'); }
      } }, icon('refresh'), _t('Restaurar la imagen')))));
  },

  async invTab(j, r, box) {
    box.replaceChildren(h('div', { class: 'empty' }, h('span', { class: 'sn-spin' })));
    try {
      const inv = await api.backups.inventory(j.id, r.runId);
      fill(box, h('pre', { class: 'mono bk-inv' }, inv.replace(/^@@(\w+)$/gm, '── $1 ──')));
    } catch (e) { box.replaceChildren(h('div', { class: 'empty err' }, e.message)); }
  },
};
