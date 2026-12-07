/* Uso del disco (como ncdu): qué ocupa más en una carpeta, entrando carpeta a carpeta. */
const DiskUsage = {
  open(id, dir = '/') {
    const st = { id, dir, sudo: false, back: [], cache: new Map(), loading: false };
    const dlg = h('dialog', { class: 'du-dialog' });
    const crumbs = h('div', { class: 'du-crumbs' });
    const sum = h('div', { class: 'du-sum' });
    const list = h('div', { class: 'du-list' });
    const note = h('div', { class: 'du-note' });
    const backBtn = h('button', { class: 'btn icon small ghost', title: _t('Atrás'), onclick: () => { const p = st.back.pop(); if (p) go(p, false); } }, icon('chevLeft'));
    const upBtn = h('button', { class: 'btn icon small ghost', title: _t('Carpeta superior'), onclick: () => { if (st.dir !== '/') go(st.dir.replace(/\/[^/]+\/?$/, '') || '/'); } }, icon('arrowUp'));
    const sudoBtn = h('button', { class: 'btn small', title: _t('Ver también lo que tu usuario no puede leer'), onclick: () => { st.sudo = !st.sudo; sudoBtn.classList.toggle('on', st.sudo); st.cache.clear(); load(true); } }, icon('lock'), 'sudo');
    const close = () => { dlg.close(); dlg.remove(); };
    dlg.append(
      h('div', { class: 'm-head du-head' }, icon('pie'), _t('Uso del disco · {0}', server(id).name), h('span', { class: 'spacer' }),
        sudoBtn, h('button', { class: 'btn icon small ghost', title: _t('Volver a calcular'), onclick: () => { st.cache.delete(st.dir); load(true); } }, icon('refresh')),
        h('button', { class: 'btn icon small ghost', title: _t('Cerrar'), onclick: close }, icon('x'))),
      h('div', { class: 'du-nav' }, backBtn, upBtn, crumbs),
      sum, note, list);
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    dlg.showModal();

    const go = (p, push = true) => { if (push && p !== st.dir) st.back.push(st.dir); st.dir = p; load(); };
    const paintCrumbs = () => {
      const parts = st.dir.split('/').filter(Boolean);
      crumbs.replaceChildren(h('button', { class: 'crumb', onclick: () => go('/') }, '/'),
        ...parts.flatMap((p, i) => [h('span', { class: 'faint' }, '›'), h('button', { class: 'crumb', onclick: () => go('/' + parts.slice(0, i + 1).join('/')) }, p)]));
      backBtn.disabled = !st.back.length;
      upBtn.disabled = st.dir === '/';
    };
    const load = async (force = false) => {
      paintCrumbs();
      const key = st.dir;
      let d = !force && st.cache.get(key);
      if (!d) {
        st.loading = true;
        sum.replaceChildren(h('span', { class: 'sn-spin' }), ' ', _t('Calculando… las carpetas grandes pueden tardar un poco'));
        list.classList.add('busy');
        note.replaceChildren();
        try {
          d = await (st.sudo ? Sudo.run(id, () => api.files.diskUsage(id, key, true)) : api.files.diskUsage(id, key, false));
          st.cache.set(key, d);
        } catch (e) {
          st.loading = false;
          list.classList.remove('busy');
          if (e.code === 'CANCELLED') { st.sudo = false; sudoBtn.classList.remove('on'); return; }
          sum.replaceChildren(h('span', { class: 'err' }, e.message));
          return;
        }
        st.loading = false;
        list.classList.remove('busy');
      }
      if (key !== st.dir) return; // se navegó mientras calculaba
      st.dir = d.dir;
      paintCrumbs();
      render(d);
    };
    const render = (d) => {
      const max = d.items[0]?.bytes || 1;
      fill(sum,
        h('b', {}, fmtBytes(d.total)), h('span', { class: 'faint' }, ' ' + _t('en {0}', d.dir)),
        d.disk ? h('span', { class: 'du-disk' },
          h('span', { class: 'faint' }, _t('Disco {0}: {1} usados de {2} · {3} libres', d.disk.mount, fmtBytes(d.disk.used), fmtBytes(d.disk.size), fmtBytes(d.disk.avail))),
          h('span', { class: 'du-diskbar' }, h('i', { style: { width: Math.min(100, (d.disk.used / d.disk.size) * 100) + '%' } }))) : null);
      fill(note,
        d.partial ? h('div', { class: 'chip warn' }, icon('alert'), _t('Tardaba demasiado: el resultado es parcial')) : null,
        d.errors && !st.sudo ? h('div', { class: 'chip warn' }, icon('lock'), tn(d.errors, '{0} elemento sin permiso de lectura: el total puede ser mayor', '{0} elementos sin permiso de lectura: el total puede ser mayor'),
          h('button', { class: 'btn small', style: { marginLeft: '8px' }, onclick: () => sudoBtn.click() }, _t('Analizar con sudo'))) : null);
      list.replaceChildren(...(d.items.length ? d.items.map((it) => {
        const pct = d.total ? (it.bytes / d.total) * 100 : 0;
        return h('div', { class: 'du-row' + (it.dir ? ' dir' : ''), title: it.path, onclick: () => { if (it.dir) go(it.path); } },
          h('span', { class: 'du-size' }, fmtBytes(it.bytes)),
          h('span', { class: 'du-bar' }, h('i', { style: { width: Math.max(0.5, (it.bytes / max) * 100) + '%' } })),
          h('span', { class: 'du-pct faint' }, pct >= 0.1 ? pct.toFixed(1) + ' %' : ''),
          h('span', { class: 'du-name' }, icon(it.dir ? 'folder' : 'file'), it.name),
          h('span', { class: 'du-acts' },
            h('button', { class: 'btn icon small ghost', title: _t('Ver en Archivos'), onclick: (e) => {
              e.stopPropagation(); close();
              const target = it.dir ? it.path : it.path.replace(/\/[^/]+$/, '') || '/';
              App.go({ view: 'server', id, tab: 'archivos' });
              setTimeout(() => FilesView.go(id, target), 50);
            } }, icon('folderOpen')),
            h('button', { class: 'btn icon small ghost danger', title: _t('Borrar…'), onclick: async (e) => {
              e.stopPropagation();
              const msg = it.dir ? _t('¿Borrar la carpeta «{0}» y TODO su contenido en {1}?\n\n{2}\n\nNo se puede deshacer.', it.name, server(id).name, it.path)
                : _t('¿Borrar «{0}» en {1}?\n\n{2}\n\nNo se puede deshacer.', it.name, server(id).name, it.path);
              if (!confirm(msg)) return;
              try {
                await (st.sudo ? Sudo.run(id, () => api.files.remove(id, it.path, true)) : api.files.remove(id, it.path, false));
                toast(_t('«{0}» borrado · {1} liberados', it.name, fmtBytes(it.bytes)));
                // recalcular esta carpeta y las de arriba
                for (const k of [...st.cache.keys()]) if (it.path.startsWith(k === '/' ? '/' : k + '/')) st.cache.delete(k);
                load(true);
              } catch (err) {
                if (err.code === 'EACCES') toast(_t('Permiso denegado: activa «sudo» arriba y vuelve a intentarlo'), true);
                else if (err.code !== 'CANCELLED') toast(err.message, true);
              }
            } }, icon('trash'))));
      }) : [h('div', { class: 'empty' }, _t('Carpeta vacía'))]));
    };
    load();
  },
};
