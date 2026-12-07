/* Pestaña Seguridad: revisión de solo lectura (firewall, SSH, puertos, intentos fallidos, actualizaciones,
   usuarios). Cada aviso explica el riesgo y, si aplica, el comando para arreglarlo: RaxoShell no cambia nada. */
const SEC_LEVEL = {
  bad: ['alert', _t('Importante')], warn: ['alert', _t('Revisar')], info: ['bulb', _t('Sugerencia')], unknown: ['eye', _t('Sin datos')], ok: ['check', _t('Bien')],
};

const SecurityView = {
  ctxs: {},

  ctx(id) {
    if (this.ctxs[id]) return this.ctxs[id];
    const c = { id, data: null, loading: null, error: null, section: lsGet('sec.section', 'review') };
    c.body = h('div', { class: 'sec-wrap' });
    c.usersEl = h('div', { class: 'sec-wrap us-wrap' });
    c.scroll = h('div', { class: 'tab-scroll' }, c.body);
    // Revisión | Usuarios
    c.secSeg = h('div', { class: 'seg' }, ...[['review', _t('Revisión'), 'check'], ['users', _t('Usuarios'), 'key']].map(([k, l, ic]) =>
      h('button', { class: 'seg-btn' + (c.section === k ? ' on' : ''), 'data-k': k, onclick: () => { c.section = k; lsSet('sec.section', k); this.paintSection(id); } }, icon(ic), l)));
    c.root = h('div', { class: 'ops' }, h('div', { class: 'ops-bar' }, c.secSeg), c.scroll);
    this.ctxs[id] = c;
    return c;
  },

  paintSection(id) {
    const c = this.ctx(id);
    c.secSeg.querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('on', b.dataset.k === c.section));
    if (c.section === 'users') {
      c.scroll.replaceChildren(c.usersEl);
      UsersView.mount(c.usersEl, id);
    } else {
      UsersView.el = null;
      c.scroll.replaceChildren(c.body);
    }
  },

  mount(root, id) {
    const c = this.ctx(id);
    root.append(c.root);
    this.paintSection(id);
    if (c.data) this.render(id);
    else c.body.replaceChildren(h('div', { class: 'empty' }, _t('Revisando la seguridad del servidor…')));
    if (!c.data || Date.now() - c.data.t > 120000) this.load(id);
  },
  unmount() {},
  update() {},

  async load(id, strict = false, manual = false) {
    const c = this.ctx(id);
    if (c.loading) return c.loading;
    c.loading = (async () => {
      try {
        const before = c.data;
        const minWait = manual ? new Promise((r) => setTimeout(r, 700)) : null; // que se note que revisó
        c.data = await (strict ? Sudo.run(id, () => api.security.check(id, true)) : api.security.check(id, false));
        await minWait;
        c.error = null;
        if (manual || strict) {
          const diff = before ? this.diff(before, c.data) : '';
          toast(diff || _t('Revisión actualizada · sin cambios'));
        }
      } catch (e) {
        if (e.code !== 'CANCELLED') c.error = e.message;
      } finally {
        c.loading = null;
        if (c.root.isConnected) this.render(id);
      }
    })();
    if (c.root.isConnected && c.data) this.render(id);
    return c.loading;
  },

  // Qué cambió respecto a la revisión anterior (para el aviso al volver a revisar)
  diff(a, b) {
    const key = (x) => x.title;
    const was = new Set(a.checks.filter((x) => x.level === 'bad' || x.level === 'warn').map(key));
    const now = new Set(b.checks.filter((x) => x.level === 'bad' || x.level === 'warn').map(key));
    const fixed = [...was].filter((x) => !now.has(x)).length;
    const added = [...now].filter((x) => !was.has(x)).length;
    if (!fixed && !added) return '';
    return [fixed ? tn(fixed, '{0} aviso resuelto', '{0} avisos resueltos') : '', added ? tn(added, '{0} aviso nuevo', '{0} avisos nuevos') : ''].filter(Boolean).join(' · ');
  },

  render(id) {
    const c = this.ctx(id);
    const d = c.data;
    if (!d) {
      c.body.replaceChildren(h('div', { class: 'empty err' }, c.error || _t('Revisando…')));
      return;
    }
    const count = (lv) => d.checks.filter((x) => x.level === lv).length;
    const upd = State.extras[id]?.updates;
    const checks = [...d.checks];
    if (upd && upd.security > 0) checks.unshift({ level: upd.security > 5 ? 'bad' : 'warn', title: tn(upd.security, '{0} actualización de seguridad pendiente', '{0} actualizaciones de seguridad pendientes'), detail: _t('Parches de seguridad publicados que este servidor todavía no tiene.'), fix: 'sudo apt update && sudo apt upgrade' });
    const bad = checks.filter((x) => x.level === 'bad').length;
    const warn = checks.filter((x) => x.level === 'warn').length;
    const head = h('div', { class: 'sec-head' },
      h('div', { class: 'sec-score ' + (bad ? 'bad' : warn ? 'warn' : 'ok') }, icon(bad || warn ? 'alert' : 'check')),
      h('div', {},
        h('div', { class: 'sec-title' }, bad ? tn(bad, '{0} punto importante que revisar', '{0} puntos importantes que revisar') : warn ? tn(warn, '{0} cosa que mejorar', '{0} cosas que mejorar') : _t('Todo en orden')),
        h('div', { class: 'faint' }, `${count('ok')} ${_t('bien')} · ${warn} ${_t('para revisar')} · ${bad} ${_t('importantes')} · ${_t('revisado {0}', timeAgo(d.t))}`)),
      h('span', { class: 'spacer' }),
      d.limited ? h('button', { class: 'btn', disabled: !!c.loading, title: _t('Algunas comprobaciones necesitan permisos de administrador'), onclick: () => this.load(id, true) }, icon('lock'), _t('Ver con sudo')) : null,
      c.loading
        ? h('button', { class: 'btn', disabled: true }, h('span', { class: 'sn-spin' }), _t('Revisando…'))
        : h('button', { class: 'btn', title: _t('Volver a revisar'), onclick: () => this.load(id, false, true) }, icon('refresh'), _t('Volver a revisar')));
    const card = (x) => h('div', { class: 'sec-check l-' + x.level },
      h('span', { class: 'sec-ic' }, icon(SEC_LEVEL[x.level][0])),
      h('div', { class: 'sec-main' },
        h('div', { class: 'sec-ctitle' }, x.title),
        x.detail ? h('div', { class: 'sec-detail' }, x.detail) : null,
        x.fix ? h('div', { class: 'sec-fix' },
          h('pre', { class: 'mono' }, x.fix),
          h('button', { class: 'btn icon small ghost', title: _t('Copiar'), onclick: () => { navigator.clipboard.writeText(x.fix); toast(_t('Copiado · pégalo en la terminal si quieres aplicarlo')); } }, icon('copy'))) : null),
      h('span', { class: 'sec-lv' }, SEC_LEVEL[x.level][1]));
    const pub = d.ports.filter((p) => p.public);
    const loc = d.ports.filter((p) => !p.public);
    const portTable = (list) => h('table', { class: 'sec-table' },
      h('thead', {}, h('tr', {}, h('th', {}, _t('Puerto')), h('th', {}, _t('Protocolo')), h('th', {}, _t('Dirección')), h('th', {}, _t('Programa')), h('th', {}))),
      h('tbody', {}, ...list.map((p) => h('tr', {},
        h('td', { class: 'mono' }, p.port), h('td', {}, p.proto.toUpperCase()), h('td', { class: 'mono faint' }, p.addr), h('td', {}, p.process || h('span', { class: 'faint' }, '—')),
        h('td', {}, !p.public && p.proto === 'tcp' ? h('button', { class: 'btn small ghost', title: _t('Abrirlo en tu Mac con un túnel'), onclick: () => {
          App.go({ view: 'tunnels', add: id });
        } }, icon('link'), _t('Túnel')) : null)))));
    fill(c.body,
      head,
      c.error ? h('div', { class: 'sec-err' }, icon('alert'), c.error) : null,
      h('div', { class: 'sec-checks' + (c.loading ? ' sec-busy' : '') }, ...checks.map(card)),
      h('div', { class: 'sec-grid' },
        h('div', { class: 'sec-box' },
          h('h3', {}, _t('Abiertos a la red'), h('span', { class: 'faint' }, ` · ${pub.length}`)),
          h('p', { class: 'faint sec-p' }, _t('Escuchan en todas las interfaces: se puede llegar a ellos desde fuera si el firewall lo permite.')),
          pub.length ? portTable(pub) : h('p', { class: 'faint' }, _t('Ninguno'))),
        h('div', { class: 'sec-box' },
          h('h3', {}, _t('Solo dentro del servidor'), h('span', { class: 'faint' }, ` · ${loc.length}`)),
          h('p', { class: 'faint sec-p' }, _t('Solo escuchan en 127.0.0.1. Para usarlos desde tu Mac, crea un túnel.')),
          loc.length ? portTable(loc) : h('p', { class: 'faint' }, _t('Ninguno'))),
        h('div', { class: 'sec-box' },
          h('h3', {}, _t('Intentos fallidos de SSH (24 h)')),
          !d.fails.visible ? h('p', { class: 'faint' }, _t('Sin permisos para leer el registro. Usa «Ver con sudo».'))
            : d.fails.ips.length ? h('table', { class: 'sec-table' }, h('tbody', {}, ...d.fails.ips.map((x) => h('tr', {}, h('td', { class: 'mono' }, x.ip), h('td', { class: 'num' }, tn(x.n, '{0} intento', '{0} intentos'))))))
              : h('p', { class: 'faint' }, _t('Ninguno en las últimas 24 horas.'))),
        h('div', { class: 'sec-box' },
          h('h3', {}, _t('Usuarios que pueden entrar')),
          h('table', { class: 'sec-table' }, h('tbody', {}, ...d.users.map((u) => h('tr', {},
            h('td', {}, h('b', {}, u.name)), h('td', { class: 'faint mono' }, 'UID ' + u.uid), h('td', { class: 'faint mono' }, u.shell),
            h('td', {}, u.uid === 0 ? h('span', { class: 'chip warn' }, 'root') : d.sudoers.some((s) => s.user === u.name) ? h('span', { class: 'chip info' }, 'sudo') : null)))))),
        d.last.length ? h('div', { class: 'sec-box wide' },
          h('h3', {}, _t('Últimos accesos')),
          h('pre', { class: 'mono sec-last' }, d.last.join('\n'))) : null),
      h('p', { class: 'faint sec-note' }, _t('Esta revisión solo lee la configuración: RaxoShell no cambia nada en el servidor. Los comandos sugeridos los decides y los ejecutas tú.')));
  },
};
