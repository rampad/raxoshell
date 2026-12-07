/* Comandos: fragmentos guardados que se ejecutan en uno o varios servidores a la vez,
   con la salida de cada servidor en vivo y lado a lado. */
const DANGER_RE = /\b(rm\s+-[a-z]*[rf]|reboot|shutdown|poweroff|halt|mkfs|dd\s+if=|wipefs|userdel|deluser|apt(-get)?\s+(remove|purge|autoremove)|systemctl\s+(stop|disable|mask|restart)|docker\s+(rm|rmi|system\s+prune|volume\s+rm)|drop\s+(table|database)|truncate\s)/i;
const stripAnsi = (t) => t.replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]|\x1b\][^\x07]*\x07|\r(?!\n)/g, '');

const SnippetsView = {
  list: [],
  cur: { id: null, name: '', command: '', sudo: false },
  run: null, // { runId, command, servers: [ids], res: { id: { out, state, code, ms, error } } }
  inited: false,

  init() {
    if (this.inited) return;
    this.inited = true;
    api.snippets.onData((runId, id, chunk) => {
      const r = this.run;
      if (!r || r.runId !== runId || !r.res[id]) return;
      r.res[id].out += stripAnsi(chunk);
      if (r.res[id].out.length > 400000) r.res[id].out = r.res[id].out.slice(-300000);
      this.paintOut(id);
    });
    api.snippets.onEnd((runId, id, info) => {
      const r = this.run;
      if (!r || r.runId !== runId || !r.res[id]) return;
      Object.assign(r.res[id], info, { state: info.error ? (info.needSudo ? 'sudo' : 'error') : info.code === 0 ? 'ok' : 'fail' });
      this.paintCard(id);
      this.paintRunBar();
    });
  },

  selected() {
    const saved = lsGet('snip.servers', null);
    const ids = State.servers.map((s) => s.id);
    return new Set(saved ? saved.filter((x) => ids.includes(x)) : ids);
  },

  async mount(view) {
    this.init();
    const route = State.route;
    this.list = await api.snippets.list().catch(() => []);
    if (State.route !== route) return;
    if (route.snippet) {
      const sn = this.list.find((x) => x.id === route.snippet);
      if (sn) this.cur = { ...sn };
    }
    this.side = h('div', { class: 'sn-side' });
    this.main = h('div', { class: 'sn-main' });
    view.append(
      h('div', { class: 'header' },
        h('div', {}, h('h1', {}, _t('Comandos')), h('div', { class: 'sub' }, _t('Guarda comandos y ejecútalos en uno o varios servidores a la vez'))),
        h('span', { class: 'spacer' }),
        h('button', { class: 'btn', onclick: () => this.edit({ id: null, name: '', command: '', sudo: false }) }, icon('plus'), _t('Nuevo comando'))),
      h('div', { class: 'tab-body sn-wrap' }, this.side, this.main));
    this.renderSide();
    this.renderMain();
    if (route.run) requestAnimationFrame(() => this.execute());
  },
  unmount() {},
  update(id) {
    // estado de conexión en los botones de servidores
    this.chips?.querySelectorAll(`[data-id="${id}"] .dot`).forEach((d) => { d.className = 'dot ' + (State.status[id]?.state || 'connecting'); });
  },

  edit(sn) {
    this.cur = { ...sn };
    this.renderSide();
    this.renderMain();
    this.cmdIn?.focus();
  },

  renderSide() {
    if (!this.side) return;
    this.side.replaceChildren(
      h('div', { class: 'sn-side-title' }, _t('Guardados')),
      ...(this.list.length ? this.list.map((sn) => h('button', { class: 'sn-item' + (sn.id === this.cur.id ? ' on' : ''), onclick: () => this.edit(sn) },
        h('div', { class: 'sn-name' }, sn.name, sn.sudo ? h('span', { class: 'chip muted' }, 'sudo') : null),
        h('div', { class: 'sn-cmd mono' }, sn.command.split('\n')[0])))
        : [h('p', { class: 'faint sn-empty' }, _t('Aún no hay comandos guardados. Escribe uno y pulsa «Guardar».'))]));
  },

  renderMain() {
    if (!this.main) return;
    const c = this.cur;
    const name = h('input', { type: 'text', value: c.name, placeholder: _t('Nombre (por ejemplo «Reiniciar app» o «Espacio en disco»)'), oninput: () => { c.name = name.value; } });
    this.cmdIn = h('textarea', { class: 'mono sn-cmdin', rows: 4, spellcheck: false, placeholder: 'df -h /\nsystemctl status nginx --no-pager', oninput: () => { c.command = this.cmdIn.value; } });
    this.cmdIn.value = c.command;
    this.cmdIn.addEventListener('keydown', (e) => { if (Keys.is(e, 'runSql')) { e.preventDefault(); this.execute(); } });
    const sudo = h('input', { type: 'checkbox', checked: !!c.sudo, onchange: () => { c.sudo = sudo.checked; } });
    const sel = this.selected();
    const saveSel = () => lsSet('snip.servers', [...sel]);
    this.chips = h('div', { class: 'sn-chips' }, ...State.servers.map((s) => {
      const b = h('button', { class: 'sn-chip' + (sel.has(s.id) ? ' on' : ''), 'data-id': s.id, onclick: () => {
        if (sel.has(s.id)) sel.delete(s.id); else sel.add(s.id);
        b.classList.toggle('on', sel.has(s.id));
        saveSel();
      } }, h('span', { class: 'dot ' + (State.status[s.id]?.state || 'connecting') }), s.name);
      return b;
    }));
    const all = (on) => { for (const s of State.servers) on ? sel.add(s.id) : sel.delete(s.id); saveSel(); this.renderMain(); };
    this.runBar = h('div', { class: 'sn-runbar' });
    this.results = h('div', { class: 'sn-results' });
    this.main.replaceChildren(
      h('div', { class: 'sn-editor' },
        h('div', { class: 'sn-row' }, name,
          h('label', { class: 'sn-sudo', title: _t('Ejecutar como administrador (root)') }, sudo, 'sudo'),
          h('button', { class: 'btn', onclick: () => this.save() }, icon('star'), c.id ? _t('Guardar') : _t('Guardar como nuevo')),
          c.id ? h('button', { class: 'btn icon danger', title: _t('Borrar'), onclick: () => this.remove() }, icon('trash')) : null),
        this.cmdIn,
        h('div', { class: 'sn-row' },
          h('span', { class: 'faint' }, _t('En')), this.chips,
          h('span', { class: 'spacer' }),
          h('button', { class: 'btn small ghost', onclick: () => all(true) }, _t('Todos')),
          h('button', { class: 'btn small ghost', onclick: () => all(false) }, _t('Ninguno')),
          h('button', { class: 'btn primary', title: Keys.label('runSql'), onclick: () => this.execute() }, icon('play'), _t('Ejecutar')))),
      this.runBar, this.results);
    this.paintRun();
  },

  async save() {
    try {
      const id = await api.snippets.save({ ...this.cur, command: this.cmdIn.value });
      this.cur.id = id;
      this.list = await api.snippets.list();
      this.renderSide();
      this.renderMain();
      toast(_t('Comando guardado'));
    } catch (e) { toast(e.message, true); }
  },

  async remove() {
    if (!confirm(_t('¿Borrar el comando «{0}»?', this.cur.name))) return;
    await api.snippets.remove(this.cur.id).catch((e) => toast(e.message, true));
    this.list = await api.snippets.list();
    this.edit({ id: null, name: '', command: '', sudo: false });
  },

  async execute(onlyIds = null) {
    const command = this.cmdIn?.value ?? this.cur.command;
    const ids = onlyIds || [...this.selected()].filter((id) => server(id));
    if (!command.trim()) return toast(_t('Escribe el comando'), true);
    if (!ids.length) return toast(_t('Elige al menos un servidor'), true);
    if (this.run && this.isRunning() && !onlyIds) return toast(_t('Espera a que termine o cancélalo'), true);
    if (!onlyIds && DANGER_RE.test(command)) {
      const names = ids.map((id) => server(id).name).join(', ');
      if (!confirm(_t('Este comando puede borrar datos o cortar el servicio:\n\n{0}\n\nSe ejecutará en: {1}\n\n¿Continuar?', command.trim().slice(0, 300), names))) return;
    }
    try {
      const runId = await api.snippets.run(command, ids, { sudo: !!this.cur.sudo });
      if (onlyIds && this.run) {
        this.run.runId = runId; // reintento de un servidor: el resto ya terminó
        for (const id of ids) this.run.res[id] = { out: '', state: 'running' };
      } else {
        this.run = { runId, command, servers: ids, t: Date.now(), res: Object.fromEntries(ids.map((id) => [id, { out: '', state: 'running' }])) };
      }
      this.paintRun();
    } catch (e) { toast(e.message, true); }
  },

  isRunning() { return Object.values(this.run?.res || {}).some((r) => r.state === 'running'); },

  paintRun() {
    if (!this.results) return;
    const r = this.run;
    if (!r) {
      this.runBar.replaceChildren();
      this.results.replaceChildren(h('div', { class: 'sn-hint faint' }, _t('La salida de cada servidor aparecerá aquí, lado a lado.')));
      return;
    }
    this.cards = {};
    this.results.replaceChildren(...r.servers.filter((id) => server(id)).map((id) => {
      const out = h('pre', { class: 'sn-out mono' });
      const head = h('div', { class: 'sn-chead' });
      const card = h('div', { class: 'sn-card' }, head, out);
      this.cards[id] = { card, head, out };
      this.paintCard(id);
      this.paintOut(id);
      return card;
    }));
    this.paintRunBar();
  },

  paintRunBar() {
    const r = this.run;
    if (!r || !this.runBar) return;
    const vals = Object.values(r.res);
    const n = (st) => vals.filter((x) => x.state === st).length;
    const running = n('running');
    fill(this.runBar,
      h('span', { class: 'mono sn-ran' }, '$ ' + r.command.split('\n')[0].slice(0, 120)),
      h('span', { class: 'spacer' }),
      running ? h('span', { class: 'faint' }, tn(running, '{0} ejecutándose…', '{0} ejecutándose…')) : null,
      n('ok') ? h('span', { class: 'chip ok' }, icon('check'), n('ok')) : null,
      n('fail') + n('error') + n('sudo') ? h('span', { class: 'chip bad' }, icon('x'), n('fail') + n('error') + n('sudo')) : null,
      running ? h('button', { class: 'btn small', onclick: () => api.snippets.cancel(r.runId) }, icon('stop'), _t('Cancelar')) : null,
      !running ? h('button', { class: 'btn small', onclick: () => this.execute() }, icon('refresh'), _t('Repetir')) : null);
  },

  paintCard(id) {
    const c = this.cards?.[id];
    const res = this.run?.res[id];
    if (!c || !res) return;
    const s = server(id);
    const secs = res.ms !== undefined ? (res.ms < 1000 ? `${res.ms} ms` : `${(res.ms / 1000).toFixed(1)} s`) : '';
    const badge = {
      running: h('span', { class: 'chip muted' }, h('span', { class: 'sn-spin' }), _t('Ejecutando')),
      ok: h('span', { class: 'chip ok' }, icon('check'), _t('OK') + (secs ? ' · ' + secs : '')),
      fail: h('span', { class: 'chip bad' }, res.signal ? _t('Detenido ({0})', res.signal) : _t('Código {0}', res.code), secs ? ' · ' + secs : ''),
      error: h('span', { class: 'chip bad', title: res.error }, icon('alert'), _t('Error')),
      sudo: h('span', { class: 'chip warn' }, icon('lock'), _t('Necesita sudo')),
    }[res.state];
    c.card.className = 'sn-card s-' + res.state;
    fill(c.head,
      h('span', { class: 'dot ' + (State.status[id]?.state || 'connecting') }), h('b', {}, s?.name || '?'), badge,
      h('span', { class: 'spacer' }),
      res.state === 'sudo' ? h('button', { class: 'btn small primary', onclick: async () => { if (await Sudo.ask(id)) this.execute([id]); } }, _t('Contraseña de sudo…')) : null,
      res.state === 'running' ? h('button', { class: 'btn icon small ghost', title: _t('Detener en este servidor'), onclick: () => api.snippets.cancel(this.run.runId, id) }, icon('stop')) : null,
      h('button', { class: 'btn icon small ghost', title: _t('Copiar salida'), onclick: () => { navigator.clipboard.writeText(res.out); toast(_t('Salida copiada')); } }, icon('copy')));
    if (res.state === 'error' || res.state === 'sudo') this.paintOut(id);
  },

  paintOut(id) {
    const c = this.cards?.[id];
    const res = this.run?.res[id];
    if (!c || !res) return;
    const stick = c.out.scrollTop + c.out.clientHeight >= c.out.scrollHeight - 8;
    c.out.textContent = res.out || (res.error ? res.error : res.state === 'running' ? '' : _t('(sin salida)'));
    c.out.classList.toggle('empty', !res.out);
    if (stick) c.out.scrollTop = c.out.scrollHeight;
  },
};
