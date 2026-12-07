/* Pestaña Redis: buscador de claves, visor/editor de valores y consola. */
const RedisView = {
  ctxs: {},

  mount(root, id) {
    const s = server(id);
    if (!s.redis || !s.redis.enabled) {
      root.append(notConfigured('Redis', id));
      return;
    }
    const c = this.ctx(id);
    root.append(c.root);
    if (!c.loaded) this.load(id);
  },

  unmount() {},

  ctx(id) {
    if (this.ctxs[id]) return this.ctxs[id];
    const c = { loaded: false, db: 0, cursor: '0', items: [], active: null, history: [], hIdx: -1 };
    c.dbSel = h('select', { onchange: () => { c.db = Number(c.dbSel.value); c.active = null; this.search(id); this.renderValue(id, null); } });
    c.pattern = h('input', { type: 'text', placeholder: _t('Patrón, ej. user:*'), value: '*', onkeydown: (e) => e.key === 'Enter' && this.search(id) });
    c.info = h('div', { class: 'faint', style: { fontSize: '11.5px' } });
    c.list = h('div', { class: 'list' });
    c.value = h('div', { class: 'value-pane' }, h('div', { class: 'faint' }, _t('Selecciona una clave.')));
    c.out = h('pre', { class: 'selectable' }, h('span', { class: 'faint' }, _t('Consola Redis. Escribe un comando (por ejemplo: INFO memory, KEYS *, TTL clave).\n')));
    c.input = h('input', { type: 'text', spellcheck: false, placeholder: _t('comando…'), onkeydown: (e) => this.consoleKey(id, e) });
    c.root = h('div', { class: 'split' },
      h('div', { class: 'side' },
        h('div', { class: 'tools' },
          c.dbSel,
          h('div', { style: { display: 'flex', gap: '6px' } }, c.pattern, h('button', { class: 'btn', onclick: () => this.search(id) }, _t('Buscar'))),
          c.info),
        c.list),
      h('div', { class: 'content' },
        c.value,
        h('div', { class: 'console' }, c.out, h('div', { class: 'in' }, h('span', {}, '›'), c.input))));
    this.ctxs[id] = c;
    return c;
  },

  async load(id) {
    const c = this.ctx(id);
    c.list.replaceChildren(h('div', { class: 'faint', style: { padding: '10px' } }, _t('Conectando…')));
    try {
      const info = await api.redis.info(id);
      const counts = Object.fromEntries(info.dbs.map((d) => [d.db, d.keys]));
      const opts = [];
      for (let i = 0; i < info.totalDbs; i++) {
        if (i === 0 || counts[i] !== undefined || i === c.db) {
          opts.push(h('option', { value: i, selected: i === c.db }, _t('db{0} · {1} claves', i, (counts[i] || 0).toLocaleString(locale()))));
        }
      }
      // DBs vacías al final, por si quieres escribir en ellas
      for (let i = 0; i < info.totalDbs; i++) {
        if (!(i === 0 || counts[i] !== undefined || i === c.db)) opts.push(h('option', { value: i }, _t('db{0} · vacía', i)));
      }
      c.dbSel.replaceChildren(...opts);
      c.info.textContent = _t('Redis {0} · {1} · {2} clientes', info.version, info.memory, info.clients);
      c.loaded = true;
      await this.search(id);
    } catch (err) {
      c.list.replaceChildren(
        h('div', { style: { padding: '10px' } },
          h('div', { class: 'err' }, err.message),
          h('button', { class: 'btn small', style: { marginTop: '8px' }, onclick: () => this.load(id) }, _t('Reintentar'))));
    }
  },

  async search(id, more = false) {
    const c = this.ctx(id);
    if (!more) { c.items = []; c.cursor = '0'; }
    try {
      // SCAN puede devolver pocas claves por llamada: seguimos hasta tener ~200 o terminar.
      let cursor = c.cursor;
      let got = 0;
      do {
        const r = await api.redis.scan(id, c.db, c.pattern.value.trim() || '*', cursor);
        c.items.push(...r.items);
        got += r.items.length;
        cursor = r.cursor;
      } while (cursor !== '0' && got < 200);
      c.cursor = cursor;
      this.renderList(id);
    } catch (err) {
      c.list.replaceChildren(h('div', { class: 'err', style: { padding: '10px' } }, err.message));
    }
  },

  renderList(id) {
    const c = this.ctx(id);
    const rows = c.items.map((it) =>
      h('div', { class: 'list-item' + (c.active === it.key ? ' active' : ''), title: it.key, onclick: () => this.open(id, it.key) },
        h('span', { class: 'badge t-' + it.type }, it.type),
        h('span', { class: 'name mono' }, it.key),
        it.ttl >= 0 ? h('span', { class: 'meta' }, fmtTtl(it.ttl)) : null));
    if (!rows.length) rows.push(h('div', { class: 'faint', style: { padding: '10px' } }, _t('Sin claves')));
    if (c.cursor !== '0') rows.push(h('button', { class: 'btn ghost full small', style: { marginTop: '6px' }, onclick: () => this.search(id, true) }, _t('Cargar más…')));
    c.list.replaceChildren(...rows);
  },

  async open(id, key) {
    const c = this.ctx(id);
    c.active = key;
    this.renderList(id);
    try {
      this.renderValue(id, await api.redis.get(id, c.db, key));
    } catch (err) {
      c.value.replaceChildren(h('div', { class: 'err' }, err.message));
    }
  },

  renderValue(id, v) {
    const c = this.ctx(id);
    if (!v) {
      c.value.replaceChildren(h('div', { class: 'faint' }, _t('Selecciona una clave.')));
      return;
    }
    const head = h('div', { class: 'kv-head' },
      h('span', { class: 'badge t-' + v.type }, v.type),
      h('span', { class: 'key selectable' }, v.key),
      h('span', { class: 'faint' }, `TTL: ${fmtTtl(v.ttl)}`),
      v.length !== null ? h('span', { class: 'faint' }, v.type === 'string' ? fmtBytes(v.length) : `${v.length.toLocaleString(locale())} elementos`) : null,
      h('span', { style: { flex: 1 } }),
      h('button', { class: 'btn small icon', title: _t('Recargar'), onclick: () => this.open(id, v.key) }, icon('refresh')),
      h('button', { class: 'btn small danger', onclick: () => this.remove(id, v.key) }, icon('trash'), _t('Eliminar')));

    let body;
    if (v.type === 'string') {
      let text = v.value;
      let pretty = false;
      try {
        const parsed = JSON.parse(text);
        if (parsed && typeof parsed === 'object') { text = JSON.stringify(parsed, null, 2); pretty = true; }
      } catch { /* no es JSON */ }
      const ta = h('textarea', { spellcheck: false, value: text });
      const truncated = v.length > 1024 * 1024;
      body = h('div', {},
        ta,
        h('div', { style: { display: 'flex', gap: '8px', marginTop: '8px', alignItems: 'center' } },
          h('button', { class: 'btn primary', disabled: truncated, onclick: () => this.saveString(id, v.key, ta.value) }, _t('Guardar')),
          pretty ? h('span', { class: 'faint' }, _t('JSON formateado; se guarda tal como lo ves.')) : null,
          truncated ? h('span', { class: 'faint' }, _t('Valor mayor de 1 MB: se muestra solo el principio y no se puede editar aquí.')) : null));
    } else if (Array.isArray(v.value)) {
      const cols = { hash: [_t('Campo'), _t('Valor')], zset: [_t('Miembro'), _t('Puntuación')], stream: ['ID', _t('Campos')], list: ['#', _t('Valor')], set: [_t('Miembro')] }[v.type];
      const rows = v.value.map((item, i) => {
        const cells = v.type === 'list' ? [i, item] : Array.isArray(item) ? item : [item];
        return h('tr', {}, ...cells.map((x) => h('td', { class: 'mono selectable' }, String(x))));
      });
      body = h('div', {},
        h('table', { class: 'data' }, h('thead', {}, h('tr', {}, ...cols.map((x) => h('th', {}, x)))), h('tbody', {}, rows)),
        v.length > v.value.length ? h('p', { class: 'faint' }, _t('Mostrando {0} de {1}. Usa la consola para ver más.', v.value.length, v.length.toLocaleString(locale()))) : null);
    } else {
      body = h('div', { class: 'faint' }, String(v.value));
    }
    c.value.replaceChildren(head, body);
  },

  async saveString(id, key, value) {
    const c = this.ctx(id);
    try {
      await api.redis.setString(id, c.db, key, value);
      toast(_t('Guardado'));
    } catch (err) {
      toast(err.message, true);
    }
  },

  async remove(id, key) {
    if (!confirm(_t('¿Eliminar la clave "{0}"? Esto no se puede deshacer.', key))) return;
    const c = this.ctx(id);
    try {
      await api.redis.remove(id, c.db, key);
      c.items = c.items.filter((x) => x.key !== key);
      c.active = null;
      this.renderList(id);
      this.renderValue(id, null);
      toast(_t('Clave eliminada'));
    } catch (err) {
      toast(err.message, true);
    }
  },

  async consoleKey(id, e) {
    const c = this.ctx(id);
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      if (!c.history.length) return;
      c.hIdx = Math.max(0, Math.min(c.history.length, c.hIdx + (e.key === 'ArrowUp' ? -1 : 1)));
      c.input.value = c.history[c.hIdx] || '';
      return;
    }
    if (e.key !== 'Enter') return;
    const line = c.input.value.trim();
    if (!line) return;
    if (/^clear$/i.test(line)) { c.out.replaceChildren(); c.input.value = ''; return; }
    c.history.push(line);
    c.hIdx = c.history.length;
    c.input.value = '';
    c.out.append(h('span', { class: 'cmd' }, `db${c.db}› ${line}\n`));
    try {
      const r = await api.redis.command(id, c.db, line);
      c.out.append(r + '\n');
    } catch (err) {
      c.out.append(h('span', { class: 'e' }, `(error) ${err.message}\n`));
    }
    c.out.scrollTop = c.out.scrollHeight;
  },

  destroy(id) {
    delete this.ctxs[id];
  },
};
