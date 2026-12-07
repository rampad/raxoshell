/* Ventana «Acerca de RaxoShell»: información, créditos y colaboradores, sponsors y licencias.
   Los datos vienen de src/about.json (editable) y src/renderer/licenses.json (scripts/gen-licenses.js). */
const AboutView = {
  async open(tab = 'about') {
    if (document.querySelector('dialog.about-dialog')) return;
    const d = await api.app.about().catch(() => null);
    if (!d) return;
    const a = d.about || {};
    const dlg = h('dialog', { class: 'about-dialog' });
    const close = () => { dlg.close(); dlg.remove(); };
    const link = (url, ...kids) => h('a', { href: url, target: '_blank', rel: 'noopener' }, ...kids);
    const person = (p) => h('div', { class: 'ab-person' },
      // iniciales (sin descargar avatares: la app no se conecta a nada que no sean tus servidores)
      h('span', { class: 'ab-avatar', style: { background: `hsl(${[...(p.name || p.handle || '?')].reduce((n, c) => n + c.charCodeAt(0), 0) % 360} 45% 38%)` } },
        (p.name || p.handle || '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase()),
      h('div', { class: 'ab-pmain' },
        h('b', {}, p.name || p.handle),
        p.handle ? h('span', { class: 'faint' }, ' @' + p.handle) : null,
        p.role ? h('div', { class: 'muted ab-role' }, _t(p.role)) : null),
      p.url ? link(p.url, h('span', { class: 'btn small ghost' }, icon('external'))) : null);

    // ---- pestañas
    const body = h('div', { class: 'ab-body' });
    const tabs = [
      ['about', 'info', _t('Acerca de')],
      ['credits', 'users', _t('Créditos')],
      ['sponsors', 'heart', _t('Sponsors')],
      ['licenses', 'scale', _t('Licencias')],
    ];
    const tabBar = h('div', { class: 'seg ab-tabs' });
    const show = (k) => {
      for (const b of tabBar.children) b.classList.toggle('on', b.dataset.k === k);
      body.replaceChildren(this[k](d, a, { link, person }));
      body.scrollTop = 0;
    };
    for (const [k, ic, label] of tabs) tabBar.append(h('button', { type: 'button', class: 'seg-btn', 'data-k': k, onclick: () => show(k) }, icon(ic), label));

    dlg.append(
      h('div', { class: 'ab-head' },
        h('img', { src: 'icon.png', alt: '', width: 64, height: 64 }),
        h('div', {},
          h('div', { class: 'ab-name' }, 'RaxoShell'),
          h('div', { class: 'muted' }, _t('Versión {0}', d.version) + (d.mas ? ' · App Store' : '')),
          h('div', { class: 'faint ab-copy' }, a.copyright || '')),
        h('span', { class: 'spacer' }),
        h('button', { type: 'button', class: 'btn icon ghost', title: _t('Cerrar'), onclick: close }, icon('x'))),
      tabBar, body);
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
    dlg.addEventListener('click', (e) => { if (e.target === dlg) close(); });
    document.body.append(dlg);
    dlg.showModal();
    show(tab);
  },

  about(d, a, { link }) {
    const row = (k, v) => h('div', { class: 'ab-row' }, h('span', { class: 'muted' }, k), h('span', { class: 'selectable' }, v));
    return h('div', {},
      h('p', { class: 'ab-lead' }, _t('Gestiona tus servidores Linux desde una sola app: monitorización, terminales, archivos, Docker, bases de datos y copias de seguridad. Todo por SSH, sin instalar nada en los servidores.')),
      a.author ? h('p', {}, ...tx('Creado por {0}.', link(a.author.url, h('b', {}, a.author.name), a.author.handle ? ` (@${a.author.handle})` : ''))) : null,
      h('div', { class: 'ab-rows' },
        row(_t('Versión'), d.version),
        row('Electron', d.electron),
        row('Chromium', d.chrome),
        row('Node.js', d.node),
        row(_t('Sistema'), d.os),
        row(_t('Licencia'), a.license || 'MIT')),
      h('div', { class: 'ab-actions' },
        h('button', { type: 'button', class: 'btn small', onclick: () => {
          api.clip.write(`RaxoShell ${d.version} · Electron ${d.electron} · Chromium ${d.chrome} · Node ${d.node} · ${d.os}`);
          toast(_t('Información copiada'));
        } }, icon('copy'), _t('Copiar información')),
        a.web ? link(a.web, h('span', { class: 'btn small' }, icon('external'), _t('Sitio web'))) : null,
        a.repo ? link(a.repo, h('span', { class: 'btn small' }, icon('code'), _t('Código fuente'))) : null,
        a.sponsorUrl ? link(a.sponsorUrl, h('span', { class: 'btn small' }, icon('heart'), _t('Apoyar el proyecto'))) : null));
  },

  credits(d, a, { link, person }) {
    const KEY = ['electron', '@xterm/xterm', 'ssh2', '@novnc/novnc', 'pg', 'ioredis', 'Lucide / Feather (iconos)'];
    const WHAT = {
      electron: _t('la app de escritorio (con Chromium y Node.js)'), '@xterm/xterm': _t('las terminales'), ssh2: _t('las conexiones SSH'),
      '@novnc/novnc': _t('el visor de escritorio remoto'), pg: _t('Postgres'), ioredis: _t('Redis'), 'Lucide / Feather (iconos)': _t('los iconos'),
    };
    const libs = KEY.map((n) => d.licenses.find((l) => l.name === n)).filter(Boolean);
    const contributors = a.contributors || [];
    return h('div', {},
      h('h4', { class: 'section-title' }, _t('Equipo')),
      contributors.length ? h('div', { class: 'ab-people' }, contributors.map(person)) : h('p', { class: 'faint' }, '—'),
      (a.thanks || []).length ? h('div', {},
        h('h4', { class: 'section-title' }, _t('Agradecimientos')),
        h('div', { class: 'ab-people' }, a.thanks.map(person))) : null,
      h('h4', { class: 'section-title' }, _t('Hecho con')),
      h('div', { class: 'ab-libs' }, libs.map((l) => h('div', { class: 'ab-lib' },
        l.url ? link(l.url, h('b', {}, l.name)) : h('b', {}, l.name),
        h('span', { class: 'muted ab-what' }, '· ' + (WHAT[l.name] || '')),
        h('span', { class: 'chip muted ab-lic' }, l.license)))),
      h('p', { class: 'faint ab-note' }, ...tx('Y {0} componentes de código abierto más: mira la pestaña {1}.', String(Math.max(0, d.licenses.length - libs.length)),
        h('a', { href: '#', onclick: (e) => { e.preventDefault(); document.querySelector('.ab-tabs [data-k=licenses]')?.click(); } }, _t('Licencias')))));
  },

  sponsors(d, a, { link, person }) {
    const list = a.sponsors || [];
    return h('div', { class: 'ab-sponsors' },
      h('div', { class: 'ab-heart' }, icon('heart')),
      h('h3', {}, _t('Apoya RaxoShell')),
      h('p', { class: 'muted' }, _t('RaxoShell es un proyecto independiente. Si te ahorra tiempo con tus servidores, puedes apoyar su desarrollo en GitHub Sponsors: ayuda a dedicarle más horas, añadir funciones y mantenerlo al día.')),
      a.sponsorUrl ? link(a.sponsorUrl, h('span', { class: 'btn primary' }, icon('heart'), _t('Ser sponsor en GitHub'))) : null,
      h('h4', { class: 'section-title', style: { alignSelf: 'stretch', textAlign: 'left' } }, _t('Sponsors')),
      list.length
        ? h('div', { class: 'ab-people', style: { alignSelf: 'stretch' } }, list.map(person))
        : h('p', { class: 'faint' }, _t('Todavía no hay sponsors. ¡Tu nombre puede ser el primero aquí!')));
  },

  licenses(d, a, { link }) {
    const own = h('details', { class: 'ab-own' },
      h('summary', {}, h('b', {}, _t('Licencia de RaxoShell')), h('span', { class: 'spacer' }), h('span', { class: 'chip muted ab-lic' }, a.license || 'MIT')),
      h('p', { class: 'muted' }, _t('RaxoShell es software libre y de código abierto bajo la licencia {0}: puedes usarlo, modificarlo y compartirlo, también con fines comerciales.', a.license || 'MIT')),
      h('p', { class: 'muted' }, _t('Incluye los componentes de código abierto de esta lista, cada uno bajo su propia licencia.')),
      d.licenseText ? h('pre', { class: 'selectable ab-ownlic' }, d.licenseText) : null);
    const search = h('input', { type: 'search', placeholder: _t('Buscar un componente o licencia…') });
    const listEl = h('div', { class: 'ab-lics' });
    const render = () => {
      const q = search.value.trim().toLowerCase();
      const items = d.licenses.filter((l) => !q || l.name.toLowerCase().includes(q) || (l.license || '').toLowerCase().includes(q));
      fill(listEl, ...items.map((l) => {
        const det = h('details', { class: 'ab-licitem' },
          h('summary', {},
            h('b', {}, l.name), l.version ? h('span', { class: 'faint' }, ' ' + l.version) : null,
            h('span', { class: 'spacer' }),
            h('span', { class: 'chip muted ab-lic' }, l.license)),
          h('div', { class: 'ab-lictext' },
            l.url ? h('div', { style: { marginBottom: '8px' } }, link(l.url, l.url)) : null,
            h('pre', { class: 'selectable' }, l.text || _t('Licencia {0}. El texto completo está en el repositorio del proyecto.', l.license))));
        return det;
      }), items.length ? null : h('p', { class: 'faint' }, _t('Sin resultados')));
    };
    search.addEventListener('input', render);
    render();
    return h('div', {}, own,
      h('div', { class: 'ab-licbar' }, h('h4', { class: 'section-title' }, _t('Código abierto ({0})', d.licenses.length)), search),
      listEl);
  },
};
