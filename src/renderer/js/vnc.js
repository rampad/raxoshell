/* Escritorio remoto (VNC) en una ventana aparte, con noVNC. La conexión va por un canal dentro de la conexión SSH
   (cifrada, sin abrir el puerto VNC a Internet). RaxoShell no instala nada: el servidor tiene que tener ya un
   servidor VNC escuchando (TigerVNC, x11vnc, el de GNOME…). */

// Canal con la forma de un WebSocket para noVNC, que en realidad viaja por IPC hasta el canal SSH
class VncChannel {
  constructor() {
    this.readyState = 'connecting';
    this.binaryType = 'arraybuffer';
    this.protocol = '';
    this.onopen = null; this.onmessage = null; this.onclose = null; this.onerror = null;
    this.vid = null;
  }
  opened(vid) {
    this.vid = vid;
    this.readyState = 'open';
    this.onopen?.({});
  }
  receive(u8) {
    const buf = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
    this.onmessage?.({ data: buf });
  }
  send(data) {
    if (this.readyState !== 'open') return;
    const u8 = data instanceof Uint8Array ? data : new Uint8Array(data);
    api.vnc.write(this.vid, u8.slice());
  }
  close() {
    if (this.readyState === 'closed') return;
    if (this.vid) api.vnc.close(this.vid);
    this.ended();
  }
  ended() {
    if (this.readyState === 'closed') return;
    this.readyState = 'closed';
    this.onclose?.({ code: 1000, reason: '', wasClean: true });
  }
}

