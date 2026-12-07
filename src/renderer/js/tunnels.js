/* Túneles: abrir en este Mac un puerto de un servidor (un panel web, una API interna, una base de datos…),
   como `ssh -L`. Solo escuchan en 127.0.0.1. */
const TUNNEL_PRESETS = [
  [_t('Web'), 80], ['HTTPS', 443], ['Node / Grafana', 3000], ['MySQL', 3306], ['PostgreSQL', 5432], ['Redis', 6379],
  ['HTTP alt', 8080], ['Portainer', 9000], ['MongoDB', 27017], ['RabbitMQ', 15672],
];
const isWeb = (port) => [80, 443, 3000, 3001, 4000, 5000, 5173, 8000, 8080, 8081, 8443, 8888, 9000, 9090, 15672, 19999].includes(Number(port));

const TunnelsView = {
  list: [],
  inited: false,

  init() {
    if (this.inited) return;
    this.inited = true;
    api.tunnels.onChange((list) => {
      this.list = list;
      if (App.current === this) this.render();
      this.updateCount();
    });
  },

  updateCount() {
    const n = this.list.filter((t) => t.state === 'on').length;
    const el = document.getElementById('tunnels-count');
    if (el) el.textContent = n || '';
  },

  async mount(view) {
    this.init();
    const route = State.route;
    this.body = h('div', { class: 'tun-wrap' });
    view.append(
      h('div', { class: 'header' },
        h('div', {}, h('h1', {}, _t('Túneles')), h('div', { class: 'sub' }, _t('Abre en tu Mac un puerto de un servidor: un panel web, una API interna o una base de datos'))),
        h('span', { class: 'spacer' }),
        h('button', { class: 'btn primary', onclick: () => this.edit() }, icon('plus'), _t('Nuevo túnel'))),
      h('div', { class: 'tab-body' }, this.body));
    this.list = await api.tunnels.list().catch(() => []);
    if (State.route !== route) return;
    this.render();
    if (route.add) this.edit({ serverId: route.add });
  },
  unmount() {},
  update() { if (App.current === this) this.render(); },

  render() {
    if (!this.body) return;
    if (!this.list.length) {
      this.body.replaceChildren(h('div', { class: 'term-hub-empty' },
        h('div', { class: 'big' }, icon('link')),
        h('h3', {}, _t('Aún no hay túneles')),
        h('p', { class: 'muted' }, _t('Por ejemplo: el panel de administración que tu servidor solo escucha en 127.0.0.1:8080 lo abres en tu navegador como localhost:8080, sin abrir puertos en el firewall.')),
        h('button', { class: 'btn primary', onclick: () => this.edit() }, icon('plus'), _t('Nuevo túnel'))));
      return;
    }
    const groups = State.servers.map((s) => [s, this.list.filter((t) => t.serverId === s.id)]).filter(([, l]) => l.length);
    this.body.replaceChildren(...groups.map(([s, list]) => h('div', { class: 'tun-group' },
      h('div', { class: 'tun-gtitle' }, h('span', { class: 'dot ' + (State.status[s.id]?.state || 'connecting') }), s.name,
        h('button', { class: 'btn small ghost', onclick: () => this.edit({ serverId: s.id }) }, icon('plus'), _t('Añadir'))),
      ...list.map((t) => this.row(t, s)))));
  },

  row(t, s) {
    const on = t.state === 'on';
    const sw = h('input', { type: 'checkbox', class: 'switch', checked: on || t.state === 'starting', onchange: async () => {
      try {
        if (sw.checked) await api.tunnels.start(t.id);
        else await api.tunnels.stop(t.id);
      } catch (e) { toast(e.message, true); sw.checked = false; }
    } });
    const local = `localhost:${t.localPort}`;
    return h('div', { class: 'tun-row' + (on ? ' on' : '') + (t.state === 'error' ? ' err' : '') },
      sw,
      h('div', { class: 'tun-main' },
        h('div', { class: 'tun-name' }, t.name || `${t.remoteHost}:${t.remotePort}`, t.autoStart ? h('span', { class: 'chip muted', title: _t('Se enciende solo al conectar con el servidor') }, _t('automático')) : null),
        h('div', { class: 'tun-path mono' },
          h('span', { class: on ? 'tun-local' : '' }, local), h('span', { class: 'faint' }, ' → '),
          h('span', {}, `${s.name}`), h('span', { class: 'faint' }, ` → ${t.remoteHost}:${t.remotePort}`)),
        t.error ? h('div', { class: 'tun-err' }, icon('alert'), t.error) : on ? h('div', { class: 'faint tun-stats' },
          tn(t.conns, '{0} conexión abierta', '{0} conexiones abiertas'), t.bytes ? ` · ${fmtBytes(t.bytes)}` : '') : null),
      h('div', { class: 'tun-acts' },
        on && isWeb(t.remotePort) ? h('button', { class: 'btn small', title: _t('Abrir en el navegador'), onclick: () => window.open(`${t.remotePort === 443 || t.remotePort === 8443 ? 'https' : 'http'}://localhost:${t.localPort}`) }, icon('link'), _t('Abrir')) : null,
        h('button', { class: 'btn icon small ghost', title: _t('Copiar dirección'), onclick: () => { navigator.clipboard.writeText(local); toast(_t('Copiado: {0}', local)); } }, icon('copy')),
        h('button', { class: 'btn icon small ghost', title: _t('Editar'), onclick: () => this.edit(t) }, icon('edit')),
        h('button', { class: 'btn icon small ghost danger', title: _t('Borrar'), onclick: async () => {
          if (!confirm(_t('¿Borrar el túnel «{0}»?', t.name || local))) return;
          await api.tunnels.remove(t.id).catch((e) => toast(e.message, true));
        } }, icon('trash'))));
  },

  // Crear o editar
  edit(t = {}) {
    const isNew = !t.id;
    const dlg = h('dialog', { class: 'small-dialog tun-dialog' });
    const srv = h('select', { onchange: () => loadPorts() }, ...State.servers.map((s) => h('option', { value: s.id, selected: s.id === (t.serverId || State.route.id || State.servers[0]?.id) }, s.name)));
    const name = h('input', { type: 'text', value: t.name || '', placeholder: _t('Panel de administración, API…') });
    const rhost = h('input', { type: 'text', value: t.remoteHost || '127.0.0.1', spellcheck: false });
    const rport = h('input', { type: 'number', min: 1, max: 65535, value: t.remotePort || '', oninput: () => { if (!lportTouched) suggestLocal(rport.value); } });
    const lport = h('input', { type: 'number', min: 1024, max: 65535, value: t.localPort || '', oninput: () => { lportTouched = true; } });
    let lportTouched = !isNew;
    const auto = h('input', { type: 'checkbox', checked: !!t.autoStart });
    const startNow = h('input', { type: 'checkbox', checked: isNew });
    const err = h('span', { class: 'err' });
    const used = new Set(this.list.filter((x) => x.id !== t.id).map((x) => x.localPort));
    // puerto local: el mismo si se puede (≥1024 y libre en este Mac); si no, 10000 + puerto o el siguiente libre
    const suggest = (p) => {
      p = Number(p);
      if (!p) return '';
      let n = p >= 1024 ? p : 10000 + p;
      while (used.has(n) && n < 65535) n++;
      return n;
    };
    let seq = 0;
    const suggestLocal = async (p) => {
      const first = suggest(p);
      lport.value = first;
      if (!first) return;
      const mine = ++seq;
      const free = await api.tunnels.freePort(first, t.id).catch(() => first);
      if (mine === seq && !lportTouched && free) lport.value = free;
    };
    const pick = (port, label) => {
      rport.value = port;
      if (!name.value) name.value = label;
      if (!lportTouched) suggestLocal(port);
    };
    const presets = h('div', { class: 'tun-presets' }, ...TUNNEL_PRESETS.map(([label, port]) => h('button', { type: 'button', class: 'chip clickable', onclick: () => pick(port, label) }, `${label} ${port}`)));
    const ports = h('div', { class: 'tun-presets' });
    const loadPorts = async () => {
      ports.replaceChildren(h('span', { class: 'faint' }, _t('Buscando puertos abiertos en el servidor…')));
      try {
        const seen = new Set();
        const list = (await api.tunnels.remotePorts(srv.value)).filter((p) => {
          const k = `${p.process}:${p.port}`;
          if (p.proto !== 'tcp' || p.port === 22 || seen.has(k)) return false;
          seen.add(k);
          return true;
        });
        ports.replaceChildren(...(list.length ? list.map((p) => h('button', { type: 'button', class: 'chip clickable' + (p.loopback ? ' info' : ''),
          title: p.loopback ? _t('Solo accesible desde el propio servidor: ideal para un túnel') : _t('Escucha en {0}', p.addr),
          onclick: () => { pick(p.port, p.process || ''); if (p.loopback && !/^0\.0\.0\.0|::$/.test(p.addr)) rhost.value = p.addr === '::1' ? '::1' : p.addr; } },
          `${p.process || '?'} ${p.port}`)) : [h('span', { class: 'faint' }, _t('No se encontraron puertos TCP en escucha'))]));
      } catch (e) { ports.replaceChildren(h('span', { class: 'faint' }, e.message)); }
    };
    const close = () => { dlg.close(); dlg.remove(); };
    const lbl = (text, el, cls = '') => h('label', { class: 'kd-row ' + cls }, h('span', {}, text), el);
    dlg.append(h('form', { onsubmit: async (e) => {
      e.preventDefault();
      try {
        const id = await api.tunnels.save({ id: t.id, serverId: srv.value, name: name.value, remoteHost: rhost.value, remotePort: Number(rport.value), localPort: Number(lport.value || suggest(rport.value)), autoStart: auto.checked });
        lportTouched = true;
        close();
        if (startNow.checked) await api.tunnels.start(id).catch((e2) => toast(e2.message, true));
        toast(isNew ? _t('Túnel creado') : _t('Túnel guardado'));
      } catch (e2) { err.textContent = e2.message; }
    } },
      h('div', { class: 'm-head' }, isNew ? _t('Nuevo túnel') : _t('Editar túnel')),
      h('div', { class: 'm-body' },
        h('div', { class: 'tun-grid' },
          lbl(_t('Servidor'), srv), lbl(_t('Nombre'), name),
          lbl(_t('Destino (visto desde el servidor)'), h('div', { class: 'inline' }, rhost, h('span', { class: 'faint' }, ':'), rport), 'wide'),
          lbl(_t('Puerto en tu Mac'), lport)),
        h('div', { class: 'tun-sec' }, _t('Puertos abiertos en el servidor'), ports),
        h('div', { class: 'tun-sec' }, _t('Habituales'), presets),
        h('label', { class: 'prof-radio' }, auto, _t('Encenderlo solo al conectar con el servidor')),
        isNew ? h('label', { class: 'prof-radio' }, startNow, _t('Encenderlo ahora')) : null,
        h('p', { class: 'hint', style: { margin: '8px 0 0' } }, _t('El puerto solo se abre en 127.0.0.1 de este Mac: nadie más en tu red puede usarlo. No se cambia nada en el servidor.'))),
      h('div', { class: 'm-foot' }, err, h('span', { class: 'spacer' }),
        h('button', { type: 'button', class: 'btn', onclick: close }, _t('Cancelar')),
        h('button', { type: 'submit', class: 'btn primary' }, isNew ? _t('Crear túnel') : _t('Guardar')))));
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
    document.body.append(dlg);
    dlg.showModal();
    loadPorts();
    (isNew ? rport : name).focus();
  },
};
