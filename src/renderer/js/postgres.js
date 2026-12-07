/* Pestaña Postgres: explorador de la base con pestañas (datos, estructura, info), editor SQL y actividad.
   Estado conservado por servidor. */
const PG_PAGES = [50, 100, 250, 500, 1000];
const PG_NUM = new Set(['int2', 'int4', 'int8', 'float4', 'float8', 'numeric', 'oid', 'money']);
const PG_OPS = [['=', '='], ['!=', '≠'], ['contains', _t('contiene')], ['starts', _t('empieza por')], ['>', '>'], ['<', '<'], ['>=', '≥'], ['<=', '≤'], ['null', _t('es NULL')], ['notnull', _t('no es NULL')]];
const pgQ = (x) => '"' + String(x).replace(/"/g, '""') + '"';
const menuBtn = (btn, items) => FilesView.dropdown(btn, items);

function fmtNum(n) {
  return n === null || n === undefined || isNaN(n) ? '—' : Number(n).toLocaleString(locale());
}

function fmtSecs(s) {
  if (s === null || s === undefined) return '—';
  if (s < 1) return `${Math.round(s * 1000)} ms`;
  if (s < 60) return `${s.toFixed(1)} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`;
  return `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
}

// «CREATE TRIGGER x BEFORE INSERT OR UPDATE ON t FOR EACH ROW EXECUTE FUNCTION f()» → «BEFORE INSERT/UPDATE · fila»
function trgSummary(def) {
  const m = String(def).match(/\s(BEFORE|AFTER|INSTEAD OF)\s+(.+?)\s+ON\s+.+?FOR EACH (ROW|STATEMENT)/i);
  if (!m) return { short: '', long: def };
  const events = m[2].split(/\s+OR\s+/i).map((e) => e.trim().split(/\s+/)[0].toUpperCase());
  const per = m[3].toUpperCase() === 'ROW' ? 'fila' : 'sentencia';
  return {
    short: `${m[1].toUpperCase()} ${events.join('/')} · ${per}`,
    long: _t('{0} {1} · por {2}', m[1].toUpperCase(), m[2], per === 'fila' ? _t('cada fila') : _t('sentencia')),
    when: m[1].toUpperCase(), events, per,
  };
}

function toCsv(fields, rows) {
  const cell = (v) => (v === null ? '' : /[",\n\r;]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  return [fields.map(cell).join(','), ...rows.map((r) => r.map(cell).join(','))].join('\n');
}

function toJson(fields, rows) {
  return JSON.stringify(rows.map((r) => Object.fromEntries(fields.map((f, i) => [f, r[i]]))), null, 2);
}

const PgView = {
  ctxs: {},

  mount(root, id) {
    const s = server(id);
    if (!s.postgres || !s.postgres.enabled) {
      root.append(notConfigured('Postgres', id));
      return;
    }
    const c = this.ctx(id);
    root.append(c.root);
    if (!c.loaded) this.load(id);
    else this.showTab(id, c.active);
  },

  unmount() { FilesView.closeMenu(); },

  ctx(id) {
    if (this.ctxs[id]) return this.ctxs[id];
    const conf = server(id).postgres;
    const c = {
      id, loaded: false, db: lsGet(`pg.db.${id}`, conf.database || 'postgres'), dbs: [], tables: [],
      collapsed: new Set(lsGet(`pg.collapsed.${id}`, [])), cols: {}, tabs: [], active: null, sqlSeq: 0,
    };
    c.dbSel = h('select', { class: 'pg-db', onchange: () => this.setDb(id, c.dbSel.value) });
    c.search = h('input', { type: 'text', class: 'side-search-in', placeholder: _t('Buscar tabla…'), oninput: () => this.renderTree(id) });
    c.tree = h('div', { class: 'pg-tree' });
    c.tabbar = h('div', { class: 'pg-tabbar' });
    c.body = h('div', { class: 'pg-body' });
    c.root = h('div', { class: 'pg' },
      h('div', { class: 'pg-side' },
        h('div', { class: 'pg-side-top' },
          h('div', { class: 'pg-db-row' }, icon('database'), c.dbSel,
            h('button', { class: 'icon-btn', title: _t('Recargar tablas'), onclick: () => this.loadTables(id) }, icon('refresh'))),
          h('div', { class: 'fside-search' }, icon('search'), c.search)),
        c.tree,
        h('div', { class: 'pg-side-foot' },
          h('button', { class: 'btn small', title: _t('Nueva consulta SQL'), onclick: () => this.openSql(id) }, icon('code'), 'SQL'),
          h('button', { class: 'btn small', onclick: () => this.openOverview(id) }, icon('activity'), _t('Actividad')),
          h('button', { class: 'btn small', onclick: () => this.openConnections(id) }, icon('plug'), _t('Conexiones')))),
      h('div', { class: 'pg-main' }, c.tabbar, c.body));
    this.ctxs[id] = c;
    return c;
  },

  async load(id) {
    const c = this.ctx(id);
    c.tree.replaceChildren(h('div', { class: 'tree-msg', style: { padding: '10px' } }, _t('Conectando…')));
    try {
      c.dbs = await api.pg.databases(id);
      if (!c.dbs.some((d) => d.name === c.db)) c.db = c.dbs[0]?.name || c.db;
      this.renderDbs(id);
      c.loaded = true;
      await this.loadTables(id);
      if (!c.tabs.length) this.openOverview(id);
    } catch (err) {
      c.tree.replaceChildren(h('div', { style: { padding: '10px' } },
        h('div', { class: 'err' }, err.message),
        h('button', { class: 'btn small', style: { marginTop: '8px' }, onclick: () => this.load(id) }, _t('Reintentar'))));
    }
  },

  renderDbs(id) {
    const c = this.ctx(id);
    c.dbSel.replaceChildren(...c.dbs.map((d) => h('option', { value: d.name, selected: d.name === c.db }, `${d.name}  ·  ${fmtBytes(d.size)}`)));
  },

  setDb(id, db) {
    const c = this.ctx(id);
    c.db = db;
    lsSet(`pg.db.${id}`, db);
    c.cols = {};
    this.loadTables(id);
    const ov = c.tabs.find((t) => t.type === 'overview');
    if (ov) this.refreshOverview(id, ov);
  },

  async loadTables(id) {
    const c = this.ctx(id);
    try {
      const [tables, fns, trgs] = await Promise.all([
        api.pg.tables(id, c.db),
        api.pg.functions(id, c.db).catch(() => []),
        api.pg.triggers(id, c.db).catch(() => []),
      ]);
      c.tables = tables;
      c.functions = fns;
      c.triggers = trgs;
      this.renderTree(id);
    } catch (err) {
      c.tree.replaceChildren(h('div', { class: 'err', style: { padding: '10px' } }, err.message));
    }
  },

  renderTree(id) {
    const c = this.ctx(id);
    const f = c.search.value.trim().toLowerCase();
    const match = (...parts) => !f || parts.filter(Boolean).join(' ').toLowerCase().includes(f);
    const tables = c.tables.filter((t) => match(t.schema + '.' + t.name));
    const fns = (c.functions || []).filter((x) => match(x.schema + '.' + x.name));
    const trgs = (c.triggers || []).filter((x) => match(x.name, x.table, x.func));
    if (!tables.length && !fns.length && !trgs.length) {
      c.tree.replaceChildren(h('div', { class: 'tree-msg', style: { padding: '10px' } }, c.tables.length ? _t('Sin coincidencias') : _t('No hay tablas en esta base')));
      return;
    }
    const schemas = [...new Set([...tables, ...fns, ...trgs].map((x) => x.schema))];
    const active = c.tabs.find((t) => t.key === c.active);
    const activeRel = active?.type === 'table' ? active.rel : null;
    const activeFn = active?.type === 'function' ? active.oid : null;
    c.subOpen = c.subOpen || new Set(lsGet(`pg.subOpen.${id}`, []));
    const toggleSub = (k) => {
      if (c.subOpen.has(k)) c.subOpen.delete(k); else c.subOpen.add(k);
      lsSet(`pg.subOpen.${id}`, [...c.subOpen]);
      this.renderTree(id);
    };
    const out = [];
    for (const schema of schemas) {
      const list = tables.filter((t) => t.schema === schema);
      const sfns = fns.filter((x) => x.schema === schema);
      const strg = trgs.filter((x) => x.schema === schema);
      const open = f || !c.collapsed.has(schema);
      out.push(h('div', { class: 'tree-row pg-schema', onclick: () => {
        if (c.collapsed.has(schema)) c.collapsed.delete(schema); else c.collapsed.add(schema);
        lsSet(`pg.collapsed.${id}`, [...c.collapsed]);
        this.renderTree(id);
      } },
      h('span', { class: 'twisty' + (open ? ' open' : '') }, icon('chevRight')), icon('layers'),
      h('span', { class: 'ellipsis' }, schema), h('span', { class: 'pg-count' }, list.length)));
      if (!open) continue;
      for (const t of list) {
        const rel = `${t.schema}.${t.name}`;
        const cols = c.cols[`${c.db}:${rel}`];
        const ntrg = (c.triggers || []).filter((x) => x.schema === t.schema && x.table === t.name).length;
        out.push(h('div', {
          class: 'tree-row pg-table' + (activeRel === rel ? ' on' : ''),
          title: `${rel} · ${_t(t.kind)}${ntrg ? ' · ' + tn(ntrg, '{0} trigger', '{0} triggers') : ''}${t.comment ? '\n' + t.comment : ''}`,
          style: { paddingLeft: '18px' },
          onclick: () => this.openTable(id, t),
          oncontextmenu: (ev) => { ev.preventDefault(); FilesView.openMenu(this.tableItems(id, t), ev.clientX, ev.clientY); },
        },
        h('button', { class: 'twisty' + (cols && cols.open ? ' open' : ''), tabindex: -1, onclick: (ev) => { ev.stopPropagation(); this.toggleCols(id, t); } }, icon('chevRight')),
        icon(t.kind === 'tabla' ? 'table' : t.kind === 'vista' ? 'eye' : 'layers'),
        h('span', { class: 'ellipsis' }, t.name),
        ntrg ? h('span', { class: 'pg-trgmark', title: tn(ntrg, '{0} trigger', '{0} triggers') }, icon('zap')) : null,
        h('span', { class: 'pg-meta' }, t.size !== null ? fmtBytes(t.size, 0) : _t(t.kind))));
        if (cols && cols.open) {
          if (!cols.list) out.push(h('div', { class: 'tree-msg', style: { paddingLeft: '56px' } }, _t('Cargando…')));
          else for (const col of cols.list) {
            out.push(h('div', { class: 'pg-col', style: { paddingLeft: '40px' }, title: `${col.name} ${col.type}${col.nullable ? '' : ' NOT NULL'}${col.fk ? '\n→ ' + col.fk : ''}` },
              col.pk ? h('span', { class: 'k pk' }, icon('key')) : col.fk ? h('span', { class: 'k fk' }, icon('link')) : h('span', { class: 'k' }),
              h('span', { class: 'ellipsis' }, col.name), h('span', { class: 'pg-type' }, col.type)));
          }
        }
      }
      // Funciones del esquema
      if (sfns.length) {
        const k = `${schema}:fn`;
        const so = f || c.subOpen.has(k);
        out.push(h('div', { class: 'tree-row pg-group', style: { paddingLeft: '18px' }, onclick: () => toggleSub(k) },
          h('span', { class: 'twisty' + (so ? ' open' : '') }, icon('chevRight')), icon('fn'),
          h('span', { class: 'ellipsis' }, _t('Funciones')), h('span', { class: 'pg-count' }, sfns.length)));
        if (so) for (const x of sfns) {
          out.push(h('div', {
            class: 'tree-row pg-fn' + (activeFn === x.oid ? ' on' : ''), style: { paddingLeft: '40px' },
            title: `${x.name}(${x.args})${x.result ? ' → ' + x.result : ''}\n${x.lang}${x.triggers ? ' · ' + tn(x.triggers, 'usada por {0} trigger', 'usada por {0} triggers') : ''}${x.comment ? '\n' + x.comment : ''}`,
            onclick: () => this.openFunction(id, x),
          },
          icon(x.kind === 'p' ? 'play' : x.result === 'trigger' ? 'zap' : 'fn'),
          h('span', { class: 'ellipsis' }, x.name, h('span', { class: 'faint' }, `(${x.args ? '…' : ''})`)),
          h('span', { class: 'pg-meta' }, x.kind === 'p' ? 'proc.' : x.kind === 'a' ? 'agreg.' : x.lang)));
        }
      }
      // Triggers del esquema
      if (strg.length) {
        const k = `${schema}:trg`;
        const so = f || c.subOpen.has(k);
        out.push(h('div', { class: 'tree-row pg-group', style: { paddingLeft: '18px' }, onclick: () => toggleSub(k) },
          h('span', { class: 'twisty' + (so ? ' open' : '') }, icon('chevRight')), icon('zap'),
          h('span', { class: 'ellipsis' }, _t('Triggers')), h('span', { class: 'pg-count' }, strg.length)));
        if (so) for (const x of strg) {
          const t = c.tables.find((y) => y.schema === x.schema && y.name === x.table);
          const ev = trgSummary(x.def);
          out.push(h('div', {
            class: 'tree-row pg-trg' + (x.enabled === 'D' ? ' off' : ''), style: { paddingLeft: '40px' },
            title: `${x.def}${x.enabled === 'D' ? '\n(desactivado)' : ''}`,
            onclick: () => t && this.openTable(id, t, 'structure'),
            oncontextmenu: (e) => {
              e.preventDefault();
              FilesView.openMenu([
                { icon: 'table', label: _t('Ver en la tabla {0}', x.table), disabled: !t, run: () => this.openTable(id, t, 'structure') },
                { icon: 'fn', label: _t('Abrir la función {0}()', x.func), run: () => this.openFunction(id, { oid: x.foid, schema: x.fschema, name: x.func }) },
                { icon: 'copy', label: _t('Copiar definición'), run: () => { navigator.clipboard.writeText(x.def + ';'); toast(_t('Definición copiada')); } },
                '-',
                x.enabled === 'D'
                  ? { icon: 'play', label: _t('Activar trigger…'), run: () => this.setTrigger(id, c.db, x, true) }
                  : { icon: 'pause', label: _t('Desactivar trigger…'), run: () => this.setTrigger(id, c.db, x, false) },
                { icon: 'trash', label: _t('Eliminar trigger…'), danger: true, run: () => this.dropTrigger(id, c.db, x) },
              ], e.clientX, e.clientY);
            },
          },
          icon('zap'), h('span', { class: 'ellipsis' }, x.name),
          h('span', { class: 'pg-meta', title: ev.long }, x.table)));
        }
      }
    }
    c.tree.replaceChildren(...out);
  },

  async toggleCols(id, t) {
    const c = this.ctx(id);
    const key = `${c.db}:${t.schema}.${t.name}`;
    const e = (c.cols[key] = c.cols[key] || { open: false, list: null });
    e.open = !e.open;
    this.renderTree(id);
    if (e.open && !e.list) {
      try { e.list = await api.pg.columns(id, c.db, t.schema, t.name); } catch (err) { e.open = false; toast(err.message, true); }
      this.renderTree(id);
    }
  },

  tableItems(id, t) {
    const rel = `${pgQ(t.schema)}.${pgQ(t.name)}`;
    return [
      { icon: 'table', label: _t('Ver datos'), run: () => this.openTable(id, t, 'data') },
      { icon: 'columns', label: _t('Estructura'), run: () => this.openTable(id, t, 'structure') },
      { icon: 'activity', label: _t('Información'), run: () => this.openTable(id, t, 'info') },
      '-',
      { icon: 'code', label: _t('Nueva consulta SELECT'), run: () => this.openSql(id, `SELECT *\nFROM ${rel}\nLIMIT 100;`) },
      { icon: 'copy', label: _t('Copiar nombre'), run: () => { navigator.clipboard.writeText(rel); toast(_t('Nombre copiado')); } },
    ];
  },

  // ---------- Pestañas ----------

  addTab(id, tab) {
    const c = this.ctx(id);
    const existing = c.tabs.find((t) => t.key === tab.key);
    if (existing) return this.showTab(id, existing.key), existing;
    c.tabs.push(tab);
    this.showTab(id, tab.key);
    return tab;
  },

  showTab(id, key) {
    const c = this.ctx(id);
    const tab = c.tabs.find((t) => t.key === key) || c.tabs[c.tabs.length - 1];
    c.active = tab?.key || null;
    this.renderTabbar(id);
    this.renderTree(id);
    if (!tab) {
      c.body.replaceChildren(h('div', { class: 'empty' }, h('h2', {}, _t('Nada abierto')), h('p', {}, _t('Elige una tabla a la izquierda o abre una consulta nueva.'))));
      return;
    }
    c.body.replaceChildren(tab.el);
    if (tab.onShow) tab.onShow();
  },

  closeTab(id, key) {
    const c = this.ctx(id);
    const i = c.tabs.findIndex((t) => t.key === key);
    if (i < 0) return;
    const tab = c.tabs[i];
    if (tab.type === 'table' && this.hasChanges(tab) && !confirm(_t('«{0}» tiene cambios sin guardar. ¿Descartarlos?', tab.title))) return;
    if (tab.type === 'sql' && tab.running) api.pg.cancel(id, tab.db).catch(() => {});
    tab.onClose && tab.onClose();
    c.tabs.splice(i, 1);
    if (c.active === key) this.showTab(id, c.tabs[Math.min(i, c.tabs.length - 1)]?.key);
    else this.renderTabbar(id);
  },

  renderTabbar(id) {
    const c = this.ctx(id);
    c.tabbar.replaceChildren(
      ...c.tabs.map((t) => h('div', {
        class: 'pg-tabh' + (t.key === c.active ? ' active' : ''), title: t.tip || t.title,
        onclick: () => this.showTab(id, t.key),
        onauxclick: (e) => { if (e.button === 1) this.closeTab(id, t.key); },
      }, icon(t.icon), h('span', { class: 'ellipsis' }, t.title), t.running ? h('span', { class: 'pg-busy' }) : null,
      t.type === 'table' && this.hasChanges(t) ? h('span', { class: 'dirty-dot', title: _t('Cambios sin guardar') }) : t.editing ? h('span', { class: 'pg-editing-dot', title: _t('Modo edición') }) : null,
      h('button', { class: 'x', title: _t('Cerrar'), onclick: (e) => { e.stopPropagation(); this.closeTab(id, t.key); } }, icon('x')))),
      h('button', { class: 'icon-btn pg-newtab', title: _t('Nueva consulta'), onclick: () => this.openSql(id) }, icon('plus')));
  },

  // ---------- Tabla: datos, estructura, info ----------

  openTable(id, t, view = null, filters = null) {
    const c = this.ctx(id);
    const rel = `${t.schema}.${t.name}`;
    const key = `t:${c.db}:${rel}`;
    let tab = c.tabs.find((x) => x.key === key);
    if (!tab) {
      tab = {
        key, type: 'table', rel, db: c.db, schema: t.schema, name: t.name, meta: t,
        title: t.schema === 'public' ? t.name : rel, tip: `${c.db} · ${rel}`, icon: t.kind === 'tabla' ? 'table' : 'eye',
        view: 'data', limit: lsGet('pg.pageSize', 100), offset: 0, sort: null, filters: [], where: '', count: null, sel: null, widths: {},
      };
      this.buildTableTab(id, tab);
      c.tabs.push(tab);
    }
    if (view) tab.view = view;
    if (filters) { tab.filters = filters; tab.offset = 0; tab.count = null; this.renderFilters(id, tab); tab.dirty = true; }
    this.showTab(id, key);
    return tab;
  },

  buildTableTab(id, tab) {
    const seg = h('div', { class: 'seg' });
    tab.renderSeg = () => seg.replaceChildren(...[['data', _t('Datos'), 'table'], ['structure', _t('Estructura'), 'columns'], ['info', _t('Información'), 'activity']].map(([k, label, ic]) =>
      h('button', { class: 'seg-btn' + (tab.view === k ? ' on' : ''), onclick: () => { tab.view = k; this.renderTableView(id, tab); } }, icon(ic), label)));
    tab.filtersEl = h('div', { class: 'pg-filters' });
    tab.whereIn = h('input', { type: 'text', class: 'mono pg-where', placeholder: _t('condición SQL opcional · p. ej.  creado > now() - interval \'1 day\'  · Enter para aplicar'), spellcheck: false,
      onkeydown: (e) => { if (e.key === 'Enter') { tab.where = tab.whereIn.value; tab.offset = 0; tab.count = null; this.loadData(id, tab); } } });
    tab.editBtn = h('button', { class: 'btn small pg-editbtn', onclick: () => this.setEditing(id, tab, !tab.editing) }, icon('edit'), _t('Editar'));
    tab.addBtn = h('button', { class: 'btn small', style: { display: 'none' }, title: _t('Añadir una fila nueva'), onclick: () => this.addRow(id, tab) }, icon('plus'), _t('Fila'));
    tab.roNote = h('span', { class: 'pg-ronote', style: { display: 'none' } });
    tab.pendingEl = h('div', { class: 'pg-pending', style: { display: 'none' } });
    tab.gridWrap = h('div', { class: 'pg-gridwrap' });
    tab.detailEl = h('div', { class: 'pg-detail' });
    tab.dataBar = h('div', { class: 'pg-databar' },
      tab.editBtn, tab.addBtn, tab.roNote,
      h('span', { class: 'pg-sep' }),
      h('button', { class: 'btn small', onclick: () => this.addFilter(id, tab) }, icon('filter'), _t('Filtro')),
      tab.filtersEl,
      h('span', { class: 'spacer' }),
      menuBtn(h('button', { class: 'btn small dd' }, icon('download'), _t('Exportar'), icon('chevDown')), () => this.exportItems(id, tab)),
      h('button', { class: 'btn small icon', title: _t('Recargar'), onclick: () => this.loadData(id, tab) }, icon('refresh')));
    tab.whereRow = h('div', { class: 'pg-whererow' }, h('span', { class: 'faint mono' }, 'WHERE'), tab.whereIn,
      h('button', { class: 'btn small', onclick: () => { tab.where = tab.whereIn.value; tab.offset = 0; tab.count = null; this.loadData(id, tab); } }, _t('Aplicar')));
    tab.content = h('div', { class: 'pg-content' });
    tab.foot = h('div', { class: 'pg-foot' });
    tab.el = h('div', { class: 'pg-tab' },
      h('div', { class: 'pg-toolbar' }, seg,
        (tab.trgWarn = h('button', { class: 'chip warn clickable pg-trgwarn', style: { display: 'none' }, onclick: () => { tab.view = 'structure'; this.renderTableView(id, tab); } })),
        h('span', { class: 'spacer' }), h('span', { class: 'faint mono pg-rel' }, `${tab.db} · ${tab.rel}`)),
      tab.dataBar, tab.whereRow, tab.content, tab.pendingEl, tab.foot);
    tab.el.addEventListener('keydown', (e) => {
      if (Keys.is(e, 'save')) { e.preventDefault(); if (tab.editing) this.review(id, tab); }
    });
    tab.onShow = () => this.renderTableView(id, tab);
  },

  renderTableView(id, tab) {
    tab.renderSeg();
    this.renderTrgWarn(id, tab);
    const data = tab.view === 'data';
    tab.dataBar.style.display = data ? '' : 'none';
    tab.whereRow.style.display = data ? '' : 'none';
    tab.foot.style.display = data ? '' : 'none';
    if (!data) tab.pendingEl.style.display = 'none';
    if (data) {
      if (!tab.result || tab.dirty) { tab.dirty = false; this.loadData(id, tab); } else this.renderData(id, tab);
    } else if (tab.view === 'structure') this.renderStructure(id, tab);
    else this.renderInfo(id, tab);
  },

  async ensureInfo(id, tab, force = false) {
    if (tab.info && !force) return tab.info;
    tab.info = await api.pg.tableInfo(id, tab.db, tab.schema, tab.name);
    return tab.info;
  },

  async loadData(id, tab) {
    if (this.hasChanges(tab)) {
      if (!confirm(_t('Tienes cambios sin guardar en esta tabla.\n\n¿Descartarlos?'))) {
        // volver al estado de la página que se está viendo
        Object.assign(tab, JSON.parse(JSON.stringify(tab.lastState || {})));
        tab.whereIn.value = tab.where;
        this.renderFilters(id, tab);
        this.renderData(id, tab);
        return;
      }
      tab.ch = null;
      this.renderTabbar(id);
    }
    const seq = (tab.seq = (tab.seq || 0) + 1);
    tab.content.classList.add('loading');
    if (!tab.result) tab.content.replaceChildren(h('div', { class: 'empty' }, _t('Cargando…')));
    try {
      if (!tab.info) this.ensureInfo(id, tab).then(() => tab.result && tab.view === 'data' && this.renderData(id, tab)).catch(() => {});
      const r = await api.pg.browse(id, tab.db, tab.schema, tab.name, {
        limit: tab.limit, offset: tab.offset, orderBy: tab.sort?.col, orderDir: tab.sort?.dir,
        filters: tab.filters.filter((f) => f.col), where: tab.where, count: tab.wantCount,
      });
      if (seq !== tab.seq) return;
      if (tab.wantCount) { tab.count = r.count; tab.wantCount = false; }
      tab.result = r;
      tab.sel = null;
      tab.multi = new Set();
      tab.lastState = JSON.parse(JSON.stringify({ offset: tab.offset, limit: tab.limit, sort: tab.sort, filters: tab.filters, where: tab.where }));
      this.renderData(id, tab);
    } catch (err) {
      if (seq !== tab.seq) return;
      tab.wantCount = false;
      tab.result = null;
      tab.pendingEl.style.display = 'none';
      tab.content.replaceChildren(h('pre', { class: 'pg-error selectable' }, err.message));
      tab.foot.replaceChildren();
    } finally {
      if (seq === tab.seq) tab.content.classList.remove('loading');
    }
  },

  renderData(id, tab) {
    const r = tab.result;
    if (!r) return;
    if (!tab.gridWrap.isConnected) tab.content.replaceChildren(tab.gridWrap, tab.detailEl);
    this.renderGrid(id, tab);
    this.renderDetail(id, tab);
    this.renderPending(id, tab);
    this.renderEditBar(id, tab);

    // Paginación y estado
    const from = r.rows.length ? tab.offset + 1 : 0;
    const to = tab.offset + r.rows.length;
    const filtered = tab.filters.some((f) => f.col) || tab.where;
    const total = tab.count ?? (!filtered && tab.meta.estimate >= 0 ? tab.meta.estimate : null);
    const totalTxt = tab.count !== null && tab.count !== undefined ? fmtNum(tab.count) : total !== null ? `~${fmtNum(total)}` : null;
    tab.foot.replaceChildren(...[
      h('span', { class: 'faint' }, `${r.ms} ms`),
      h('span', { class: 'spacer' }),
      h('span', { class: 'pg-range' }, r.rows.length ? `${fmtNum(from)}–${fmtNum(to)}` : _t('Sin filas'),
        totalTxt ? h('span', { class: 'faint' }, ' ' + _t('de {0}', totalTxt)) : null),
      tab.count === null || tab.count === undefined
        ? h('button', { class: 'btn ghost small', title: _t('Contar las filas exactas (puede tardar en tablas grandes)'), onclick: () => { tab.wantCount = true; this.loadData(id, tab); } }, _t('Contar'))
        : null,
      h('select', { class: 'pg-pagesize', title: _t('Filas por página'), onchange: (e) => {
        tab.limit = Number(e.target.value); lsSet('pg.pageSize', tab.limit); tab.offset = 0; this.loadData(id, tab);
      } }, ...PG_PAGES.map((n) => h('option', { value: n, selected: n === tab.limit }, _t('{0} / pág.', n)))),
      h('button', { class: 'btn small icon', title: _t('Página anterior'), disabled: tab.offset === 0, onclick: () => { tab.offset = Math.max(0, tab.offset - tab.limit); this.loadData(id, tab); } }, icon('chevLeft')),
      h('button', { class: 'btn small icon', title: _t('Página siguiente'), disabled: !r.hasMore, onclick: () => { tab.offset += tab.limit; this.loadData(id, tab); } }, icon('chevRight')),
    ].filter(Boolean));
  },

  // Rejilla con los cambios pendientes aplicados (filas nuevas arriba, celdas editadas, filas a borrar).
  renderGrid(id, tab) {
    const r = tab.result;
    const ch = this.changes(tab);
    const { rows, nIns } = this.displayRows(tab);
    const meta = Object.fromEntries((tab.info?.columns || []).map((col) => [col.name, col]));
    const old = tab.gridWrap.querySelector('.pg-gridscroll');
    const scroll = old ? [old.scrollTop, old.scrollLeft] : null;
    const grid = this.grid({
      fields: r.fields, types: r.types, rows, meta, widths: tab.widths, offset: tab.offset, sort: tab.sort, sel: tab.sel,
      onSort: (col) => {
        tab.sort = tab.sort?.col !== col ? { col, dir: 'asc' } : tab.sort.dir === 'asc' ? { col, dir: 'desc' } : null;
        tab.offset = 0;
        this.loadData(id, tab);
      },
      onSelect: (di) => { tab.sel = di; this.renderDetail(id, tab); },
      multiSel: tab.multi || (tab.multi = new Set()),
      checkboxes: true,
      onMulti: () => this.renderPending(id, tab),
      rowLabel: (di, n) => (di < nIns ? '+' : tab.offset + n - nIns + 1),
      rowClass: (di) => (di < nIns ? 'new' : ch.del.has(di - nIns) ? 'del' : ''),
      cellClass: (di, ci) => (di >= nIns && ch.upd.get(di - nIns) && r.fields[ci] in ch.upd.get(di - nIns) ? 'edited' : ''),
      onEditCell: tab.editing ? (di, ci, td) => this.editCell(id, tab, di, ci, td) : null,
      onContext: (di, ci, ev) => FilesView.openMenu(this.cellItems(id, tab, di, ci), ev.clientX, ev.clientY),
      onKey: (e, di) => {
        if (di === null) return;
        if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); this.deleteSelected(id, tab); return; }
        if (!tab.editing) return;
        if (e.key === 'Enter') { e.preventDefault(); const td = tab.gridWrap.querySelector(`tr[data-i="${di}"] td:nth-child(2)`); if (td) this.editCell(id, tab, di, 0, td); }
      },
    });
    tab.gridWrap.replaceChildren(grid.el);
    tab.grid = grid;
    if (scroll) [grid.el.scrollTop, grid.el.scrollLeft] = scroll;
  },

  // ---------- Edición ----------

  editInfo(tab) {
    if (tab.meta.kind !== 'tabla') return { ok: false, why: _t('Las vistas no se pueden editar') };
    if (!tab.info) return { ok: false, why: _t('Cargando la estructura de la tabla…') };
    const pk = tab.info.columns.filter((x) => x.pk).map((x) => x.name);
    if (!pk.length) return { ok: false, why: _t('La tabla no tiene clave primaria: no se puede editar de forma segura (usa el editor SQL)') };
    return { ok: true, pk };
  },

  changes(tab) { return tab.ch || (tab.ch = { upd: new Map(), del: new Set(), ins: [] }); },

  changeCount(tab) {
    const ch = this.changes(tab);
    return { upd: [...ch.upd.keys()].filter((ri) => !ch.del.has(ri)).length, del: ch.del.size, ins: ch.ins.length };
  },

  hasChanges(tab) {
    if (!tab.ch) return false;
    const n = this.changeCount(tab);
    return n.upd + n.del + n.ins > 0;
  },

  // Filas tal como se verán: nuevas arriba (undefined = DEFAULT) y valores editados aplicados.
  displayRows(tab) {
    const r = tab.result;
    const ch = this.changes(tab);
    const ins = ch.ins.map((x) => r.fields.map((f) => (f in x ? x[f] : undefined)));
    const rows = r.rows.map((row, ri) => {
      const u = ch.upd.get(ri);
      return u ? row.map((v, ci) => (r.fields[ci] in u ? u[r.fields[ci]] : v)) : row;
    });
    return { rows: [...ins, ...rows], nIns: ins.length };
  },

  setEditing(id, tab, on) {
    if (on) {
      const e = this.editInfo(tab);
      if (!e.ok) return toast(e.why, true);
    } else if (this.hasChanges(tab)) {
      if (!confirm(_t('Tienes cambios sin guardar. ¿Descartarlos y salir del modo edición?'))) return;
      tab.ch = null;
    }
    tab.editing = on;
    this.renderData(id, tab);
    this.renderTabbar(id);
  },

  setCell(id, tab, di, field, value, { fromDetail = false } = {}) {
    const ch = this.changes(tab);
    const n = ch.ins.length;
    if (di < n) {
      if (value === undefined) delete ch.ins[di][field]; else ch.ins[di][field] = value;
    } else {
      const ri = di - n;
      const orig = tab.result.rows[ri][tab.result.fields.indexOf(field)];
      const u = { ...(ch.upd.get(ri) || {}) };
      if (value === orig || value === undefined) delete u[field]; else u[field] = value;
      if (Object.keys(u).length) ch.upd.set(ri, u); else ch.upd.delete(ri);
    }
    this.renderGrid(id, tab);
    if (!fromDetail) this.renderDetail(id, tab);
    this.renderPending(id, tab);
    this.renderTabbar(id);
  },

  toggleDelete(id, tab, di) {
    const ch = this.changes(tab);
    const n = ch.ins.length;
    if (di < n) {
      ch.ins.splice(di, 1);
      tab.sel = null;
      tab.multi = new Set();
    } else if (ch.del.has(di - n)) ch.del.delete(di - n);
    else ch.del.add(di - n);
    this.renderGrid(id, tab);
    this.renderDetail(id, tab);
    this.renderPending(id, tab);
    this.renderTabbar(id);
  },

  // Marca (o desmarca) para borrar todas las filas seleccionadas.
  deleteSelected(id, tab) {
    if (!tab.editing) {
      const e = this.editInfo(tab);
      if (!e.ok) return toast(e.why, true);
      tab.editing = true;
      this.renderEditBar(id, tab);
    }
    const ch = this.changes(tab);
    const n = ch.ins.length;
    const picked = tab.multi && tab.multi.size ? [...tab.multi] : tab.sel !== null && tab.sel !== undefined ? [tab.sel] : [];
    if (!picked.length) return;
    const existing = picked.filter((di) => di >= n).map((di) => di - n);
    const news = picked.filter((di) => di < n).sort((a, b) => b - a);
    const allMarked = existing.length && existing.every((ri) => ch.del.has(ri));
    for (const ri of existing) { if (allMarked) ch.del.delete(ri); else ch.del.add(ri); }
    for (const di of news) ch.ins.splice(di, 1);
    if (news.length) { tab.multi = new Set(); tab.sel = null; }
    else tab.multi = new Set(picked.map((di) => di - news.length));
    this.renderGrid(id, tab);
    this.renderDetail(id, tab);
    this.renderPending(id, tab);
    this.renderTabbar(id);
    if (!allMarked && existing.length > 1) toast(_t('{0} filas marcadas para borrar · revisa y guarda para aplicarlo', existing.length));
  },

  addRow(id, tab) {
    const ch = this.changes(tab);
    ch.ins.unshift({});
    tab.sel = 0;
    tab.multi = new Set([0]);
    this.renderGrid(id, tab);
    tab.grid.el.scrollTop = 0;
    this.renderDetail(id, tab);
    this.renderPending(id, tab);
    this.renderTabbar(id);
    tab.detailEl.querySelector('textarea, select')?.focus();
  },

  // Editor flotante sobre la celda (Enter guarda, Esc cancela; en textos largos ⌘Enter).
  editCell(id, tab, di, ci, td) {
    const r = tab.result;
    const f = r.fields[ci];
    const t = r.types[ci];
    if (t === 'bytea') return toast(_t('Los datos binarios no se pueden editar aquí'), true);
    const ch = this.changes(tab);
    if (di >= ch.ins.length && ch.del.has(di - ch.ins.length)) return toast(_t('Esta fila está marcada para borrar'), true);
    const cur = this.displayRows(tab).rows[di][ci];
    const text = cur === null || cur === undefined ? '' : String(cur);
    const multi = text.includes('\n') || text.length > 60 || /^jsonb?$/.test(t);
    const box = td.getBoundingClientRect();
    const inp = h(multi ? 'textarea' : 'input', { class: 'pg-cell-in', spellcheck: false, value: text });
    Object.assign(inp.style, {
      left: `${box.left - 1}px`, top: `${box.top - 1}px`, width: `${Math.max(box.width + 2, multi ? 320 : 160)}px`,
      height: multi ? '150px' : `${box.height + 2}px`,
    });
    if (multi && /^jsonb?$/.test(t)) { try { inp.value = JSON.stringify(JSON.parse(text), null, 2); } catch { /* tal cual */ } }
    document.body.append(inp);
    inp.focus();
    inp.select();
    let done = false;
    const finish = (save) => {
      if (done) return;
      done = true;
      inp.remove();
      tab.grid?.el.focus({ preventScroll: true });
      if (!save) return;
      let v = inp.value;
      if (multi && /^jsonb?$/.test(t) && v.trim()) { try { v = JSON.stringify(JSON.parse(v)); } catch { /* lo valida Postgres */ } }
      if (v === text && !(cur === undefined && v !== '')) return;
      if (cur === null && v === '') return; // dejar vacío un NULL no lo cambia
      this.setCell(id, tab, di, f, v);
    };
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); finish(false); }
      else if (e.key === 'Enter' && (!multi || modKey(e))) { e.preventDefault(); finish(true); }
      else if (e.key === 'Tab') { e.preventDefault(); finish(true); }
    });
    inp.addEventListener('blur', () => finish(true));
  },

  cellItems(id, tab, di, ci) {
    const r = tab.result;
    const { rows, nIns } = this.displayRows(tab);
    const v = rows[di][ci];
    const f = r.fields[ci];
    const ch = this.changes(tab);
    const isNew = di < nIns;
    const deleted = !isNew && ch.del.has(di - nIns);
    const edited = !isNew && ch.upd.get(di - nIns) && f in ch.upd.get(di - nIns);
    const td = () => tab.gridWrap.querySelector(`tr[data-i="${di}"] td:nth-child(${ci + 2})`);
    const rowObj = Object.fromEntries(r.fields.map((x, i) => [x, rows[di][i] === undefined ? null : rows[di][i]]));
    const many = tab.multi && tab.multi.size > 1 && tab.multi.has(di) ? [...tab.multi].sort((a, b) => a - b) : null;
    if (many) {
      const sub = many.map((x) => rows[x].map((v) => (v === undefined ? null : v)));
      const existing = many.filter((x) => x >= nIns);
      const allMarked = existing.length && existing.every((x) => ch.del.has(x - nIns));
      return [
        { header: _t('{0} filas seleccionadas', many.length) },
        { icon: 'copy', label: _t('Copiar como CSV'), run: () => { navigator.clipboard.writeText(toCsv(r.fields, sub)); toast(_t('{0} filas copiadas', many.length)); } },
        { icon: 'copy', label: _t('Copiar como JSON'), run: () => { navigator.clipboard.writeText(toJson(r.fields, sub)); toast(_t('{0} filas copiadas', many.length)); } },
        '-',
        { icon: allMarked ? 'refresh' : 'trash', label: allMarked ? _t('No borrar estas {0} filas', many.length) : _t('Borrar {0} filas', many.length), hint: '⌫', danger: !allMarked,
          disabled: !this.editInfo(tab).ok, run: () => this.deleteSelected(id, tab) },
        { icon: 'x', label: _t('Quitar selección'), hint: 'Esc', run: () => tab.grid?.select(di) },
      ];
    }
    return [
      tab.editing ? { icon: 'edit', label: _t('Editar celda'), hint: 'doble clic', disabled: deleted, run: () => this.editCell(id, tab, di, ci, td()) } : null,
      tab.editing ? { icon: 'x', label: _t('Establecer NULL'), disabled: deleted || v === null, run: () => this.setCell(id, tab, di, f, null) } : null,
      tab.editing && isNew ? { icon: 'refresh', label: _t('Usar valor por defecto'), disabled: v === undefined, run: () => this.setCell(id, tab, di, f, undefined) } : null,
      edited ? { icon: 'refresh', label: _t('Restaurar valor original'), run: () => this.setCell(id, tab, di, f, undefined) } : null,
      tab.editing ? '-' : null,
      { icon: 'copy', label: _t('Copiar valor'), run: () => { navigator.clipboard.writeText(v === null || v === undefined ? '' : String(v)); toast(_t('Valor copiado')); } },
      { icon: 'copy', label: _t('Copiar fila como JSON'), run: () => { navigator.clipboard.writeText(JSON.stringify(rowObj, null, 2)); toast(_t('Fila copiada')); } },
      { icon: 'filter', label: _t('Filtrar por este valor'), disabled: isNew, run: () => {
        tab.filters.push(v === null ? { col: f, op: 'null', value: '' } : { col: f, op: '=', value: String(v) });
        this.renderFilters(id, tab); tab.offset = 0; tab.count = null; this.loadData(id, tab);
      } },
      '-',
      tab.editing
        ? { icon: deleted ? 'refresh' : 'trash', label: isNew ? _t('Quitar fila nueva') : deleted ? _t('No borrar esta fila') : _t('Borrar fila'), hint: '⌫', danger: !deleted, run: () => this.toggleDelete(id, tab, di) }
        : { icon: 'edit', label: _t('Activar edición'), run: () => this.setEditing(id, tab, true) },
    ];
  },

  renderEditBar(id, tab) {
    const e = this.editInfo(tab);
    tab.editBtn.classList.toggle('on', !!tab.editing);
    tab.editBtn.disabled = !e.ok && !tab.editing;
    tab.editBtn.title = !e.ok ? e.why : tab.editing ? _t('Salir del modo edición') : _t('Editar, añadir y borrar filas (los cambios se revisan antes de guardar)');
    tab.addBtn.style.display = tab.editing ? '' : 'none';
    // Si no se puede editar, decirlo a la vista (no solo en el tooltip).
    const ro = !e.ok && tab.info;
    tab.roNote.style.display = ro ? '' : 'none';
    tab.roNote.replaceChildren(...(ro ? [icon('lock'), tab.meta.kind !== 'tabla' ? _t('Solo lectura: es una vista') : _t('Solo lectura: la tabla no tiene clave primaria')] : []));
    tab.roNote.title = ro ? e.why : '';
    tab.el.classList.toggle('editing', !!tab.editing);
  },

  renderPending(id, tab) {
    const n = this.changeCount(tab);
    const total = n.upd + n.del + n.ins;
    const nsel = tab.multi ? tab.multi.size : 0;
    if (!tab.editing && !total && nsel < 2) { tab.pendingEl.replaceChildren(); tab.pendingEl.style.display = 'none'; return; }
    tab.pendingEl.style.display = '';
    const ch = this.changes(tab);
    const selExisting = nsel ? [...tab.multi].filter((di) => di >= ch.ins.length) : [];
    const selAllMarked = selExisting.length && selExisting.every((di) => ch.del.has(di - ch.ins.length));
    tab.pendingEl.replaceChildren(...[
      nsel > 1 ? h('span', { class: 'pg-selinfo' },
        h('b', {}, `${nsel} seleccionadas`),
        h('button', { class: 'btn small', title: _t('Copiar las filas seleccionadas como CSV'), onclick: () => {
          const { rows } = this.displayRows(tab);
          const sub = [...tab.multi].sort((a, b) => a - b).map((x) => rows[x].map((v) => (v === undefined ? null : v)));
          navigator.clipboard.writeText(toCsv(tab.result.fields, sub)); toast(_t('{0} filas copiadas', nsel));
        } }, icon('copy'), _t('Copiar')),
        this.editInfo(tab).ok
          ? h('button', { class: 'btn small ' + (selAllMarked ? '' : 'danger'), onclick: () => this.deleteSelected(id, tab) }, icon(selAllMarked ? 'refresh' : 'trash'), selAllMarked ? _t('No borrar') : _t('Borrar {0}', nsel))
          : h('span', { class: 'faint', title: this.editInfo(tab).why }, _t('(no se pueden borrar: solo lectura)')),
        h('button', { class: 'btn small ghost', title: 'Esc', onclick: () => tab.grid?.select(tab.sel) }, _t('Quitar selección'))) : null,
      tab.editing || total ? icon('edit') : null,
      total
        ? h('span', {}, h('b', {}, tn(total, _t('{0} cambio sin guardar'), _t('{0} cambios sin guardar'))),
          h('span', { class: 'faint' }, ' · ', [n.upd ? tn(n.upd, '{0} editada', '{0} editadas') : null, n.ins ? tn(n.ins, '{0} nueva', '{0} nuevas') : null, n.del ? _t('{0} a borrar', n.del) : null].filter(Boolean).join(' · ')))
        : !tab.editing ? null : h('span', { class: 'faint' }, nsel > 1 ? '' : _t('Doble clic para editar · ⌘clic o ⇧clic (o las casillas) para elegir varias filas · ⌫ marca para borrar · nada se guarda hasta pulsar Guardar')),
      h('span', { class: 'spacer' }),
      total ? h('button', { class: 'btn small ghost', onclick: () => { if (confirm(_t('¿Descartar todos los cambios sin guardar?'))) { tab.ch = null; tab.sel = null; this.renderData(id, tab); this.renderTabbar(id); } } }, _t('Descartar')) : null,
      h('button', { class: 'btn small primary', disabled: !total, title: Keys.label('save'), onclick: () => this.review(id, tab) }, _t('Revisar y guardar…')),
    ].filter(Boolean));
  },

  buildOps(tab) {
    const r = tab.result;
    const ch = this.changes(tab);
    const { pk } = this.editInfo(tab);
    const pkOf = (row) => Object.fromEntries(pk.map((k) => [k, row[r.fields.indexOf(k)]]));
    const ops = [];
    for (const [ri, u] of ch.upd) if (!ch.del.has(ri)) ops.push({ type: 'update', pk: pkOf(r.rows[ri]), set: { ...u } });
    if (ch.del.size === 1) ops.push({ type: 'delete', pk: pkOf(r.rows[[...ch.del][0]]) });
    else if (ch.del.size > 1) ops.push({ type: 'deleteMany', pks: [...ch.del].sort((a, b) => a - b).map((ri) => pkOf(r.rows[ri])) });
    for (const x of [...ch.ins].reverse()) ops.push({ type: 'insert', values: Object.fromEntries(Object.entries(x).filter(([, v]) => v !== undefined)) });
    return ops;
  },

  // SQL equivalente, solo para mostrarlo (al guardar se usan parámetros, no este texto).
  previewSql(tab, ops) {
    const types = Object.fromEntries(tab.info.columns.map((x) => [x.name, x.type]));
    const lit = (k, v) => {
      if (v === null) return 'NULL';
      if (/^(integer|bigint|smallint|numeric.*|real|double precision)$/.test(types[k]) && /^-?\d+(\.\d+)?$/.test(String(v))) return String(v);
      return `'${String(v).replace(/'/g, "''")}'${/^(text|character varying.*|varchar.*)$/.test(types[k]) ? '' : '::' + types[k]}`;
    };
    const rel = `${pgQ(tab.schema)}.${pgQ(tab.name)}`;
    const where = (pk) => Object.entries(pk).map(([k, v]) => (v === null ? `${pgQ(k)} IS NULL` : `${pgQ(k)} = ${lit(k, v)}`)).join(' AND ');
    return ['BEGIN;', ...ops.map((o) => {
      if (o.type === 'update') return `UPDATE ${rel}\n   SET ${Object.entries(o.set).map(([k, v]) => `${pgQ(k)} = ${lit(k, v)}`).join(',\n       ')}\n WHERE ${where(o.pk)};`;
      if (o.type === 'delete') return `DELETE FROM ${rel}\n WHERE ${where(o.pk)};`;
      if (o.type === 'deleteMany') {
        const keys = Object.keys(o.pks[0]);
        const shown = o.pks.slice(0, 30);
        const more = o.pks.length > shown.length ? _t('\n   -- … y {0} filas más', o.pks.length - shown.length) : '';
        if (keys.length === 1) {
          const vals = shown.map((pk) => lit(keys[0], pk[keys[0]]));
          const lines = [];
          for (let i = 0; i < vals.length; i += 10) lines.push(vals.slice(i, i + 10).join(', '));
          return `DELETE FROM ${rel}\n WHERE ${pgQ(keys[0])} IN (${lines.join(',\n   ')}${more ? ', …' : ''});${more}\n-- ${o.pks.length} filas`;
        }
        return `DELETE FROM ${rel}\n WHERE ${shown.map((pk) => `(${where(pk)})`).join('\n    OR ')};${more}\n-- ${o.pks.length} filas`;
      }
      const keys = Object.keys(o.values);
      return keys.length
        ? `INSERT INTO ${rel} (${keys.map(pgQ).join(', ')})\nVALUES (${keys.map((k) => lit(k, o.values[k])).join(', ')});`
        : `INSERT INTO ${rel} DEFAULT VALUES;`;
    }), 'COMMIT;'].join('\n\n');
  },

  review(id, tab) {
    if (!this.hasChanges(tab)) return;
    const ops = this.buildOps(tab);
    const n = this.changeCount(tab);
    const pre = h('pre', { class: 'pg-code selectable pg-review-sql' });
    pre.innerHTML = this.previewSql(tab, ops).split('\n').map(hlSql).join('\n');
    const err = h('div', { class: 'pg-error', style: { display: 'none', margin: '10px 0 0' } });
    const ok = h('button', { type: 'submit', class: 'btn ' + (n.del ? 'danger' : 'primary') }, n.del ? tn(n.del, _t('Guardar (incluye {0} borrado)'), _t('Guardar (incluye {0} borrados)')) : _t('Guardar cambios'));
    const dlg = h('dialog', { class: 'pg-review' });
    const close = () => { dlg.close(); dlg.remove(); };
    dlg.append(h('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        ok.disabled = true;
        ok.textContent = _t('Guardando…');
        err.style.display = 'none';
        try {
          const res = await api.pg.apply(id, tab.db, tab.schema, tab.name, ops);
          close();
          tab.ch = null;
          tab.sel = null;
          toast(tn(res.rows, _t('Guardado · {0} fila afectada'), _t('Guardado · {0} filas afectadas')));
          this.loadData(id, tab);
          this.renderTabbar(id);
        } catch (e2) {
          err.textContent = _t('No se guardó nada (se deshizo la transacción):\n{0}', e2.message);
          err.style.display = '';
          ok.disabled = false;
          ok.textContent = _t('Reintentar');
        }
      },
    },
      h('div', { class: 'm-head' }, _t('Revisar cambios')),
      h('div', { class: 'm-body' },
        h('div', { class: 'pg-review-sum' },
          n.upd ? h('span', { class: 'chip warn' }, tn(n.upd, '{0} editada', '{0} editadas')) : null,
          n.ins ? h('span', { class: 'chip ok' }, tn(n.ins, '{0} nueva', '{0} nuevas')) : null,
          n.del ? h('span', { class: 'chip bad' }, _t('{0} a borrar', n.del)) : null,
          h('span', { class: 'faint' }, _t('en {0} · {1}', tab.db, tab.rel))),
        h('p', { class: 'muted', style: { margin: '10px 0' } }, _t('Todo se aplica en una sola transacción: si algo falla, no se guarda nada. Cada fila se identifica por su clave primaria.')),
        pre, err),
      h('div', { class: 'm-foot' }, h('span', { class: 'spacer' }),
        h('button', { type: 'button', class: 'btn', onclick: close }, _t('Cancelar')), ok)));
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
    document.body.append(dlg);
    dlg.showModal();
    ok.focus();
  },

  // Panel lateral con todos los campos de la fila elegida; en modo edición, cada campo se puede cambiar.
  renderDetail(id, tab) {
    const el = tab.detailEl;
    const r = tab.result;
    const { rows, nIns } = r ? this.displayRows(tab) : { rows: [], nIns: 0 };
    const di = tab.sel;
    if (di === null || di === undefined || !rows[di]) {
      el.classList.remove('open');
      el.replaceChildren();
      return;
    }
    el.classList.add('open');
    const row = rows[di];
    const ch = this.changes(tab);
    const isNew = di < nIns;
    const ri = di - nIns;
    const deleted = !isNew && ch.del.has(ri);
    const upd = (!isNew && ch.upd.get(ri)) || {};
    const meta = Object.fromEntries((tab.info?.columns || []).map((col) => [col.name, col]));
    const editing = tab.editing && !deleted;
    const rowObj = Object.fromEntries(r.fields.map((x, i) => [x, row[i] === undefined ? null : row[i]]));
    el.replaceChildren(
      h('div', { class: 'pg-detail-head' },
        h('b', {}, isNew ? _t('Fila nueva') : _t('Fila {0}', fmtNum(tab.offset + ri + 1))),
        deleted ? h('span', { class: 'chip bad' }, _t('se borrará')) : isNew ? h('span', { class: 'chip ok' }, 'nueva') : Object.keys(upd).length ? h('span', { class: 'chip warn' }, 'editada') : null,
        h('span', { class: 'spacer' }),
        tab.editing ? h('button', { class: 'icon-btn' + (deleted ? '' : ' danger'), title: isNew ? _t('Quitar fila nueva') : deleted ? _t('No borrar esta fila') : _t('Marcar para borrar'), onclick: () => this.toggleDelete(id, tab, di) }, icon(deleted ? 'refresh' : 'trash')) : null,
        h('button', { class: 'icon-btn', title: _t('Copiar como JSON'), onclick: () => { navigator.clipboard.writeText(JSON.stringify(rowObj, null, 2)); toast(_t('Fila copiada como JSON')); } }, icon('copy')),
        h('button', { class: 'icon-btn', title: _t('Cerrar'), onclick: () => { tab.sel = null; tab.grid?.select(null); this.renderDetail(id, tab); } }, icon('x'))),
      h('div', { class: 'pg-detail-body' + (deleted ? ' deleted' : '') }, ...r.fields.map((f, i) => {
        const v = row[i];
        const m = meta[f] || {};
        const t = r.types[i];
        const changed = f in upd;
        let val;
        if (editing && t !== 'bytea') {
          val = this.fieldEditor(id, tab, di, f, t, v, m, isNew);
        } else if (v === undefined) val = h('span', { class: 'null' }, `DEFAULT${m.default ? ' · ' + m.default : ''}`);
        else if (v === null) val = h('span', { class: 'null' }, 'NULL');
        else if (/^jsonb?$/.test(t)) {
          let pretty = String(v);
          try { pretty = JSON.stringify(JSON.parse(v), null, 2); } catch { /* tal cual */ }
          val = h('pre', { class: 'json selectable' }, pretty);
        } else val = h('div', { class: 'v selectable' }, t === 'bool' ? (v === 't' || v === true ? 'true' : 'false') : String(v));
        return h('div', { class: 'pg-field' + (changed ? ' changed' : '') },
          h('div', { class: 'pg-field-head' },
            m.pk ? h('span', { class: 'k pk', title: _t('Clave primaria') }, icon('key')) : m.fk ? h('span', { class: 'k fk', title: '→ ' + m.fk }, icon('link')) : null,
            h('span', { class: 'n' }, f), h('span', { class: 'pg-type' }, m.type || t), h('span', { class: 'spacer' }),
            changed ? h('button', { class: 'btn ghost small', title: _t('Restaurar el valor original'), onclick: () => this.setCell(id, tab, di, f, undefined) }, _t('Restaurar')) : null,
            !isNew && m.fk && v !== null && v !== undefined ? h('button', { class: 'btn ghost small', title: _t('Abrir {0} filtrado por este valor', m.fk), onclick: () => this.followFk(id, m.fk, v) }, icon('link'), _t('Ir')) : null,
            v !== null && v !== undefined ? h('button', { class: 'icon-btn', title: _t('Copiar valor'), onclick: () => { navigator.clipboard.writeText(String(v)); toast(_t('Valor copiado')); } }, icon('copy')) : null),
          val);
      })));
  },

  fieldEditor(id, tab, di, f, t, v, m, isNew) {
    const commit = (nv) => {
      this.setCell(id, tab, di, f, nv, { fromDetail: true });
      wrap.classList.toggle('changed', true);
    };
    let input;
    if (t === 'bool') {
      const cur = v === undefined ? '' : v === null ? 'null' : v === 't' || v === true || v === 'true' ? 'true' : 'false';
      input = h('select', { class: 'pg-fin', onchange: (e) => commit(e.target.value === '' ? undefined : e.target.value === 'null' ? null : e.target.value) },
        isNew ? h('option', { value: '', selected: cur === '' }, `DEFAULT${m.default ? ' · ' + m.default : ''}`) : null,
        h('option', { value: 'true', selected: cur === 'true' }, 'true'),
        h('option', { value: 'false', selected: cur === 'false' }, 'false'),
        m.nullable !== false ? h('option', { value: 'null', selected: cur === 'null' }, 'NULL') : null);
    } else {
      let text = v === null || v === undefined ? '' : String(v);
      if (/^jsonb?$/.test(t) && text) { try { text = JSON.stringify(JSON.parse(text), null, 2); } catch { /* tal cual */ } }
      input = h('textarea', {
        class: 'pg-fin mono', spellcheck: false, value: text, rows: Math.min(10, Math.max(1, text.split('\n').length)),
        placeholder: v === undefined ? (m.default && /^nextval\(/.test(m.default) ? 'DEFAULT · autoincremental' : `DEFAULT${m.default ? ' · ' + m.default : ''}`) : v === null ? 'NULL' : '',
        oninput: (e) => { e.target.rows = Math.min(10, Math.max(1, e.target.value.split('\n').length)); },
        onchange: (e) => {
          let nv = e.target.value;
          if (/^jsonb?$/.test(t) && nv.trim()) { try { nv = JSON.stringify(JSON.parse(nv)); } catch { /* lo valida Postgres */ } }
          if (nv === '' && (v === null || v === undefined)) return; // vacío sobre NULL/DEFAULT: sin cambio
          commit(nv);
        },
        onkeydown: (e) => { if (Keys.is(e, 'save')) { e.preventDefault(); e.target.dispatchEvent(new Event('change')); this.review(id, tab); } },
      });
    }
    const wrap = h('div', { class: 'pg-fin-wrap' }, input,
      t !== 'bool' && m.nullable !== false && v !== null ? h('button', { class: 'pg-null-btn', type: 'button', title: _t('Establecer NULL'), onclick: () => { this.setCell(id, tab, di, f, null); } }, 'NULL') : null);
    return wrap;
  },

  // fk: "schema.tabla(col)" → abre esa tabla filtrada por col = valor.
  followFk(id, fk, value) {
    const c = this.ctx(id);
    const m = fk.match(/^(.+)\.([^.(]+)\((.+)\)$/);
    if (!m) return;
    const [, schema, name, col] = m;
    const t = c.tables.find((x) => x.schema === schema && x.name === name) || { schema, name, kind: 'tabla', estimate: -1, size: null };
    this.openTable(id, t, 'data', [{ col, op: '=', value: String(value) }]);
  },

  addFilter(id, tab) {
    const cols = tab.result?.fields || tab.info?.columns.map((x) => x.name) || [];
    tab.filters.push({ col: cols[0] || '', op: 'contains', value: '' });
    this.renderFilters(id, tab, true);
  },

  renderFilters(id, tab, focusLast = false) {
    const cols = tab.result?.fields || tab.info?.columns.map((x) => x.name) || tab.filters.map((f) => f.col);
    const apply = () => { tab.offset = 0; tab.count = null; this.loadData(id, tab); };
    tab.filtersEl.replaceChildren(...tab.filters.map((f, i) => {
      const val = h('input', { type: 'text', class: 'pg-fval', value: f.value, placeholder: 'valor',
        style: { display: f.op === 'null' || f.op === 'notnull' ? 'none' : '' },
        oninput: (e) => { f.value = e.target.value; }, onkeydown: (e) => { if (e.key === 'Enter') apply(); } });
      return h('div', { class: 'pg-filter' },
        h('select', { onchange: (e) => { f.col = e.target.value; } }, ...cols.map((cn) => h('option', { value: cn, selected: cn === f.col }, cn))),
        h('select', { onchange: (e) => { f.op = e.target.value; val.style.display = f.op === 'null' || f.op === 'notnull' ? 'none' : ''; if (val.style.display === 'none') apply(); } },
          ...PG_OPS.map(([k, label]) => h('option', { value: k, selected: k === f.op }, label))),
        val,
        h('button', { class: 'icon-btn', title: _t('Quitar filtro'), onclick: () => { tab.filters.splice(i, 1); this.renderFilters(id, tab); apply(); } }, icon('x')));
    }));
    if (focusLast) tab.filtersEl.querySelector('.pg-filter:last-child .pg-fval')?.focus();
  },

  exportItems(id, tab) {
    const r = tab.result;
    const name = tab.name;
    const save = async (ext, content) => {
      const p = await api.pg.exportFile(`${name}.${ext}`, content);
      if (p) toast(_t('Exportado'));
    };
    return [
      { header: _t('Página actual') },
      { icon: 'download', label: _t('Guardar como CSV…'), disabled: !r, run: () => save('csv', toCsv(r.fields, r.rows)) },
      { icon: 'download', label: _t('Guardar como JSON…'), disabled: !r, run: () => save('json', toJson(r.fields, r.rows)) },
      { icon: 'copy', label: _t('Copiar como CSV'), disabled: !r, run: () => { navigator.clipboard.writeText(toCsv(r.fields, r.rows)); toast(_t('Copiado')); } },
      '-',
      { icon: 'code', label: _t('Abrir esta consulta en el editor'), disabled: !r, run: () => this.openSql(id, r.sql.replace(/ LIMIT \d+ OFFSET \d+$/, ` LIMIT ${tab.limit} OFFSET ${tab.offset}`) + ';') },
    ];
  },

  // ---------- Rejilla de resultados ----------

  grid({ fields, types, rows, meta = {}, widths = {}, offset = 0, sort = null, sel = null, onSort, onSelect, clientSort = false,
    rowLabel = null, rowClass = null, cellClass = null, onEditCell = null, onContext = null, onKey = null,
    multiSel = null, checkboxes = false, onMulti = null }) {
    const order = rows.map((_, i) => i);
    let csort = null;
    const table = h('table', { class: 'pg-grid' });
    const colgroup = h('colgroup', {}, h('col', { style: { width: checkboxes ? '74px' : '52px' } }));
    const cols = fields.map((f, i) => {
      if (!widths[f]) {
        let len = f.length + 3;
        for (let r = 0; r < Math.min(rows.length, 40); r++) {
          const v = rows[r][i];
          len = Math.max(len, v === null || v === undefined ? 7 : Math.min(String(v).length, 48));
        }
        widths[f] = Math.max(70, Math.min(360, len * 7.4 + 22));
      }
      const col = h('col', { style: { width: widths[f] + 'px' } });
      colgroup.append(col);
      return col;
    });
    colgroup.append(h('col')); // columna de relleno: absorbe el ancho sobrante
    const isNum = (i) => PG_NUM.has(types[i]);
    const head = h('tr', {}, h('th', { class: 'rn' + (checkboxes ? ' chk' : '') }, checkboxes ? h('input', { type: 'checkbox', tabindex: -1, title: _t('Seleccionar todas las filas de la página') }) : '#'), ...fields.map((f, i) => {
      const m = meta[f] || {};
      const s = clientSort ? csort : sort;
      const th = h('th', { class: (isNum(i) ? 'num ' : '') + (s && s.col === f ? 'sorted' : ''), title: _t('{0} · {1}{2}\nClic para ordenar', f, m.type || types[i], m.fk ? '\n→ ' + m.fk : ''),
        onclick: (e) => {
          if (e.target.classList.contains('rs')) return;
          if (clientSort) {
            csort = !csort || csort.col !== f ? { col: f, dir: 'asc' } : csort.dir === 'asc' ? { col: f, dir: 'desc' } : null;
            this.sortRows(order, rows, i, csort, isNum(i));
            renderBody();
            head.querySelectorAll('th').forEach((x) => x.classList.remove('sorted'));
            if (csort) th.classList.add('sorted');
            th.querySelector('.arrow').textContent = csort ? (csort.dir === 'asc' ? '↑' : '↓') : '';
          } else onSort && onSort(f);
        } },
      h('div', { class: 'th' },
        m.pk ? h('span', { class: 'k pk' }, icon('key')) : m.fk ? h('span', { class: 'k fk' }, icon('link')) : null,
        h('span', { class: 'n ellipsis' }, f),
        h('span', { class: 'arrow' }, s && s.col === f ? (s.dir === 'asc' ? '↑' : '↓') : '')),
      h('div', { class: 't' }, types[i] || ''),
      h('span', { class: 'rs', onmousedown: (e) => {
        e.preventDefault(); e.stopPropagation();
        const x0 = e.clientX; const w0 = widths[f];
        document.body.classList.add('resizing');
        const mv = (ev) => { widths[f] = Math.max(50, w0 + ev.clientX - x0); cols[i].style.width = widths[f] + 'px'; };
        const up = () => { document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up); document.body.classList.remove('resizing'); };
        document.addEventListener('mousemove', mv);
        document.addEventListener('mouseup', up);
      } }));
      return th;
    }));
    const tbody = h('tbody');
    // Selección: `selected` es la fila activa (la del panel de detalle); `multi`, todas las marcadas.
    let selected = sel ?? null;
    const multi = multiSel || new Set(selected !== null ? [selected] : []);
    if (selected !== null && !multi.size) multi.add(selected);
    let anchor = selected;
    const cell = (v, i, ri) => {
      const extra = cellClass ? ' ' + cellClass(ri, i) : '';
      if (v === undefined) return h('td', { class: 'default' + extra }, 'DEFAULT');
      if (v === null) return h('td', { class: 'null' + extra }, 'NULL');
      const t = types[i];
      if (t === 'bool') {
        const on = v === true || v === 't' || v === 'true';
        return h('td', { class: 'bool ' + (on ? 'yes' : 'no') + extra }, on ? 'true' : 'false');
      }
      const s = String(v);
      const cls = isNum(i) ? 'num' : /^jsonb?$/.test(t) ? 'json' : /^(timestamp|timestamptz|date|time)/.test(t) ? 'date' : t === 'uuid' ? 'uuid' : '';
      return h('td', { class: cls + extra }, s.length > 300 ? s.slice(0, 300) + '…' : s);
    };
    const rnCell = (ri, n) => {
      const label = rowLabel ? rowLabel(ri, n) : offset + n + 1;
      if (!checkboxes) return h('td', { class: 'rn' }, label);
      return h('td', { class: 'rn chk' }, h('input', { type: 'checkbox', tabindex: -1, checked: multi.has(ri) }), h('span', {}, label));
    };
    const renderBody = () => {
      const frag = document.createDocumentFragment();
      order.forEach((ri, n) => {
        const cls = (multi.has(ri) ? 'sel ' : '') + (ri === selected ? 'cur ' : '') + (rowClass ? rowClass(ri) : '');
        frag.append(h('tr', { class: cls, 'data-i': ri }, rnCell(ri, n), ...rows[ri].map((v, i) => cell(v, i, ri)), h('td', { class: 'fill' })));
      });
      tbody.replaceChildren(frag);
    };
    renderBody();
    head.append(h('th', { class: 'fill' }));
    table.append(colgroup, h('thead', {}, head), tbody);
    const allBox = checkboxes ? head.firstChild.querySelector('input') : null;
    const paint = () => {
      for (const tr of tbody.children) {
        const ri = Number(tr.dataset.i);
        tr.classList.toggle('sel', multi.has(ri));
        tr.classList.toggle('cur', ri === selected);
        const cb = tr.firstChild.querySelector('input');
        if (cb) cb.checked = multi.has(ri);
      }
      if (allBox) {
        allBox.checked = multi.size > 0 && multi.size === order.length;
        allBox.indeterminate = multi.size > 0 && multi.size < order.length;
      }
    };
    const changed = () => {
      paint();
      onSelect && onSelect(selected);
      onMulti && onMulti(multi);
    };
    // mode: 'single' | 'toggle' (⌘clic) | 'range' (⇧clic)
    const pick = (ri, mode = 'single') => {
      if (ri === null) { multi.clear(); selected = null; anchor = null; return changed(); }
      if (mode === 'toggle') {
        if (multi.has(ri)) {
          multi.delete(ri);
          selected = selected === ri ? (multi.size ? [...multi].pop() : null) : selected;
        } else { multi.add(ri); selected = ri; }
        anchor = ri;
      } else if (mode === 'range' && anchor !== null) {
        const a = order.indexOf(anchor);
        const b = order.indexOf(ri);
        multi.clear();
        for (const x of order.slice(Math.min(a, b), Math.max(a, b) + 1)) multi.add(x);
        selected = ri;
      } else {
        multi.clear();
        multi.add(ri);
        selected = ri;
        anchor = ri;
      }
      changed();
    };
    const selectAll = () => {
      order.forEach((ri) => multi.add(ri));
      if (selected === null) selected = order[0] ?? null;
      changed();
    };
    if (allBox) {
      allBox.addEventListener('click', (e) => {
        e.stopPropagation();
        if (multi.size === order.length) pick(null); else selectAll();
      });
    }
    tbody.addEventListener('mousedown', (e) => { if (e.shiftKey) e.preventDefault(); }); // sin selección de texto con ⇧
    tbody.addEventListener('click', (e) => {
      const tr = e.target.closest('tr');
      if (!tr) return;
      const ri = Number(tr.dataset.i);
      const onBox = checkboxes && e.target.closest('td.rn');
      pick(ri, e.shiftKey ? 'range' : modKey(e) || onBox ? 'toggle' : 'single');
    });
    const at = (td) => {
      const tr = td.closest('tr');
      return [Number(tr.dataset.i), [...tr.children].indexOf(td) - 1];
    };
    tbody.addEventListener('dblclick', (e) => {
      const td = e.target.closest('td');
      if (!td || td.classList.contains('rn') || td.classList.contains('fill')) return;
      const [ri, ci] = at(td);
      if (onEditCell) return onEditCell(ri, ci, td);
      const v = rows[ri][ci];
      navigator.clipboard.writeText(v === null || v === undefined ? '' : String(v));
      toast(_t('Valor copiado'));
    });
    tbody.addEventListener('contextmenu', (e) => {
      const td = e.target.closest('td');
      if (!td || !onContext) return;
      e.preventDefault();
      e.stopPropagation();
      const [ri, ci] = at(td);
      if (!multi.has(ri)) pick(ri); // clic derecho fuera de la selección: seleccionar solo esa fila
      else { selected = ri; changed(); }
      onContext(ri, Math.max(0, Math.min(ci, fields.length - 1)), e);
    });
    const wrap = h('div', { class: 'pg-gridscroll', tabindex: 0, onkeydown: (e) => {
      if (modKey(e) && e.key === 'a') { e.preventDefault(); return selectAll(); }
      if (e.key === 'Escape' && multi.size > 1) { e.preventDefault(); return pick(selected); }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return onKey && onKey(e, selected);
      e.preventDefault();
      const pos = selected === null ? -1 : order.indexOf(selected);
      const next = order[Math.max(0, Math.min(order.length - 1, pos + (e.key === 'ArrowDown' ? 1 : -1)))];
      if (next === undefined) return;
      if (e.shiftKey) {
        if (anchor === null) anchor = selected ?? next;
        const a = order.indexOf(anchor);
        const b = order.indexOf(next);
        multi.clear();
        for (const x of order.slice(Math.min(a, b), Math.max(a, b) + 1)) multi.add(x);
        selected = next;
        changed();
      } else pick(next);
      tbody.querySelector(`tr[data-i="${next}"]`)?.scrollIntoView({ block: 'nearest' });
    } }, table);
    return { el: wrap, select: (ri) => pick(ri), selection: () => [...multi] };
  },

  sortRows(order, rows, i, s, numeric) {
    if (!s) { order.sort((a, b) => a - b); return; }
    const dir = s.dir === 'asc' ? 1 : -1;
    order.sort((a, b) => {
      const x = rows[a][i];
      const y = rows[b][i];
      if (x === null) return 1;
      if (y === null) return -1;
      return (numeric ? Number(x) - Number(y) : String(x).localeCompare(String(y), 'es', { numeric: true })) * dir;
    });
  },

  // ---------- Estructura e información ----------

  async renderStructure(id, tab) {
    tab.content.replaceChildren(h('div', { class: 'empty' }, _t('Cargando estructura…')));
    let info;
    try { info = await this.ensureInfo(id, tab); } catch (err) { tab.content.replaceChildren(h('pre', { class: 'pg-error' }, err.message)); return; }
    if (tab.view !== 'structure') return;
    const c = this.ctx(id);
    const section = (title, count, body) => h('div', { class: 'pg-section' }, h('h3', {}, title, count !== null ? h('span', { class: 'pg-count' }, count) : null), body);
    const consType = { p: _t('Clave primaria'), f: _t('Clave foránea'), u: _t('Única'), c: 'Check', x: _t('Exclusión'), t: 'Trigger' };
    tab.content.replaceChildren(h('div', { class: 'pg-doc' },
      info.stats.viewdef ? section(_t('Definición de la vista'), null, (() => {
        const pre = h('pre', { class: 'pg-code selectable' });
        pre.innerHTML = info.stats.viewdef.split('\n').map(hlSql).join('\n'); // hlSql escapa el texto
        return pre;
      })()) : null,
      section(_t('Columnas'), info.columns.length, h('table', { class: 'data pg-struct' },
        h('thead', {}, h('tr', {}, h('th', {}, '#'), h('th', {}, _t('Columna')), h('th', {}, _t('Tipo')), h('th', {}, _t('Nulo')), h('th', {}, _t('Por defecto')), h('th', {}, _t('Clave')), h('th', {}, _t('Comentario')))),
        h('tbody', {}, info.columns.map((col, i) => h('tr', {},
          h('td', { class: 'faint' }, i + 1),
          h('td', { class: 'mono strong' }, col.name),
          h('td', { class: 'mono pg-typecell' }, col.type),
          h('td', {}, col.nullable ? h('span', { class: 'faint' }, _t('sí')) : h('span', { class: 'chip muted' }, 'NOT NULL')),
          h('td', { class: 'mono faint ellipsis', title: col.default || '' }, col.default || ''),
          h('td', {}, col.pk ? h('span', { class: 'chip warn' }, icon('key'), 'PK') : null,
            col.fk ? h('button', { class: 'chip info clickable', title: _t('Abrir tabla referenciada'), onclick: () => {
              const m = col.fk.match(/^(.+)\.([^.(]+)\(/);
              const t = m && c.tables.find((x) => x.schema === m[1] && x.name === m[2]);
              if (t) this.openTable(id, t, 'structure');
            } }, icon('link'), col.fk) : null),
          h('td', { class: 'muted' }, col.comment || '')))))),
      section(_t('Índices'), info.indexes.length, info.indexes.length ? h('table', { class: 'data pg-struct' },
        h('thead', {}, h('tr', {}, h('th', {}, _t('Nombre')), h('th', {}, _t('Definición')), h('th', { class: 'num' }, _t('Tamaño')), h('th', { class: 'num' }, _t('Usos')))),
        h('tbody', {}, info.indexes.map((x) => h('tr', {},
          h('td', { class: 'mono' }, x.name, ' ', x.primary ? h('span', { class: 'chip warn' }, 'PK') : x.unique ? h('span', { class: 'chip info' }, _t('único')) : null),
          h('td', { class: 'mono faint pg-def', title: x.def }, x.def.replace(/^CREATE (UNIQUE )?INDEX \S+ ON \S+ /, '')),
          h('td', { class: 'num faint' }, fmtBytes(x.size)),
          h('td', { class: 'num ' + (x.scans === 0 && !x.primary ? 'c-warn' : 'faint'), title: x.scans === 0 && !x.primary ? _t('Este índice no se ha usado nunca desde las últimas estadísticas') : '' }, x.scans === null || x.scans === undefined ? '—' : fmtNum(x.scans))))))
        : h('div', { class: 'faint' }, _t('Sin índices'))),
      section(_t('Restricciones'), info.constraints.length, info.constraints.length ? h('table', { class: 'data pg-struct' },
        h('tbody', {}, info.constraints.map((x) => h('tr', {},
          h('td', { class: 'mono' }, x.name), h('td', {}, h('span', { class: 'chip' }, consType[x.type] || x.type)), h('td', { class: 'mono faint pg-def', title: x.def }, x.def)))))
        : h('div', { class: 'faint' }, _t('Sin restricciones'))),
      this.triggersSection(id, tab, info),
      section(_t('Referenciada por'), info.referencedBy.length, info.referencedBy.length ? h('div', { class: 'pg-refs' }, info.referencedBy.map((x) => {
        const t = c.tables.find((y) => y.schema === x.schema && y.name === x.table);
        return h('button', { class: 'pg-ref', disabled: !t, onclick: () => this.openTable(id, t, 'structure') },
          icon('table'), h('b', {}, x.schema === 'public' ? x.table : `${x.schema}.${x.table}`), h('span', { class: 'faint mono ellipsis' }, x.def));
      })) : h('div', { class: 'faint' }, _t('Ninguna tabla apunta a esta')))));
  },

  async renderInfo(id, tab) {
    tab.content.replaceChildren(h('div', { class: 'empty' }, _t('Cargando…')));
    let info;
    try { info = await this.ensureInfo(id, tab, true); } catch (err) { tab.content.replaceChildren(h('pre', { class: 'pg-error' }, err.message)); return; }
    if (tab.view !== 'info') return;
    const s = info.stats;
    const card = (k, v, sub = '', cls = '') => h('div', { class: 'pg-card ' + cls }, h('div', { class: 'k' }, k), h('div', { class: 'v' }, v), h('div', { class: 'sub faint' }, sub));
    const deadPct = s.live ? (s.dead / (s.live + s.dead)) * 100 : 0;
    const scans = (s.seq_scan || 0) + (s.idx_scan || 0);
    // «2026-11-28 11:52:39.5+00» → fecha local legible
    const when = (t) => {
      if (!t) return 'nunca';
      const ms = Date.parse(String(t).replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00'));
      return isNaN(ms) ? String(t) : fmtWhen(ms);
    };
    const bar = (parts) => h('div', { class: 'pg-stack' }, ...parts.filter((p) => p.v > 0).map((p) => h('i', { style: { flex: p.v, background: p.c }, title: `${p.l}: ${fmtBytes(p.v)}` })));
    tab.content.replaceChildren(h('div', { class: 'pg-doc' },
      s.comment ? h('p', { class: 'muted' }, s.comment) : null,
      h('div', { class: 'pg-cards' },
        card(_t('Filas'), fmtNum(s.live ?? s.estimate), s.live !== null && s.live !== undefined ? _t('vivas (estadísticas)') : _t('estimación')),
        card(_t('Tamaño total'), fmtBytes(s.total), _t('tabla {0} · índices {1}', fmtBytes(s.table), fmtBytes(s.indexes))),
        card(_t('Filas muertas'), fmtNum(s.dead), s.live ? `${deadPct.toFixed(1)}% · ${deadPct > 20 ? 'conviene VACUUM' : 'normal'}` : '', deadPct > 20 ? 'warn' : ''),
        card(_t('Lecturas'), fmtNum(scans), scans ? _t('{0}% por índice', Math.round(((s.idx_scan || 0) / scans) * 100)) : '', scans > 1000 && (s.idx_scan || 0) / scans < 0.5 ? 'warn' : ''),
        card(_t('Escrituras'), fmtNum((s.inserts || 0) + (s.updates || 0) + (s.deletes || 0)), _t('{0} ins · {1} act · {2} borr', fmtNum(s.inserts), fmtNum(s.updates), fmtNum(s.deletes)))),
      h('div', { class: 'pg-section' }, h('h3', {}, _t('Distribución del espacio')),
        bar([{ v: s.table, c: 'var(--disk)', l: _t('Tabla') }, { v: s.indexes, c: 'var(--ram)', l: _t('Índices') }, { v: Math.max(0, s.total - s.table - s.indexes), c: 'var(--warn)', l: _t('TOAST y otros') }]),
        h('div', { class: 'pg-legend' },
          h('span', {}, h('i', { style: { background: 'var(--disk)' } }), _t('Tabla '), fmtBytes(s.table)),
          h('span', {}, h('i', { style: { background: 'var(--ram)' } }), _t('Índices '), fmtBytes(s.indexes)),
          h('span', {}, h('i', { style: { background: 'var(--warn)' } }), _t('TOAST/otros '), fmtBytes(Math.max(0, s.total - s.table - s.indexes))))),
      h('div', { class: 'pg-section' }, h('h3', {}, _t('Mantenimiento')),
        h('table', { class: 'data pg-struct' }, h('tbody', {},
          h('tr', {}, h('td', { class: 'muted' }, _t('Último VACUUM')), h('td', {}, when(s.last_vacuum)), h('td', { class: 'muted' }, 'Autovacuum'), h('td', {}, when(s.last_autovacuum))),
          h('tr', {}, h('td', { class: 'muted' }, _t('Último ANALYZE')), h('td', {}, when(s.last_analyze)), h('td', { class: 'muted' }, 'Autoanalyze'), h('td', {}, when(s.last_autoanalyze))))))));
  },

  // ---------- Acciones sobre triggers y funciones ----------

  // Diálogo de confirmación con el SQL exacto. typeToConfirm: hay que escribir ese texto para habilitar el botón.
  confirmAction({ title, intro, details = [], sql, ok = _t('Confirmar'), danger = false, typeToConfirm = null, run }) {
    return new Promise((resolve) => {
      const pre = h('pre', { class: 'pg-code selectable pg-review-sql' });
      pre.innerHTML = sql.split('\n').map(hlSql).join('\n');
      const err = h('div', { class: 'pg-error', style: { display: 'none', margin: '10px 0 0' } });
      const btn = h('button', { type: 'submit', class: 'btn ' + (danger ? 'danger' : 'primary'), disabled: !!typeToConfirm }, ok);
      const typed = typeToConfirm ? h('input', { type: 'text', class: 'mono', spellcheck: false, placeholder: typeToConfirm,
        oninput: (e) => { btn.disabled = e.target.value !== typeToConfirm; } }) : null;
      const dlg = h('dialog', { class: 'pg-review' });
      const close = (v) => { dlg.close(); dlg.remove(); resolve(v); };
      dlg.append(h('form', {
        onsubmit: async (e) => {
          e.preventDefault();
          if (typeToConfirm && typed.value !== typeToConfirm) return;
          btn.disabled = true;
          const label = btn.textContent;
          btn.textContent = _t('Aplicando…');
          err.style.display = 'none';
          try {
            const res = await run();
            close(res ?? true);
          } catch (e2) {
            const m = e2.message;
            // Los errores de permisos de Postgres, explicados.
            err.textContent = /must be owner|permission denied|debe ser due/i.test(m)
              ? _t('Tu usuario de Postgres no tiene permiso para esto: hace falta ser el dueño de la tabla/función o superusuario. No se cambió nada.\n\nPostgres: {0}', m)
              : /depends on|depende/i.test(m) ? _t('Otros objetos dependen de esto, así que Postgres no lo eliminó (no se usa CASCADE).\n\nPostgres: {0}', m) : m;
            err.style.display = '';
            btn.disabled = false;
            btn.textContent = label;
          }
        },
      },
        h('div', { class: 'm-head' }, title),
        h('div', { class: 'm-body' },
          h('p', { style: { marginTop: 0 } }, ...[].concat(intro)),
          ...details,
          pre,
          typed ? h('label', { class: 'pg-typeconfirm' }, h('span', { class: 'muted' }, _t('Escribe '), h('b', { class: 'mono' }, typeToConfirm), _t(' para confirmar')), typed) : null,
          err),
        h('div', { class: 'm-foot' }, h('span', { class: 'spacer' }),
          h('button', { type: 'button', class: 'btn', onclick: () => close(false) }, _t('Cancelar')), btn)));
      dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(false); });
      document.body.append(dlg);
      dlg.showModal();
      (typed || btn).focus();
    });
  },

  // Tras cambiar triggers o funciones: refrescar árbol, estructuras y pestañas de función abiertas.
  async refreshAfterDdl(id) {
    const c = this.ctx(id);
    await this.loadTables(id);
    for (const t of c.tabs) {
      if (t.type === 'table') {
        t.info = null;
        this.renderTrgWarn(id, t);
        if (t.key === c.active && t.view === 'structure') this.renderStructure(id, t);
      } else if (t.type === 'function' && t.loaded) this.loadFunction(id, t);
    }
  },

  saveToHistory(id, sql, db) {
    lsSet(`pg.history.${id}`, [{ sql, db, t: Date.now() }, ...this.history(id).filter((x) => x.sql !== sql)].slice(0, 50));
  },

  // Fragmento del cuerpo de la función, para explicar qué deja de pasar al desactivar el trigger.
  async fnPreview(id, db, foid) {
    try {
      const f = await api.pg.fn(id, db, foid);
      const body = (f.def || '').split('\n');
      const start = Math.max(0, body.findIndex((l) => /^(AS|BEGIN)\b/i.test(l.trim())));
      const lines = body.slice(start, start + 14);
      const pre = h('pre', { class: 'pg-code pg-fnpeek' });
      pre.innerHTML = lines.map(hlSql).join('\n') + (body.length > start + 14 ? '\n…' : '');
      return [h('div', { class: 'pg-peek-title faint' }, _t('Lo que hace {0}():', f.name)), pre, f.comment ? h('p', { class: 'muted', style: { margin: '6px 0 0' } }, f.comment) : null];
    } catch {
      return [];
    }
  },

  async setTrigger(id, db, x, enable) {
    const rel = `${pgQ(x.schema)}.${pgQ(x.table)}`;
    const ev = trgSummary(x.def);
    const details = enable ? [] : await this.fnPreview(id, db, x.foid);
    const done = await this.confirmAction({
      title: enable ? _t('Activar trigger') : _t('Desactivar trigger'),
      intro: enable
        ? tx('{0} volverá a ejecutar {1}() en {2} de {3}.', h('b', { class: 'mono' }, x.name), x.func, ev.events?.join('/') || _t('sus eventos'), h('b', {}, x.table))
        : tx('{0} dejará de ejecutarse. Mientras esté desactivado, {1} no correrá en {2} de {3}. Lo que haga esa función (auditoría, fechas, validaciones…) no ocurrirá para los cambios de ese periodo.',
          h('b', { class: 'mono' }, x.name), h('b', {}, `${x.func}()`), ev.events?.join('/') || _t('sus eventos'), h('b', {}, x.table)),
      details: details.length ? [h('div', { class: 'pg-peek' }, ...details)] : [],
      sql: `ALTER TABLE ${rel} ${enable ? 'ENABLE' : 'DISABLE'} TRIGGER ${pgQ(x.name)};`,
      ok: enable ? _t('Activar') : _t('Desactivar'),
      danger: !enable,
      run: () => api.pg.triggerSet(id, db, x.schema, x.table, x.name, enable),
    });
    if (!done) return;
    toast(_t('Trigger {0} {1}', x.name, enable ? 'activado' : 'desactivado'));
    this.refreshAfterDdl(id);
  },

  async setAllTriggers(id, db, schema, table, enable, count) {
    const rel = `${pgQ(schema)}.${pgQ(table)}`;
    const done = await this.confirmAction({
      title: enable ? _t('Activar todos los triggers') : _t('Desactivar todos los triggers'),
      intro: enable
        ? tx('Se activarán los {0} triggers de {1}.', count, h('b', {}, table))
        : tx('Se desactivarán los {0} triggers de {1}. Ninguna de sus funciones se ejecutará hasta que los vuelvas a activar. Los controles de claves foráneas no se tocan.', count, h('b', {}, table)),
      sql: `ALTER TABLE ${rel} ${enable ? 'ENABLE' : 'DISABLE'} TRIGGER USER;`,
      ok: enable ? _t('Activar todos') : _t('Desactivar todos'),
      danger: !enable,
      run: () => api.pg.triggersSetAll(id, db, schema, table, enable),
    });
    if (!done) return;
    toast(_t('Triggers de {0} {1}', table, enable ? 'activados' : 'desactivados'));
    this.refreshAfterDdl(id);
  },

  async dropTrigger(id, db, x) {
    const rel = `${pgQ(x.schema)}.${pgQ(x.table)}`;
    const res = await this.confirmAction({
      title: _t('Eliminar trigger'),
      intro: tx('Se eliminará {0} de {1}. {2}, pero su definición se guardará en el Historial de consultas para poder recrearlo. La función {3}() no se borra.',
        h('b', { class: 'mono' }, x.name), h('b', {}, x.table), h('b', {}, _t('No se puede deshacer')), x.func),
      details: [h('div', { class: 'pg-peek-title faint' }, _t('Definición actual:')), (() => { const p = h('pre', { class: 'pg-code pg-fnpeek' }); p.innerHTML = hlSql(x.def + ';'); return p; })()],
      sql: `DROP TRIGGER ${pgQ(x.name)} ON ${rel};`,
      ok: _t('Eliminar trigger'),
      danger: true,
      typeToConfirm: x.name,
      run: () => api.pg.dropTrigger(id, db, x.schema, x.table, x.name),
    });
    if (!res) return;
    this.saveToHistory(id, _t('-- Trigger eliminado el {0}\n{1}', new Date().toLocaleString(locale()), res.def), db);
    toast(_t('Trigger {0} eliminado · su definición está en Historial', x.name));
    this.refreshAfterDdl(id);
  },

  async dropFunction(id, tab) {
    const f = tab.fn;
    const kindWord = f.kind === 'p' ? 'PROCEDURE' : f.kind === 'a' ? 'AGGREGATE' : 'FUNCTION';
    const res = await this.confirmAction({
      title: f.kind === 'p' ? _t('Eliminar procedimiento') : _t('Eliminar función'),
      intro: tx('Se eliminará {0}. {1}, pero su definición se guardará en el Historial de consultas. Si alguna vista u otra función depende de ella, Postgres no dejará borrarla (no se usa CASCADE).',
        h('b', { class: 'mono' }, `${f.schema}.${f.name}(${f.args})`), h('b', {}, _t('No se puede deshacer'))),
      sql: `DROP ${kindWord} ${pgQ(f.schema)}.${pgQ(f.name)}(${f.args});`,
      ok: _t('Eliminar'),
      danger: true,
      typeToConfirm: f.name,
      run: () => api.pg.dropFunction(id, tab.db, tab.oid),
    });
    if (!res) return;
    if (res.def) this.saveToHistory(id, _t('-- Función eliminada el {0}\n{1}', new Date().toLocaleString(locale()), res.def), tab.db);
    toast(_t('{0}() eliminada · su definición está en Historial', f.name));
    this.closeTab(id, tab.key);
    this.refreshAfterDdl(id);
  },

  // Aviso en la barra de la tabla cuando tiene triggers desactivados.
  renderTrgWarn(id, tab) {
    const c = this.ctx(id);
    if (!tab.trgWarn) return;
    const off = (c.triggers || []).filter((x) => x.schema === tab.schema && x.table === tab.name && x.enabled === 'D');
    tab.trgWarn.style.display = off.length ? '' : 'none';
    tab.trgWarn.replaceChildren(...(off.length ? [icon('alert'), tn(off.length, '{0} trigger desactivado', '{0} triggers desactivados')] : []));
    tab.trgWarn.title = off.map((x) => x.name).join(', ');
  },

  triggersSection(id, tab, info) {
    const list = (info.triggers || []).map((x) => ({ ...x, schema: tab.schema, table: tab.name }));
    const off = list.filter((x) => x.enabled === 'D').length;
    const head = h('div', { class: 'pg-sec-head' },
      h('h3', {}, _t('Triggers'), h('span', { class: 'pg-count' }, list.length)),
      off ? h('span', { class: 'chip warn' }, icon('alert'), tn(off, '{0} desactivado', '{0} desactivados')) : null,
      h('span', { class: 'spacer' }),
      list.length > 1 && off ? h('button', { class: 'btn small', onclick: () => this.setAllTriggers(id, tab.db, tab.schema, tab.name, true, list.length) }, icon('play'), _t('Activar todos')) : null,
      list.length > 1 && off < list.length ? h('button', { class: 'btn small', onclick: () => this.setAllTriggers(id, tab.db, tab.schema, tab.name, false, list.length) }, icon('pause'), _t('Desactivar todos')) : null);
    const body = list.length ? h('table', { class: 'data pg-struct' },
      h('thead', {}, h('tr', {}, h('th', {}, _t('Nombre')), h('th', {}, _t('Cuándo')), h('th', {}, _t('Eventos')), h('th', {}, _t('Por')), h('th', {}, _t('Función')), h('th', {}, _t('Estado')), h('th', {}))),
      h('tbody', {}, list.map((x) => {
        const ev = trgSummary(x.def);
        const cond = (x.def.match(/\sWHEN\s+\((.+)\)\s+EXECUTE/i) || [])[1];
        const on = x.enabled !== 'D';
        return h('tr', { title: x.def, class: on ? '' : 'pg-trg-off' },
          h('td', { class: 'mono strong' }, icon('zap'), ' ', x.name),
          h('td', {}, h('span', { class: 'chip ' + (ev.when === 'BEFORE' ? 'warn' : 'info') }, ev.when || '—')),
          h('td', { class: 'mono' }, (ev.events || []).join(', '), cond ? h('div', { class: 'faint', style: { fontSize: '11px' }, title: cond }, `si ${cond.slice(0, 60)}${cond.length > 60 ? '…' : ''}`) : null),
          h('td', { class: 'faint' }, ev.per === 'fila' ? _t('cada fila') : _t('sentencia')),
          h('td', {}, h('button', { class: 'chip info clickable', title: _t('Ver la función'), onclick: () => this.openFunction(id, { oid: x.foid, schema: x.fschema, name: x.func }) }, icon('fn'), `${x.fschema === 'public' ? '' : x.fschema + '.'}${x.func}()`)),
          h('td', {}, on ? h('span', { class: 'chip ok' }, 'activo') : h('span', { class: 'chip warn' }, 'desactivado')),
          h('td', { class: 'actions nowrap' },
            h('button', { class: 'btn small', onclick: () => this.setTrigger(id, tab.db, x, !on) }, icon(on ? 'pause' : 'play'), on ? _t('Desactivar') : _t('Activar')),
            h('button', { class: 'btn small icon danger', title: _t('Eliminar trigger'), onclick: () => this.dropTrigger(id, tab.db, x) }, icon('trash'))));
      }))) : h('div', { class: 'faint' }, _t('Sin triggers · puedes crear uno desde el editor SQL → Plantillas → Nuevo trigger'));
    return h('div', { class: 'pg-section' }, head, body);
  },

  // ---------- Funciones ----------

  openFunction(id, x) {
    const c = this.ctx(id);
    const key = `f:${c.db}:${x.oid}`;
    const existing = c.tabs.find((t) => t.key === key);
    if (existing) return this.showTab(id, key);
    const tab = { key, type: 'function', db: c.db, oid: x.oid, title: `${x.name}()`, tip: `${c.db} · ${x.schema}.${x.name}`, icon: 'fn' };
    tab.content = h('div', { class: 'pg-doc' }, h('div', { class: 'empty' }, _t('Cargando…')));
    tab.el = h('div', { class: 'pg-tab' }, h('div', { class: 'pg-scroll' }, tab.content));
    tab.onShow = () => { if (!tab.loaded) this.loadFunction(id, tab); };
    this.addTab(id, tab);
    this.renderTree(id);
  },

  async loadFunction(id, tab) {
    try {
      tab.fn = await api.pg.fn(id, tab.db, tab.oid);
      tab.loaded = true;
      this.renderFunction(id, tab);
    } catch (err) {
      tab.content.replaceChildren(h('pre', { class: 'pg-error' }, err.message));
    }
  },

  renderFunction(id, tab) {
    const c = this.ctx(id);
    const f = tab.fn;
    const kind = { f: _t('Función'), p: _t('Procedimiento'), a: _t('Agregado'), w: _t('Función de ventana') }[f.kind] || _t('Función');
    const vol = { i: ['IMMUTABLE', _t('siempre devuelve lo mismo con los mismos argumentos')], s: ['STABLE', _t('no modifica datos; resultado estable dentro de una consulta')], v: ['VOLATILE', _t('puede cambiar datos o dar resultados distintos')] }[f.volatility];
    const pre = h('pre', { class: 'pg-code selectable pg-fndef' });
    pre.innerHTML = (f.def || _t('-- Sin definición disponible (p. ej. funciones de agregado)')).split('\n').map(hlSql).join('\n');
    tab.content.replaceChildren(...[
      h('div', { class: 'pg-ovhead' },
        h('h2', { class: 'mono' }, f.name), h('span', { class: 'faint' }, `${f.schema} · ${kind}`), h('span', { class: 'spacer' }),
        h('button', { class: 'btn small', onclick: () => { navigator.clipboard.writeText(f.def || ''); toast(_t('Definición copiada')); } }, icon('copy'), _t('Copiar')),
        f.def ? h('button', { class: 'btn small primary', title: _t('Abre el CREATE OR REPLACE en una consulta nueva para modificarla'), onclick: () => this.openSql(id, f.def.trim() + ';') }, icon('code'), _t('Editar en SQL')) : null,
        h('button', {
          class: 'btn small danger', disabled: f.triggers.length > 0,
          title: f.triggers.length ? _t('No se puede eliminar: la usan {0} trigger(s). Elimínalos primero.', f.triggers.length) : _t('Eliminar (pide confirmación)'),
          onclick: () => this.dropFunction(id, tab),
        }, icon('trash'), _t('Eliminar')),
        h('button', { class: 'btn small icon', title: _t('Recargar'), onclick: () => this.loadFunction(id, tab) }, icon('refresh'))),
      h('div', { class: 'pg-sig mono selectable' },
        h('span', { class: 'h-kw' }, f.kind === 'p' ? 'PROCEDURE ' : 'FUNCTION '),
        h('span', { class: 'n' }, `${f.schema}.${f.name}`), '(', h('span', { class: 'args' }, f.args || ''), ')',
        f.result ? [h('span', { class: 'faint' }, '  →  '), h('span', { class: 'h-key' }, f.result)] : null),
      f.comment ? h('p', { class: 'muted' }, f.comment) : null,
      h('div', { class: 'chips', style: { margin: '10px 0 18px' } },
        h('span', { class: 'chip info' }, f.lang),
        vol ? h('span', { class: 'chip', title: vol[1] }, vol[0]) : null,
        f.secdef ? h('span', { class: 'chip warn', title: _t('Se ejecuta con los permisos de su dueño, no del que la llama') }, icon('lock'), 'SECURITY DEFINER') : null,
        h('span', { class: 'chip muted' }, _t('dueño: {0}', f.owner)),
        f.result === 'trigger' ? h('span', { class: 'chip', title: _t('Función pensada para usarse desde un trigger') }, icon('zap'), _t('función de trigger')) : null),
      f.triggers.length ? h('div', { class: 'pg-section' }, h('h3', {}, _t('Usada por triggers'), h('span', { class: 'pg-count' }, f.triggers.length)),
        h('div', { class: 'pg-refs' }, f.triggers.map((x) => {
          const t = c.tables.find((y) => y.schema === x.schema && y.name === x.table);
          const ev = trgSummary(x.def);
          return h('button', { class: 'pg-ref', disabled: !t, onclick: () => this.openTable(id, t, 'structure') },
            icon('zap'), h('b', {}, x.name),
            h('span', { class: 'muted' }, _t('en {0}', x.schema === 'public' ? x.table : x.schema + '.' + x.table)),
            h('span', { class: 'chip' }, ev.short),
            x.enabled === 'D' ? h('span', { class: 'chip muted' }, 'desactivado') : null);
        }))) : null,
      h('div', { class: 'pg-section' }, h('h3', {}, _t('Definición')), pre),
    ].filter(Boolean));
  },

  // ---------- Editor SQL ----------

  history(id) { return lsGet(`pg.history.${id}`, []); },

  openSql(id, text = '') {
    const c = this.ctx(id);
    const n = ++c.sqlSeq;
    const tab = { key: `sql:${n}`, type: 'sql', db: c.db, title: _t('Consulta {0}', n), icon: 'code', running: false };
    tab.status = h('span', { class: 'faint' }, _t('{0} ejecuta · con texto seleccionado ejecuta solo eso', Keys.label('runSql') || '▶'));
    tab.runBtn = h('button', { class: 'btn primary small', onclick: () => this.runSql(id, tab) }, icon('play'), _t('Ejecutar'));
    tab.cancelBtn = h('button', { class: 'btn danger small', style: { display: 'none' }, onclick: () => api.pg.cancel(id, tab.db).then(() => toast(_t('Cancelando…'))).catch((e) => toast(e.message, true)) }, icon('stop'), _t('Cancelar'));
    tab.dbLabel = h('span', { class: 'chip', title: _t('Base de datos donde se ejecuta') }, icon('database'), tab.db);
    tab.ed = createEditor({ text, name: 'consulta.sql', onRun: () => this.runSql(id, tab), placeholder: 'SELECT * FROM …' });
    tab.results = h('div', { class: 'pg-results' }, h('div', { class: 'empty' }, _t('Los resultados aparecerán aquí.')));
    const edWrap = h('div', { class: 'pg-sqled', style: { height: lsGet('pg.edHeight', 220) + 'px' } }, tab.ed.el);
    const splitter = h('div', { class: 'pg-split', title: _t('Arrastra para cambiar el tamaño') });
    splitter.addEventListener('mousedown', (e) => {
      e.preventDefault();
      const y0 = e.clientY; const h0 = edWrap.offsetHeight;
      document.body.classList.add('resizing-v');
      const mv = (ev) => { edWrap.style.height = Math.max(90, Math.min(window.innerHeight - 260, h0 + ev.clientY - y0)) + 'px'; };
      const up = () => { document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up); document.body.classList.remove('resizing-v'); lsSet('pg.edHeight', edWrap.offsetHeight); };
      document.addEventListener('mousemove', mv);
      document.addEventListener('mouseup', up);
    });
    tab.el = h('div', { class: 'pg-tab' },
      h('div', { class: 'pg-toolbar' }, tab.runBtn, tab.cancelBtn,
        menuBtn(h('button', { class: 'btn small dd' }, icon('logs'), _t('Historial'), icon('chevDown')), () => {
          const hist = this.history(id);
          if (!hist.length) return [{ label: _t('Todavía no has ejecutado consultas'), disabled: true, run: () => {} }];
          return [{ header: _t('Últimas consultas') }, ...hist.slice(0, 25).map((x) => ({
            icon: 'code', label: x.sql.replace(/\s+/g, ' ').slice(0, 70), hint: x.db,
            run: () => { tab.ed.setValue(x.sql); tab.ed.focus(); },
          })), '-', { icon: 'trash', label: _t('Vaciar historial'), danger: true, run: () => lsSet(`pg.history.${id}`, []) }];
        }),
        menuBtn(h('button', { class: 'btn small dd' }, icon('layers'), _t('Plantillas'), icon('chevDown')), () => this.templates(tab)),
        h('span', { class: 'spacer' }), tab.dbLabel),
      edWrap, splitter, tab.results, h('div', { class: 'pg-foot' }, tab.status));
    tab.onShow = () => requestAnimationFrame(() => { tab.ed.refresh(); tab.ed.focus(); });
    this.addTab(id, tab);
    return tab;
  },

  templates(tab) {
    const put = (sql) => { tab.ed.setValue(sql); tab.ed.focus(); };
    return [
      { header: _t('Consultas útiles') },
      { icon: 'table', label: _t('Tablas más grandes'), run: () => put(`SELECT schemaname || '.' || relname AS tabla,
       pg_size_pretty(pg_total_relation_size(relid)) AS total,
       n_live_tup AS filas, n_dead_tup AS muertas
FROM pg_stat_user_tables
ORDER BY pg_total_relation_size(relid) DESC
LIMIT 20;`) },
      { icon: 'activity', label: _t('Consultas en curso'), run: () => put(`SELECT pid, usename, state, now() - query_start AS duracion, left(query, 200) AS consulta
FROM pg_stat_activity
WHERE state <> 'idle' AND pid <> pg_backend_pid()
ORDER BY query_start;`) },
      { icon: 'lock', label: _t('Bloqueos'), run: () => put(`SELECT a.pid, a.usename, l.mode, l.granted, c.relname, left(a.query, 120) AS consulta
FROM pg_locks l
JOIN pg_stat_activity a ON a.pid = l.pid
LEFT JOIN pg_class c ON c.oid = l.relation
WHERE NOT l.granted OR l.mode LIKE '%Exclusive%'
ORDER BY l.granted, a.query_start;`) },
      { icon: 'alert', label: _t('Índices sin usar'), run: () => put(`SELECT schemaname || '.' || relname AS tabla, indexrelname AS indice,
       pg_size_pretty(pg_relation_size(indexrelid)) AS tamano, idx_scan AS usos
FROM pg_stat_user_indexes
WHERE idx_scan = 0
ORDER BY pg_relation_size(indexrelid) DESC;`) },
      '-',
      { header: _t('Crear') },
      { icon: 'zap', label: _t('Nuevo trigger (con su función)'), run: () => put(`-- 1) Función que ejecutará el trigger
CREATE OR REPLACE FUNCTION public.mi_funcion_trigger()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  -- NEW: fila nueva (INSERT/UPDATE) · OLD: fila anterior (UPDATE/DELETE)
  NEW.actualizado := now();
  RETURN NEW;
END;
$$;

-- 2) Trigger
CREATE TRIGGER mi_trigger
BEFORE UPDATE ON public.mi_tabla
FOR EACH ROW
EXECUTE FUNCTION public.mi_funcion_trigger();`) },
      { icon: 'fn', label: _t('Nueva función'), run: () => put(`CREATE OR REPLACE FUNCTION public.mi_funcion(p_id integer)
RETURNS text
LANGUAGE sql
STABLE
AS $$
  SELECT 'hola ' || p_id;
$$;`) },
      '-',
      { icon: 'search', label: _t('Consultas más lentas (pg_stat_statements)'), run: () => put(`-- Requiere la extensión pg_stat_statements
SELECT round(mean_exec_time::numeric, 1) AS ms_media, calls, left(query, 200) AS consulta
FROM pg_stat_statements
ORDER BY mean_exec_time DESC
LIMIT 20;`) },
    ];
  },

  async runSql(id, tab) {
    const c = this.ctx(id);
    if (tab.running) return;
    const sql = (tab.ed.selection().trim() || tab.ed.getValue().trim());
    if (!sql) return;
    tab.running = true;
    tab.runBtn.disabled = true;
    tab.cancelBtn.style.display = '';
    tab.status.className = 'faint';
    tab.status.textContent = _t('Ejecutando…');
    this.renderTabbar(id);
    const t0 = performance.now();
    const timer = setInterval(() => { tab.status.textContent = _t('Ejecutando… {0}', fmtSecs((performance.now() - t0) / 1000)); }, 250);
    try {
      const r = await api.pg.query(id, tab.db, sql);
      lsSet(`pg.history.${id}`, [{ sql, db: tab.db, t: Date.now() }, ...this.history(id).filter((x) => x.sql !== sql)].slice(0, 50));
      tab.result = r;
      if (r.fields.length) {
        const grid = this.grid({ fields: r.fields, types: r.types, rows: r.rows, widths: {}, clientSort: true });
        tab.results.replaceChildren(h('div', { class: 'pg-gridwrap' }, grid.el));
        tab.status.className = '';
        tab.status.replaceChildren(
          h('b', {}, tn(r.rows.length, '{1} fila', '{1} filas', fmtNum(r.rows.length))),
          h('span', { class: 'faint' }, _t(' · {0} ms{1}', r.ms, r.truncated ? _t(' · se muestran las primeras 2.000') : '')), ' ',
          h('button', { class: 'btn ghost small', onclick: () => { navigator.clipboard.writeText(toCsv(r.fields, r.rows)); toast(_t('Copiado como CSV')); } }, icon('copy'), 'CSV'),
          h('button', { class: 'btn ghost small', onclick: async () => { if (await api.pg.exportFile('consulta.csv', toCsv(r.fields, r.rows))) toast(_t('Exportado')); } }, icon('download'), _t('Exportar')));
      } else {
        tab.results.replaceChildren(h('div', { class: 'empty' }, h('h2', {}, `${r.command || 'Consulta'} ejecutada`),
          h('p', {}, r.rowCount !== null && r.rowCount !== undefined ? tn(r.rowCount, '{1} fila afectada', '{1} filas afectadas', fmtNum(r.rowCount)) : '')));
        tab.status.className = 'ok-text';
        tab.status.textContent = _t('{0} · {1} ms', r.command || 'OK', r.ms);
      }
      if (/^\s*(create|drop|alter)\s/im.test(sql)) this.loadTables(id);
    } catch (err) {
      tab.status.className = 'err';
      tab.status.textContent = /canceling statement due to user request/i.test(err.message) ? _t('Cancelada') : _t('Error');
      tab.results.replaceChildren(h('pre', { class: 'pg-error selectable' }, err.message));
    } finally {
      clearInterval(timer);
      tab.running = false;
      tab.runBtn.disabled = false;
      tab.cancelBtn.style.display = 'none';
      this.renderTabbar(id);
    }
  },

  // ---------- Actividad ----------

  openOverview(id) {
    const c = this.ctx(id);
    const existing = c.tabs.find((t) => t.type === 'overview');
    if (existing) return this.showTab(id, existing.key);
    const tab = { key: 'overview', type: 'overview', title: _t('Actividad'), icon: 'activity' };
    tab.content = h('div', { class: 'pg-doc' }, h('div', { class: 'empty' }, _t('Cargando…')));
    tab.el = h('div', { class: 'pg-tab' }, h('div', { class: 'pg-scroll' }, tab.content));
    tab.onShow = () => this.refreshOverview(id, tab);
    tab.timer = setInterval(() => {
      if (c.root.isConnected && c.active === tab.key && !document.hidden) this.refreshOverview(id, tab, true);
    }, 5000);
    tab.onClose = () => clearInterval(tab.timer);
    this.addTab(id, tab);
  },

  async refreshOverview(id, tab, quiet = false) {
    const c = this.ctx(id);
    if (tab.busy) return;
    tab.busy = true;
    try {
      const o = await api.pg.overview(id, c.db);
      this.renderOverview(id, tab, o);
    } catch (err) {
      if (!quiet) tab.content.replaceChildren(h('pre', { class: 'pg-error' }, err.message));
    } finally {
      tab.busy = false;
    }
  },

  renderOverview(id, tab, o) {
    const c = this.ctx(id);
    const card = (k, v, sub = '', cls = '') => h('div', { class: 'pg-card ' + cls }, h('div', { class: 'k' }, k), h('div', { class: 'v' }, v), h('div', { class: 'sub faint' }, sub));
    const active = o.conns.active || 0;
    const total = Object.values(o.conns).reduce((a, b) => a + b, 0);
    const maxTop = Math.max(1, ...o.top.map((t) => t.size));
    const durCls = (s) => (s > 300 ? 'bad' : s > 30 ? 'warn' : '');
    const scroll = tab.el.firstChild.scrollTop;
    tab.content.replaceChildren(
      h('div', { class: 'pg-ovhead' }, h('h2', {}, c.db), h('span', { class: 'faint' }, o.version), h('span', { class: 'spacer' }),
        h('span', { class: 'faint pg-live' }, h('span', { class: 'dot online' }), _t('Se actualiza cada 5 s'))),
      h('div', { class: 'pg-cards' },
        card(_t('Tamaño'), fmtBytes(o.size), _t('{0} tablas y vistas', c.tables.length)),
        Object.assign(card(_t('Conexiones'), `${total}`, _t('{0} activas · máx. {1} · ver todas →', active, o.maxConn), (total / o.maxConn > 0.8 ? 'warn ' : '') + 'clickable'), { onclick: () => this.openConnections(id), title: _t('Ver todas las conexiones') }),
        card(_t('Caché'), o.cacheHit === null ? '—' : `${o.cacheHit.toFixed(1)}%`, _t('lecturas servidas desde memoria'), o.cacheHit !== null && o.cacheHit < 90 ? 'warn' : ''),
        card(_t('Transacciones'), fmtNum(o.commits), `${fmtNum(o.rollbacks)} revertidas${o.deadlocks ? ` · ${o.deadlocks} deadlocks` : ''}`, o.deadlocks ? 'warn' : ''),
        card(_t('Encendido'), fmtUptime(o.uptime), _t('desde el último reinicio'))),
      h('div', { class: 'pg-cols2' },
        h('div', { class: 'pg-section' }, h('h3', {}, _t('Tablas más grandes')),
          o.top.length ? h('div', { class: 'pg-bars' }, o.top.map((t) => {
            const tt = c.tables.find((x) => x.schema === t.schema && x.name === t.name);
            return h('button', { class: 'pg-barrow', disabled: !tt, onclick: () => this.openTable(id, tt) },
              h('span', { class: 'n ellipsis' }, t.schema === 'public' ? t.name : `${t.schema}.${t.name}`),
              h('span', { class: 'b' }, h('i', { style: { width: `${(t.size / maxTop) * 100}%` } })),
              h('span', { class: 'v' }, fmtBytes(t.size)),
              h('span', { class: 'r faint' }, t.rows >= 0 ? _t('~{0} filas', fmtNum(t.rows)) : ''));
          })) : h('div', { class: 'faint' }, _t('Sin tablas'))),
        h('div', { class: 'pg-section' }, h('h3', {}, _t('Bases de datos')),
          h('div', { class: 'pg-bars' }, c.dbs.map((d) => h('button', { class: 'pg-barrow' + (d.name === c.db ? ' on' : ''), onclick: () => { c.dbSel.value = d.name; this.setDb(id, d.name); } },
            h('span', { class: 'n ellipsis' }, d.name),
            h('span', { class: 'b' }, h('i', { style: { width: `${(d.size / Math.max(...c.dbs.map((x) => x.size))) * 100}%` } })),
            h('span', { class: 'v' }, fmtBytes(d.size))))))),
      h('div', { class: 'pg-section' }, h('h3', {}, _t('Consultas en curso'), h('span', { class: 'pg-count' }, o.activity.length)),
        o.activity.length ? h('table', { class: 'data pg-act' },
          h('thead', {}, h('tr', {}, h('th', {}, 'PID'), h('th', {}, _t('Usuario')), h('th', {}, _t('Estado')), h('th', { class: 'num' }, _t('Duración')), h('th', {}, _t('Consulta')), h('th', {}))),
          h('tbody', {}, o.activity.map((a) => h('tr', {},
            h('td', { class: 'mono faint' }, a.pid),
            h('td', {}, a.user || '—', h('div', { class: 'faint', style: { fontSize: '11px' } }, [a.app, a.db].filter(Boolean).join(' · '))),
            h('td', {}, h('span', { class: 'chip ' + (a.state === 'active' ? 'ok' : a.state === 'idle in transaction' ? 'warn' : 'muted') }, a.state || '—'),
              a.wait ? h('div', { class: 'faint', style: { fontSize: '11px' } }, `espera: ${a.wait}`) : null),
            h('td', { class: 'num nowrap ' + (durCls(a.secs) ? 'c-' + durCls(a.secs) : '') }, fmtSecs(a.secs)),
            h('td', { class: 'mono pg-q', title: a.query }, a.query),
            h('td', { class: 'actions' },
              h('button', { class: 'btn small', title: _t('Detener la consulta (pg_cancel_backend)'), onclick: () => this.kill(id, tab, a, false) }, _t('Cancelar')),
              h('button', { class: 'btn small danger', title: _t('Cerrar la conexión (pg_terminate_backend)'), onclick: () => this.kill(id, tab, a, true) }, _t('Terminar')))))))
          : h('div', { class: 'faint' }, _t('No hay consultas en curso ahora mismo 👍'))));
    tab.el.firstChild.scrollTop = scroll;
  },

  // ---------- Conexiones ----------

  openConnections(id) {
    const c = this.ctx(id);
    const existing = c.tabs.find((t) => t.type === 'conns');
    if (existing) return this.showTab(id, existing.key);
    const tab = { key: 'conns', type: 'conns', title: _t('Conexiones'), icon: 'plug', filter: '', state: 'all', group: lsGet('pg.connGroup', 'app') };
    tab.search = h('input', { type: 'text', class: 'side-search-in', placeholder: _t('Filtrar por usuario, app, IP, base o consulta…'), oninput: () => { tab.filter = tab.search.value; this.renderConnections(id, tab); } });
    tab.content = h('div', { class: 'pg-doc' }, h('div', { class: 'empty' }, _t('Cargando…')));
    tab.el = h('div', { class: 'pg-tab' }, h('div', { class: 'pg-scroll' }, tab.content));
    tab.onShow = () => this.refreshConnections(id, tab);
    tab.timer = setInterval(() => {
      if (c.root.isConnected && c.active === tab.key && !document.hidden) this.refreshConnections(id, tab, true);
    }, 5000);
    tab.onClose = () => clearInterval(tab.timer);
    this.addTab(id, tab);
  },

  async refreshConnections(id, tab, quiet = false) {
    const c = this.ctx(id);
    if (tab.busy) return;
    tab.busy = true;
    try {
      tab.data = await api.pg.connections(id, c.db);
      this.renderConnections(id, tab);
    } catch (err) {
      if (!quiet) tab.content.replaceChildren(h('pre', { class: 'pg-error' }, err.message));
    } finally {
      tab.busy = false;
    }
  },

  renderConnections(id, tab) {
    const d = tab.data;
    if (!d) return;
    const all = d.list;
    const stateOf = (x) => x.state || 'desconocido';
    const counts = {};
    for (const x of all) counts[stateOf(x)] = (counts[stateOf(x)] || 0) + 1;
    const f = tab.filter.trim().toLowerCase();
    const list = all.filter((x) => (tab.state === 'all' || stateOf(x) === tab.state) &&
      (!f || [x.user, x.app, x.addr, x.host, x.db, x.query, String(x.pid)].some((v) => v && String(v).toLowerCase().includes(f))));
    const usable = d.max - d.reserved;
    const pct = (all.length / usable) * 100;
    const stuck = all.filter((x) => x.state === 'idle in transaction' && x.since > 60);
    const label = { active: _t('Ejecutando'), idle: _t('Inactiva'), 'idle in transaction': _t('En transacción (inactiva)'), 'idle in transaction (aborted)': _t('Transacción abortada'), 'fastpath function call': _t('Función'), disabled: _t('Desactivada'), desconocido: _t('Sin permiso para ver') };
    const chipCls = (s) => (s === 'active' ? 'ok' : s.startsWith('idle in transaction') ? 'warn' : 'muted');

    // Agrupar por aplicación, usuario, cliente o base
    const keyOf = { app: (x) => x.app || _t('(sin nombre)'), user: (x) => x.user || '—', addr: (x) => x.addr || 'socket local', db: (x) => x.db || '—' }[tab.group];
    const groups = new Map();
    for (const x of all) groups.set(keyOf(x), (groups.get(keyOf(x)) || 0) + 1);
    const gsorted = [...groups].sort((a, b) => b[1] - a[1]);
    const gmax = Math.max(1, ...groups.values());

    const segBtn = (k, text, n) => h('button', { class: 'seg-btn' + (tab.state === k ? ' on' : ''), onclick: () => { tab.state = k; this.renderConnections(id, tab); } }, text, n !== undefined ? h('span', { class: 'count' }, n) : null);
    const hadFocus = document.activeElement === tab.search;
    const scroll = tab.el.firstChild.scrollTop;
    tab.content.replaceChildren(
      h('div', { class: 'pg-ovhead' }, h('h2', {}, _t('Conexiones')), h('span', { class: 'faint' }, _t('todas las bases del servidor')), h('span', { class: 'spacer' }),
        h('span', { class: 'faint pg-live' }, h('span', { class: 'dot online' }), _t('Se actualiza cada 5 s'))),
      h('div', { class: 'pg-conn-top' },
        h('div', { class: 'pg-card pg-conn-usage' + (pct > 80 ? ' warn' : '') },
          h('div', { class: 'k' }, _t('En uso')),
          h('div', { class: 'v' }, `${all.length}`, h('small', { class: 'faint' }, ` / ${usable}`)),
          h('div', { class: 'bar' + (pct > 90 ? ' bad' : pct > 75 ? ' warn' : '') }, h('i', { style: { width: `${Math.min(100, pct)}%` } })),
          h('div', { class: 'sub faint' }, _t('máx. {0}, {1} reservadas para superusuario', d.max, d.reserved))),
        h('div', { class: 'pg-card' }, h('div', { class: 'k' }, _t('Ejecutando')), h('div', { class: 'v' }, counts.active || 0), h('div', { class: 'sub faint' }, _t('consultas en curso'))),
        h('div', { class: 'pg-card' }, h('div', { class: 'k' }, _t('Inactivas')), h('div', { class: 'v' }, counts.idle || 0), h('div', { class: 'sub faint' }, _t('abiertas sin hacer nada'))),
        h('div', { class: 'pg-card' + (stuck.length ? ' warn' : '') }, h('div', { class: 'k' }, _t('Transacciones abiertas')), h('div', { class: 'v' }, (counts['idle in transaction'] || 0) + (counts['idle in transaction (aborted)'] || 0)),
          h('div', { class: 'sub faint' }, stuck.length ? _t('{0} llevan más de 1 min: pueden bloquear tablas', stuck.length) : _t('esperando un COMMIT')))),
      h('div', { class: 'pg-section' },
        h('div', { class: 'pg-sec-head' }, h('h3', {}, _t('Agrupadas por')),
          h('div', { class: 'seg' }, ...[['app', _t('Aplicación')], ['user', _t('Usuario')], ['addr', _t('Cliente (IP)')], ['db', _t('Base')]].map(([k, t]) =>
            h('button', { class: 'seg-btn' + (tab.group === k ? ' on' : ''), onclick: () => { tab.group = k; lsSet('pg.connGroup', k); this.renderConnections(id, tab); } }, t)))),
        h('div', { class: 'pg-bars' }, gsorted.slice(0, 12).map(([k, n]) => h('button', {
          class: 'pg-barrow', title: _t('Filtrar por este valor'),
          onclick: () => { tab.search.value = k; tab.filter = k; this.renderConnections(id, tab); },
        }, h('span', { class: 'n ellipsis' }, k), h('span', { class: 'b' }, h('i', { style: { width: `${(n / gmax) * 100}%`, background: 'var(--accent)' } })), h('span', { class: 'v' }, n), h('span'))))),
      h('div', { class: 'pg-section' },
        h('div', { class: 'pg-sec-head' },
          h('div', { class: 'seg' }, segBtn('all', _t('Todas'), all.length), segBtn('active', _t('Ejecutando'), counts.active || 0), segBtn('idle', _t('Inactivas'), counts.idle || 0),
            segBtn('idle in transaction', _t('En transacción'), counts['idle in transaction'] || 0)),
          h('div', { class: 'fside-search pg-conn-search' }, icon('search'), tab.search)),
        list.length ? h('table', { class: 'data pg-act pg-conns' },
          h('thead', {}, h('tr', {}, h('th', {}, 'PID'), h('th', {}, _t('Usuario / base')), h('th', {}, _t('Aplicación')), h('th', {}, _t('Cliente')), h('th', {}, _t('Estado')), h('th', { class: 'num' }, _t('Conectada')), h('th', {}, _t('Última consulta')), h('th', {}))),
          h('tbody', {}, list.map((x) => {
            const s = stateOf(x);
            const mine = x.app === 'RaxoShell';
            return h('tr', { class: mine ? 'mine' : '' },
              h('td', { class: 'mono faint' }, x.pid),
              h('td', {}, x.user || '—', h('div', { class: 'faint', style: { fontSize: '11px' } }, x.db || '')),
              h('td', {}, x.app || h('span', { class: 'faint' }, '—'), mine ? h('span', { class: 'chip info', style: { marginLeft: '6px' } }, _t('esta app')) : null),
              h('td', { class: 'mono', style: { fontSize: '11.5px' } }, x.addr ? `${x.addr}${x.port > 0 ? ':' + x.port : ''}` : h('span', { class: 'faint' }, 'socket local'),
                x.ssl ? h('span', { class: 'k', title: _t('Conexión cifrada (SSL)'), style: { marginLeft: '6px', color: 'var(--ok)' } }, icon('lock')) : null,
                x.host ? h('div', { class: 'faint' }, x.host) : null),
              h('td', {}, h('span', { class: 'chip ' + chipCls(s) }, label[s] || s),
                h('div', { class: 'faint ' + (s.startsWith('idle in transaction') && x.since > 60 ? 'c-warn' : ''), style: { fontSize: '11px', marginTop: '3px' } },
                  x.since !== null ? _t('hace {0}', fmtSecs(x.since)) : '', x.wait ? _t(' · espera {0}', x.wait) : '')),
              h('td', { class: 'num nowrap faint' }, fmtSecs(x.age)),
              h('td', { class: 'mono pg-q', title: x.query || '' }, x.query || h('span', { class: 'faint' }, '—')),
              h('td', { class: 'actions' },
                s === 'active' ? h('button', { class: 'btn small', title: _t('Detener la consulta en curso'), onclick: () => this.kill(id, tab, x, false) }, _t('Cancelar')) : null,
                h('button', { class: 'btn small danger', title: _t('Cerrar esta conexión (pg_terminate_backend)'), onclick: () => this.kill(id, tab, x, true) }, _t('Cerrar'))));
          })))
          : h('div', { class: 'faint', style: { padding: '12px 4px' } }, all.length ? _t('Ninguna conexión coincide con el filtro') : _t('No hay conexiones de clientes'))));
    tab.el.firstChild.scrollTop = scroll;
    if (hadFocus) tab.search.focus();
  },

  async kill(id, tab, a, terminate) {
    const c = this.ctx(id);
    const what = terminate ? _t('cerrar la conexión') : _t('cancelar la consulta');
    if (!confirm(`¿${what[0].toUpperCase() + what.slice(1)} ${a.pid} (${a.user || '?'}${a.app ? ' · ' + a.app : ''})?\n\n${(a.query || '').slice(0, 300)}`)) return;
    try {
      await api.pg.kill(id, c.db, a.pid, terminate);
      toast(terminate ? _t('Conexión cerrada') : _t('Consulta cancelada'));
      setTimeout(() => (tab.type === 'conns' ? this.refreshConnections(id, tab, true) : this.refreshOverview(id, tab, true)), 400);
    } catch (err) { toast(err.message, true); }
  },

  destroy(id) {
    const c = this.ctxs[id];
    if (c) for (const t of c.tabs) t.onClose && t.onClose();
    delete this.ctxs[id];
  },
};

function notConfigured(what, id) {
  return h('div', { class: 'empty' },
    h('h2', {}, _t('{0} no está configurado', what)),
    h('p', {}, _t('Activa {0} en la configuración del servidor. La conexión va por túnel SSH, así que no necesitas abrir puertos.', what)),
    h('button', { class: 'btn primary', onclick: () => ServerForm.open(server(id)) }, _t('Configurar')));
}