const VncView = {
  channels: {}, // vid -> VncChannel
  inited: false,
  init() {
    if (this.inited) return;
    this.inited = true;
    api.vnc.onData((vid, data) => this.channels[vid]?.receive(data));
    api.vnc.onClosed((vid) => { this.channels[vid]?.ended(); delete this.channels[vid]; });
  },

  // Ventana aparte de escritorio remoto. params: { server } (escritorio de un servidor registrado),
  // { desktop } (escritorio guardado) o { host, port, via } (conexión rápida sin guardar)
  async mountWindow(params) {
    this.init();
    if (typeof params === 'string') params = { server: params };
    const view = document.getElementById('view');
    const t = {};
    if (params.server) {
      const s = server(params.server);
      if (!s) { view.replaceChildren(h('div', { class: 'empty' }, _t('Servidor no encontrado'))); return; }
      Object.assign(t, { mode: 'server', name: s.name, viaId: s.id });
      this.cfg = await api.vnc.config(s.id).catch(() => ({ port: null, host: '127.0.0.1', password: '' }));
      t.host = this.cfg.host;
    } else if (params.desktop) {
      const d = await api.desktops.get(params.desktop).catch(() => null);
      if (!d) { view.replaceChildren(h('div', { class: 'empty' }, _t('Ese escritorio ya no existe'))); return; }
      Object.assign(t, { mode: 'desktop', name: d.name, viaId: d.viaServerId || null, host: d.host, port: d.port, desktopId: d.id });
      this.cfg = { port: d.port, host: d.host, password: d.password || '' };
    } else {
      const port = Number(params.port) || 5900;
      Object.assign(t, { mode: 'quick', name: `${params.host}:${port}`, viaId: params.via || null, host: params.host, port });
      this.cfg = { port, host: params.host, password: '' };
    }
    this.target = t;
    this.s = { name: t.name };
    document.title = _t('Escritorio · {0} — RaxoShell', t.name);
    this.state = h('span', { class: 'vnc-state faint' });
    this.portSel = h('select', { class: 'vnc-port', onchange: () => { if (this.portSel.value === 'other') this.askPort(); } });
    this.screen = h('div', { class: 'vnc-screen' });
    this.overlay = h('div', { class: 'vnc-overlay' });
    const tb = (ic, title, fn, cls = '') => h('button', { class: 'btn icon small ghost ' + cls, title, onclick: fn }, icon(ic));
    this.connectBtn = h('button', { class: 'btn small primary', onclick: () => (this.rfb ? this.disconnect() : this.connect()) }, _t('Conectar'));
    this.viewOnly = h('input', { type: 'checkbox', onchange: () => { if (this.rfb) this.rfb.viewOnly = this.viewOnly.checked; } });
    this.scaleBtn = h('button', { class: 'btn small ghost', title: _t('Ajustar a la ventana o ver a tamaño real'), onclick: () => this.toggleScale() }, icon('collapse'), _t('Ajustar'));
    this.scale = true;
    // ⌘ como Ctrl en el escritorio remoto (por defecto sí) y menú de pegar
    // (en Windows Ctrl ya es Ctrl: la opción no aplica)
    this.cmdCtrl = h('input', { type: 'checkbox', checked: IS_MAC && lsGet('vnc.cmdAsCtrl', true), onchange: () => lsSet('vnc.cmdAsCtrl', this.cmdCtrl.checked) });
    this.pasteBtn = h('button', { class: 'btn icon small ghost', title: _t('Pegar') }, icon('copy'));
    FilesView.dropdown(this.pasteBtn, () => [
      { header: _t('Portapapeles') },
      { icon: 'copy', label: _t('Pegar lo copiado en el Mac'), hint: IS_MAC ? '⌘V' : 'Ctrl+V', run: () => this.paste() },
      { icon: 'edit', label: _t('Escribirlo tecla a tecla'), hint: IS_MAC ? '⇧⌘V' : 'Ctrl+' + _t('Mayús') + '+V', run: () => this.typeClipboard() },
      { icon: 'file', label: _t('Enviar otro texto…'), run: () => this.sendClipboard() },
    ]);
    this.bindKeys();
    view.replaceChildren(h('div', { class: 'vnc-wrap' },
      h('div', { class: 'vnc-bar' },
        h('b', {}, this.target.name), this.state,
        h('span', { class: 'spacer' }),
        h('label', { class: 'faint vnc-lbl' }, _t('Pantalla'), this.portSel),
        this.connectBtn,
        h('span', { class: 'vnc-sep' }),
        this.scaleBtn,
        h('label', { class: 'prof-radio vnc-lbl', title: _t('Ver sin enviar teclado ni ratón') }, this.viewOnly, _t('Solo ver')),
        tb('zap', _t('Enviar Ctrl+Alt+Supr'), () => this.rfb?.sendCtrlAltDel()),
        IS_MAC ? h('label', { class: 'prof-radio vnc-lbl', title: _t('⌘C, ⌘V, ⌘X, ⌘A, ⌘Z… hacen en el escritorio remoto lo mismo que Ctrl+C, Ctrl+V… (como en el Mac)') }, this.cmdCtrl, _t('⌘ = Ctrl')) : null,
        this.pasteBtn,
        tb('layout4', _t('Pantalla completa'), () => (document.fullscreenElement ? document.exitFullscreen() : this.screen.parentNode.requestFullscreen()))),
      h('div', { class: 'vnc-stage' }, this.screen, this.overlay)));
    this.message(h('div', {}, h('span', { class: 'sn-spin' }), ' ', _t('Buscando el servidor VNC…')));
    await this.detect();
  },

  message(...kids) {
    this.overlay.style.display = kids.length ? '' : 'none';
    fill(this.overlay, ...kids);
  },

  async detect() {
    let ports = [];
    if (this.target.mode !== 'server') {
      // escritorio guardado o conexión rápida: el puerto ya se sabe
      const via = this.target.viaId && server(this.target.viaId);
      fill(this.portSel, h('option', { value: this.target.port }, `${this.target.host}:${this.target.port}${via ? ' · ' + _t('vía {0}', via.name) : ''}`));
      this.portSel.disabled = true;
      this.message();
      this.connect();
      return;
    }
    try { ports = await api.vnc.detect(this.target.viaId); } catch (e) { this.message(h('div', { class: 'vnc-msg' }, h('h3', {}, _t('No se pudo conectar con {0}', this.s.name)), h('p', {}, e.message))); return; }
    const saved = this.cfg.port;
    const opts = [...new Set([...(saved ? [saved] : []), ...ports.map((p) => p.port)])];
    fill(this.portSel,
      ...opts.map((p) => {
        const info = ports.find((x) => x.port === p);
        const disp = p >= 5900 && p <= 5999 ? `:${p - 5900}` : '';
        return h('option', { value: p, selected: p === (saved || opts[0]) }, `${p}${disp ? ' (' + _t('pantalla {0}', disp) + ')' : ''}${info?.process ? ' · ' + info.process : ''}${info && !info.public ? '' : ''}`);
      }),
      h('option', { value: 'other' }, _t('Otro puerto…')));
    if (!opts.length) {
      this.portSel.value = 'other';
      this.message(h('div', { class: 'vnc-msg' },
        h('h3', {}, _t('{0} no tiene ningún servidor VNC en marcha', this.s.name)),
        h('p', {}, _t('RaxoShell no instala nada en tus servidores. Para ver el escritorio, el servidor necesita un servidor VNC (y un escritorio). Por ejemplo, en Ubuntu:')),
        h('pre', { class: 'mono' }, _t('sudo apt install tigervnc-standalone-server xfce4\nvncserver -localhost yes :1   # pantalla :1 = puerto 5901')),
        h('p', { class: 'faint' }, _t('Con «-localhost yes» solo se puede entrar por SSH, que es como conecta RaxoShell: no queda expuesto a Internet.')),
        h('div', { class: 'srv-pick' },
          h('button', { class: 'btn', onclick: () => this.detect() }, icon('refresh'), _t('Volver a buscar')),
          h('button', { class: 'btn', onclick: () => this.askPort() }, _t('Usar otro puerto…')))));
      return;
    }
    this.message();
    this.connect();
  },

  async askPort() {
    const v = await askText({ title: _t('Puerto VNC'), label: _t('Puerto en el servidor (5900 + número de pantalla; la :1 es 5901).'), value: String(this.cfg.port || 5901), ok: _t('Usar') });
    const p = Number(v);
    if (!p) return;
    if (![...this.portSel.options].some((o) => o.value === String(p))) this.portSel.prepend(h('option', { value: p }, String(p)));
    this.portSel.value = String(p);
    this.message();
    this.connect();
  },

  async connect() {
    if (this.rfb) this.disconnect();
    const port = Number(this.portSel.value);
    if (!port) return this.askPort();
    this.state.textContent = _t('Conectando…');
    this.connectBtn.disabled = true;
    const ch = new VncChannel();
    try {
      const RFB = NoVNC.default || NoVNC;
      this.rfb = new RFB(this.screen, ch, { shared: true });
    } catch (e) { this.state.textContent = e.message; this.connectBtn.disabled = false; return; }
    this.port = port;
    this.rfb.scaleViewport = this.scale;
    this.rfb.resizeSession = false;
    this.rfb.viewOnly = this.viewOnly.checked;
    this.rfb.focusOnClick = true;
    this.rfb.addEventListener('connect', () => {
      this.state.textContent = _t('Conectado · puerto {0}', port);
      this.connectBtn.textContent = _t('Desconectar');
      this.connectBtn.classList.remove('primary');
      this.connectBtn.disabled = false;
      this.message();
      if (this.target.mode === 'server') api.vnc.saveConfig(this.target.viaId, { port });
      else if (this.target.mode === 'desktop') api.desktops.touch(this.target.desktopId);
      this.rfb.focus();
    });
    this.rfb.addEventListener('disconnect', (e) => {
      const clean = e.detail?.clean;
      this.rfb = null;
      this.connectBtn.textContent = _t('Conectar');
      this.connectBtn.classList.add('primary');
      this.connectBtn.disabled = false;
      this.state.textContent = this.failed ? '' : clean ? _t('Desconectado') : _t('Se perdió la conexión');
      if (!clean && !this.failed) this.message(h('div', { class: 'vnc-msg' }, h('h3', {}, _t('Se perdió la conexión con el escritorio')), h('button', { class: 'btn primary', onclick: () => this.connect() }, icon('refresh'), _t('Reconectar'))));
      this.failed = false;
    });
    this.rfb.addEventListener('credentialsrequired', (e) => this.credentials(e.detail?.types || ['password']));
    this.rfb.addEventListener('securityfailure', (e) => {
      this.failed = true;
      if (this.usedSaved) this.savePassword(null); // la guardada ya no vale
      this.message(h('div', { class: 'vnc-msg' }, h('h3', {}, _t('El servidor VNC rechazó la conexión')), h('p', {}, e.detail?.reason || _t('Contraseña incorrecta')),
        h('button', { class: 'btn primary', onclick: () => { this.cfg.password = ''; this.connect(); } }, _t('Volver a intentar'))));
    });
    this.rfb.addEventListener('desktopname', (e) => { document.title = `${e.detail.name} · ${this.s.name} — RaxoShell`; });
    this.rfb.addEventListener('clipboard', (e) => {
      if (!e.detail?.text) return;
      api.clip.write(e.detail.text).then(() => toast(_t('Copiado del servidor a tu Mac'))).catch(() => {});
    });
    try {
      const t = this.target;
      const vid = t.viaId ? await api.vnc.open(t.viaId, port, t.host || this.cfg.host) : await api.vnc.openDirect(t.host, port);
      this.channels[vid] = ch;
      ch.opened(vid);
    } catch (e) {
      this.connectBtn.disabled = false;
      this.state.textContent = '';
      this.failed = true;
      ch.ended();
      this.message(h('div', { class: 'vnc-msg' }, h('h3', {}, _t('No se pudo abrir el escritorio')), h('p', {}, e.message),
        h('div', { class: 'srv-pick' }, h('button', { class: 'btn', onclick: () => this.detect() }, icon('refresh'), _t('Volver a buscar')))));
    }
  },

  async credentials(types) {
    // primero la guardada (si hay)
    if (this.cfg.password && !this.triedSaved) {
      this.triedSaved = true;
      this.usedSaved = true;
      this.rfb.sendCredentials({ password: this.cfg.password });
      return;
    }
    this.usedSaved = false;
    const dlg = h('dialog', { class: 'small-dialog' });
    const user = types.includes('username') ? h('input', { type: 'text', placeholder: _t('Usuario'), autocomplete: 'off' }) : null;
    const pw = h('input', { type: 'password', placeholder: _t('Contraseña VNC'), autocomplete: 'off' });
    const canRemember = this.target.mode !== 'quick';
    const remember = h('input', { type: 'checkbox', checked: canRemember });
    const done = (ok) => {
      dlg.close(); dlg.remove();
      if (!ok) { this.disconnect(); return; }
      const cred = { password: pw.value };
      if (user) cred.username = user.value;
      this.rfb?.sendCredentials(cred);
      if (canRemember && remember.checked) { this.savePassword(pw.value); this.cfg.password = pw.value; this.triedSaved = true; }
    };
    dlg.append(h('form', { onsubmit: (e) => { e.preventDefault(); done(true); } },
      h('div', { class: 'm-head' }, _t('Contraseña del escritorio · {0}', this.s.name)),
      h('div', { class: 'm-body us-form' }, user, pw, canRemember ? h('label', { class: 'prof-radio' }, remember, _t('Recordarla (cifrada en el Llavero de macOS)')) : null),
      h('div', { class: 'm-foot' }, h('span', { class: 'spacer' }),
        h('button', { type: 'button', class: 'btn', onclick: () => done(false) }, _t('Cancelar')),
        h('button', { type: 'submit', class: 'btn primary' }, _t('Conectar')))));
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); done(false); });
    document.body.append(dlg);
    dlg.showModal();
    (user || pw).focus();
  },

  savePassword(pw) {
    const t = this.target;
    if (t.mode === 'server') api.vnc.saveConfig(t.viaId, { password: pw });
    else if (t.mode === 'desktop') api.desktops.setPassword(t.desktopId, pw);
  },

  disconnect() {
    this.triedSaved = false;
    try { this.rfb?.disconnect(); } catch { /* ya cerrado */ }
    this.rfb = null;
  },

  toggleScale() {
    this.scale = !this.scale;
    if (this.rfb) { this.rfb.scaleViewport = this.scale; this.rfb.clipViewport = !this.scale; }
    this.scaleBtn.replaceChildren(icon(this.scale ? 'collapse' : 'eye'), this.scale ? _t('Ajustar') : _t('Tamaño real'));
  },

  // ---------- Teclado y portapapeles ----------
  // Se intercepta antes que noVNC (fase de captura): ⌘ se manda como Ctrl y ⌘V/Ctrl+V sincronizan antes el portapapeles.
  bindKeys() {
    if (this.keysBound) return;
    this.keysBound = true;
    const K = { CtrlL: 0xffe3, ShiftL: 0xffe1, v: 0x0076 };
    const active = () => this.rfb && !this.viewOnly.checked && !document.querySelector('dialog[open]');
    const stop = (e) => { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); };
    window.addEventListener('keydown', (e) => {
      if (!active()) return;
      const meta = e.metaKey;
      // ⌘ solo: pulsa Ctrl en el servidor
      if (this.cmdCtrl.checked && (e.code === 'MetaLeft' || e.code === 'MetaRight')) {
        stop(e);
        if (!this.ctrlFromCmd) { this.ctrlFromCmd = true; this.rfb.sendKey(K.CtrlL, 'ControlLeft', true); }
        return;
      }
      if (e.code !== 'KeyV') return;
      if (!IS_MAC && e.ctrlKey && e.shiftKey && !e.altKey) { stop(e); this.typeClipboard(); return; } // Windows: Ctrl+Mayús+V escribe
      if (meta && e.shiftKey) { stop(e); this.typeClipboard(); return; } // ⇧⌘V: escribir
      if (meta) { stop(e); this.paste(); return; } // ⌘V (pega aunque ⌘ no se use como Ctrl)
      if (e.ctrlKey && !e.altKey) { stop(e); this.paste(true); } // Ctrl+V físico: Ctrl ya está pulsado en el servidor
    }, true);
    window.addEventListener('keyup', (e) => {
      if (!this.rfb) return;
      if ((e.code === 'MetaLeft' || e.code === 'MetaRight') && this.ctrlFromCmd) {
        stop(e);
        this.ctrlFromCmd = false;
        this.rfb.sendKey(K.CtrlL, 'ControlLeft', false);
      }
    }, true);
    // si la ventana pierde el foco con ⌘ pulsado, soltar Ctrl en el servidor
    window.addEventListener('blur', () => { if (this.ctrlFromCmd && this.rfb) { this.ctrlFromCmd = false; this.rfb.sendKey(K.CtrlL, 'ControlLeft', false); } });
    this.K = K;
  },

  // Pegar: el texto del Mac pasa al portapapeles del servidor y se envía Ctrl+V
  async paste(ctrlHeld = false) {
    if (!this.rfb) return;
    const text = await api.clip.read().catch(() => '');
    if (text) this.rfb.clipboardPasteFrom(text);
    const K = this.K;
    const needCtrl = !ctrlHeld && !this.ctrlFromCmd;
    if (needCtrl) this.rfb.sendKey(K.CtrlL, 'ControlLeft', true);
    this.rfb.sendKey(K.v, 'KeyV');
    if (needCtrl) this.rfb.sendKey(K.CtrlL, 'ControlLeft', false);
  },

  // Escribir el texto del portapapeles tecla a tecla (terminales, pantallas de login, consolas sin portapapeles)
  async typeClipboard() {
    if (!this.rfb) return;
    const text = (await api.clip.read().catch(() => '')).replace(/\r\n?/g, '\n');
    if (!text) return toast(_t('El portapapeles del Mac está vacío'), true);
    if (text.length > 2000 && !confirm(_t('Se van a escribir {0} caracteres tecla a tecla. Puede tardar un poco. ¿Continuar?', text.length))) return;
    const K = this.K;
    // soltar los modificadores que siguen pulsados (⌘ como Ctrl, ⇧)
    this.rfb.sendKey(K.CtrlL, 'ControlLeft', false);
    this.rfb.sendKey(K.ShiftL, 'ShiftLeft', false);
    this.rfb.sendKey(0xffe1 + 1, 'ShiftRight', false);
    const keysym = (ch) => {
      if (ch === '\n') return 0xff0d; // Return
      if (ch === '\t') return 0xff09; // Tab
      const c = ch.codePointAt(0);
      return c < 0x100 ? c : 0x01000000 + c;
    };
    const chars = [...text.slice(0, 50000)];
    this.typing = true;
    for (let i = 0; i < chars.length && this.rfb; i++) {
      this.rfb.sendKey(keysym(chars[i]), null);
      if (i % 150 === 149) await new Promise((r) => setTimeout(r, 15)); // sin saturar al servidor
    }
    this.typing = false;
    toast(tn(chars.length, '{0} carácter escrito', '{0} caracteres escritos'));
  },

  async sendClipboard() {
    if (!this.rfb) return;
    let text = '';
    try { text = await navigator.clipboard.readText(); } catch { /* sin permiso */ }
    const v = await askText({ title: _t('Enviar al portapapeles del servidor'), label: _t('Luego pégalo en el escritorio remoto (Ctrl+V).'), value: text, ok: _t('Enviar') });
    if (v === null) return;
    this.rfb.clipboardPasteFrom(v);
    toast(_t('Texto enviado al servidor'));
  },
};
