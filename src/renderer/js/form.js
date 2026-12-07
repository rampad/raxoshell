/* Formulario para añadir / editar un servidor. */
const ServerForm = {
  async open(s) {
    this.info = this.info || await api.servers.appInfo().catch(() => ({}));
    const sandboxed = !!this.info.sandboxed;
    const isNew = !s;
    s = s ? JSON.parse(JSON.stringify(s)) : {
      name: '',
      ssh: { host: '', port: 22, username: 'ubuntu', auth: sandboxed ? 'key' : 'auto', keyPath: '', passphrase: '', password: '' },
      postgres: { enabled: false, host: '127.0.0.1', port: 5432, user: 'postgres', password: '', database: 'postgres' },
      redis: { enabled: false, host: '127.0.0.1', port: 6379, username: '', password: '' },
    };
    s.postgres = s.postgres || { enabled: false };
    s.redis = s.redis || { enabled: false };

    const modal = document.getElementById('modal');
    const f = {};
    const input = (key, attrs = {}) => (f[key] = h('input', { type: 'text', ...attrs }));
    const secret = (key, saved) => (f[key] = h('input', {
      type: 'password',
      placeholder: saved ? _t('•••••• (guardada; escribe para cambiarla)') : '',
    }));
    const label = (text, el, cls = 'c3') => h('label', { class: cls }, text, el);

    // SSH
    input('name', { value: s.name, placeholder: _t('Producción, API, …'), required: true });
    input('host', { value: s.ssh.host, placeholder: _t('203.0.113.10 o servidor.ejemplo.com'), required: true });
    input('port', { type: 'number', value: s.ssh.port || 22, min: 1, max: 65535 });
    input('username', { value: s.ssh.username, required: true });
    // En la App Store (sandbox) no hay agente SSH ni acceso a ~/.ssh: solo clave importada o contraseña.
    f.auth = h('select', {},
      sandboxed ? null : h('option', { value: 'auto' }, _t('Automático (agente SSH / ~/.ssh)')),
      h('option', { value: 'key' }, _t('Clave privada')),
      h('option', { value: 'password' }, _t('Contraseña')));
    f.auth.value = sandboxed && (s.ssh.auth || 'auto') === 'auto' ? 'key' : (s.ssh.auth || 'auto');
    secret('passphrase', s.ssh.passphrase === '__saved__');
    secret('password', s.ssh.password === '__saved__');
    // Clave: se elige del llavero (o se importa / genera ahí mismo). Las configuraciones antiguas que leen
    // el archivo siguen funcionando fuera de la App Store.
    const legacyFile = !s.ssh.keyId && s.ssh.keyPath && s.ssh.privateKey !== '__saved__' && !sandboxed ? s.ssh.keyPath : null;
    const legacyInline = !s.ssh.keyId && s.ssh.privateKey === '__saved__';
    f.keyId = h('select', { onchange: () => syncAuth() });
    const fillKeys = async (selectId) => {
      const d = await KeysView.load().catch(() => ({ keys: [] }));
      const cur = selectId || f.keyId.value || s.ssh.keyId || (legacyFile ? '__file__' : legacyInline ? '__inline__' : '');
      fill(f.keyId,
        h('option', { value: '' }, d.keys.length ? _t('— Elige una clave del llavero —') : _t('El llavero está vacío: importa o genera una')),
        ...d.keys.map((k) => h('option', { value: k.id }, `${k.name} · ${k.type.replace(/^ssh-/, '')}`)),
        legacyFile ? h('option', { value: '__file__' }, _t('Archivo: {0}', legacyFile)) : null,
        legacyInline ? h('option', { value: '__inline__' }, _t('Importada: {0}', s.ssh.keyPath || 'clave')) : null);
      f.keyId.value = cur;
      syncAuth();
    };
    const keyRow = label(_t('Clave del llavero'), h('div', { class: 'inline' }, f.keyId,
      h('button', { type: 'button', class: 'btn', title: _t('Importar una clave al llavero'), onclick: async () => {
        const id = await KeysView.importFlow();
        if (id) fillKeys(id);
      } }, _t('Importar…')),
      h('button', { type: 'button', class: 'btn', title: _t('Generar una clave nueva'), onclick: async () => {
        const id = await KeysView.generateDialog();
        if (id) fillKeys(id);
      } }, _t('Generar…'))), 'c6');
    const passRow = label(_t('Passphrase de la clave'), f.passphrase, 'c2');
    const pwRow = label(_t('Contraseña SSH'), f.password, 'c6');
    const authHint = h('div', { class: 'hint' });
    // Servidor de salto (bastion): para servidores que solo se alcanzan desde otro
    const jumpOpts = State.servers.filter((x) => x.id !== s.id && x.ssh?.jumpId !== s.id);
    f.jump = h('select', {},
      h('option', { value: '' }, _t('Directo (sin salto)')),
      ...jumpOpts.map((x) => h('option', { value: x.id, selected: s.ssh.jumpId === x.id }, _t('A través de {0}', x.name))));
    const jumpRow = h('label', { class: 'c6' }, _t('Conexión'), f.jump,
      h('span', { class: 'faint kd-hint' }, _t('Si el servidor solo es accesible desde otro (bastion, red privada), RaxoShell entra primero en ese y salta desde ahí, como ProxyJump. El host de arriba se resuelve desde el servidor de salto.')));
    f.predict = h('input', { type: 'checkbox', checked: s.ssh.predictiveEcho !== false });
    const predictRow = h('label', { class: 'c6 check-row' }, f.predict,
      h('span', {}, _t('Eco local predictivo en la terminal '),
        h('span', { class: 'faint' }, _t('(muestra al instante lo que escribes cuando hay latencia alta)'))));
    const syncAuth = () => {
      const a = f.auth.value;
      keyRow.style.display = a === 'key' ? '' : 'none';
      // la passphrase de las claves del llavero va con la clave; aquí solo para «Automático» o un archivo
      passRow.style.display = a === 'auto' || (a === 'key' && f.keyId.value === '__file__') ? '' : 'none';
      pwRow.style.display = a === 'password' ? '' : 'none';
      authHint.textContent = a === 'auto'
        ? _t('Usa tu agente SSH (ssh-agent / 1Password) y tus claves en ~/.ssh. Si tu clave tiene passphrase, escríbela arriba o añádela al agente.')
        : '';
    };
    f.auth.onchange = syncAuth;

    // Postgres
    f.pgEnabled = h('input', { type: 'checkbox', checked: !!s.postgres.enabled });
    input('pgHost', { value: s.postgres.host || '127.0.0.1' });
    input('pgPort', { type: 'number', value: s.postgres.port || 5432 });
    input('pgUser', { value: s.postgres.user || 'postgres' });
    secret('pgPassword', s.postgres.password === '__saved__');
    input('pgDb', { value: s.postgres.database || 'postgres' });
    const pgSet = h('fieldset', {},
      h('legend', {}, f.pgEnabled, 'Postgres'),
      h('div', { class: 'fields' },
        label(_t('Host (visto desde el servidor)'), f.pgHost, 'c4'), label(_t('Puerto'), f.pgPort, 'c2'),
        label(_t('Usuario'), f.pgUser, 'c2'), label(_t('Contraseña'), f.pgPassword, 'c2'), label(_t('Base de datos'), f.pgDb, 'c2'),
        h('div', { class: 'hint' }, _t('Se conecta por túnel SSH: deja 127.0.0.1 si Postgres corre en el mismo servidor.'))));

    // Redis
    f.rEnabled = h('input', { type: 'checkbox', checked: !!s.redis.enabled });
    input('rHost', { value: s.redis.host || '127.0.0.1' });
    input('rPort', { type: 'number', value: s.redis.port || 6379 });
    input('rUser', { value: s.redis.username || '', placeholder: 'opcional (ACL)' });
    secret('rPassword', s.redis.password === '__saved__');
    const rSet = h('fieldset', {},
      h('legend', {}, f.rEnabled, 'Redis'),
      h('div', { class: 'fields' },
        label(_t('Host (visto desde el servidor)'), f.rHost, 'c4'), label(_t('Puerto'), f.rPort, 'c2'),
        label(_t('Usuario'), f.rUser, 'c3'), label(_t('Contraseña'), f.rPassword, 'c3')));

    const syncSets = () => {
      pgSet.classList.toggle('off', !f.pgEnabled.checked);
      rSet.classList.toggle('off', !f.rEnabled.checked);
    };
    f.pgEnabled.onchange = f.rEnabled.onchange = syncSets;

    // Perfil (solo si hay más de uno): guardar el servidor en otro perfil lo mueve allí
    const curProfile = s.profileId || Profiles.activeId;
    f.profile = Profiles.list.length > 1
      ? h('select', {}, ...Profiles.list.map((p) => h('option', { value: p.id, selected: p.id === curProfile }, p.name)))
      : null;

    const keep = (el, prev) => (el.value === '' && prev === '__saved__' ? '__saved__' : el.value);
    const err = h('span', { class: 'err' });

    const form = h('form', {
      method: 'dialog',
      onsubmit: async (e) => {
        e.preventDefault();
        const out = {
          id: s.id,
          name: f.name.value.trim(),
          profileId: f.profile ? f.profile.value : curProfile,
          ssh: {
            host: f.host.value.trim(),
            port: Number(f.port.value) || 22,
            username: f.username.value.trim(),
            jumpId: f.jump.value || undefined,
            auth: f.auth.value,
            keyId: f.auth.value === 'key' && !f.keyId.value.startsWith('__') ? f.keyId.value : undefined,
            keyPath: s.ssh.keyPath || '',
            privateKey: f.keyId.value === '__inline__' ? '__saved__' : '',
            passphrase: keep(f.passphrase, s.ssh.passphrase),
            password: keep(f.password, s.ssh.password),
            predictiveEcho: f.predict.checked,
          },
          postgres: {
            enabled: f.pgEnabled.checked,
            host: f.pgHost.value.trim() || '127.0.0.1',
            port: Number(f.pgPort.value) || 5432,
            user: f.pgUser.value.trim(),
            password: keep(f.pgPassword, s.postgres.password),
            database: f.pgDb.value.trim() || 'postgres',
          },
          redis: {
            enabled: f.rEnabled.checked,
            host: f.rHost.value.trim() || '127.0.0.1',
            port: Number(f.rPort.value) || 6379,
            username: f.rUser.value.trim(),
            password: keep(f.rPassword, s.redis.password),
          },
        };
        if (out.ssh.auth === 'key' && !f.keyId.value) { err.textContent = _t('Elige una clave del llavero (o impórtala / genera una).'); return; }
        try {
          const id = await api.servers.save(out);
          modal.close();
          // Cerrar terminales y vistas en caché para que usen la nueva configuración.
          if (!isNew) { PgView.destroy(id); RedisView.destroy(id); }
          await App.refreshServers();
          if (out.profileId !== Profiles.activeId) {
            // quedó en otro perfil: deja de verse aquí
            const p = Profiles.list.find((x) => x.id === out.profileId);
            App.go({ view: 'overview' });
            toast(_t('«{0}» guardado en el perfil {1}', out.name, p?.name || ''));
            return;
          }
          App.go({ view: 'server', id, tab: State.route.id === id ? State.route.tab : 'resumen' });
          toast(isNew ? _t('Servidor añadido') : _t('Cambios guardados'));
        } catch (e2) {
          err.textContent = e2.message;
        }
      },
    },
      h('div', { class: 'm-head' }, isNew ? _t('Añadir servidor') : _t('Editar {0}', s.name),
        isNew ? h('button', { type: 'button', class: 'btn small ghost', style: { marginLeft: 'auto' }, onclick: () => { modal.close(); SshImport.open(); } }, icon('download'), _t('Importar de ~/.ssh/config…')) : null),
      h('div', { class: 'm-body' },
        h('fieldset', {},
          h('legend', {}, 'SSH'),
          h('div', { class: 'fields' },
            label(_t('Nombre'), f.name, f.profile ? 'c4' : 'c6'),
            f.profile ? label(_t('Perfil'), f.profile, 'c2') : null,
            label(_t('Host'), f.host, 'c4'), label(_t('Puerto'), f.port, 'c2'),
            label(_t('Usuario'), f.username, 'c2'), label(_t('Autenticación'), f.auth, 'c4'),
            keyRow, passRow, pwRow, authHint, jumpOpts.length ? jumpRow : null, predictRow)),
        pgSet,
        rSet),
      h('div', { class: 'm-foot' },
        !isNew ? h('button', { type: 'button', class: 'btn danger', onclick: () => this.remove(s) }, icon('trash'), _t('Eliminar')) : null,
        !isNew ? h('button', { type: 'button', class: 'btn ghost', title: _t('Úsalo si reinstalaste el servidor y su huella SSH cambió'), onclick: async () => {
          await api.servers.forgetHostKey(s.id);
          await api.servers.reconnect(s.id).catch(() => {});
          toast(_t('Huella olvidada; se aceptará la nueva en la próxima conexión'));
        } }, _t('Olvidar huella SSH')) : null,
        err,
        h('span', { class: 'spacer' }),
        h('button', { type: 'button', class: 'btn', onclick: () => modal.close() }, _t('Cancelar')),
        h('button', { type: 'submit', class: 'btn primary' }, isNew ? _t('Añadir') : _t('Guardar'))));

    syncAuth();
    syncSets();
    fillKeys();
    modal.replaceChildren(form);
    modal.showModal();
    f.name.focus();
  },

  async remove(s) {
    if (!confirm(_t('¿Eliminar "{0}" del panel? (No toca nada en el servidor.)', s.name))) return;
    await api.servers.remove(s.id);
    Terms.destroy(s.id);
    PgView.destroy(s.id);
    RedisView.destroy(s.id);
    ServicesView.destroy(s.id);
    FilesView.destroy(s.id);
    DockerView.destroy(s.id);
    delete State.stats[s.id];
    delete State.history[s.id];
    document.getElementById('modal').close();
    await App.refreshServers();
    App.go({ view: 'overview' });
    toast(_t('Servidor eliminado'));
  },
};
