/* Atajos de teclado personalizables (Ajustes → Atajos de teclado).
   Una combinación se guarda como «Ctrl+Alt+Shift+Meta+<code>» con el código físico de la tecla (KeyK, Digit1,
   BracketLeft…), así funciona igual con cualquier distribución de teclado. Los grupos de números (pestañas,
   perfiles) guardan solo los modificadores: «Alt+Meta» = ⌥⌘1…9. '' = desactivado. */
const SHORTCUT_DEFS = [
  { group: _t('General'), id: 'palette', def: 'Meta+KeyK', win: 'Ctrl+Shift+KeyK', label: _t('Buscar servidores, pestañas y acciones') },
  { group: _t('General'), id: 'settings', def: 'Meta+Comma', win: 'Ctrl+Comma', label: _t('Ajustes'), fixed: true },
  { group: _t('General'), id: 'overview', def: 'Meta+Digit0', win: 'Ctrl+Digit0', label: _t('Vista general') },
  { group: _t('General'), id: 'serverTabs', def: 'Meta', win: 'Ctrl', digits: true, label: _t('Pestañas del servidor (Resumen, Terminal, Archivos…)') },
  { group: _t('General'), id: 'profiles', def: 'Alt+Meta', win: 'Ctrl+Shift', digits: true, label: _t('Cambiar de perfil') },
  { group: _t('General'), id: 'lockProfile', def: 'Shift+Meta+KeyL', win: 'Ctrl+Shift+KeyL', label: _t('Bloquear el perfil (si tiene PIN)') },
  { group: _t('Terminal'), id: 'newTerminal', def: 'Meta+KeyT', win: 'Ctrl+Shift+KeyT', label: _t('Nueva terminal') },
  { group: _t('Terminal'), id: 'newTermWindow', def: 'Shift+Meta+KeyN', win: 'Ctrl+Shift+KeyN', label: _t('Nueva ventana de terminales') },
  { group: _t('Terminal'), id: 'prevTerminal', def: 'Shift+Meta+BracketLeft', win: 'Ctrl+Shift+Tab', label: _t('Terminal anterior') },
  { group: _t('Terminal'), id: 'nextTerminal', def: 'Shift+Meta+BracketRight', win: 'Ctrl+Tab', label: _t('Terminal siguiente') },
  { group: _t('Terminal'), id: 'filesTerminal', def: 'Ctrl+Backquote', label: _t('Terminal integrada en Archivos') },
  { group: _t('Archivos'), id: 'filesSearch', def: 'Shift+Meta+KeyF', win: 'Ctrl+Shift+KeyF', label: _t('Buscar archivos en la carpeta') },
  { group: _t('Archivos'), id: 'filesPath', def: 'Meta+KeyL', win: 'Alt+KeyD', label: _t('Escribir una ruta') },
  { group: _t('Archivos'), id: 'filesHidden', def: 'Shift+Meta+Period', win: 'Ctrl+Shift+Period', label: _t('Mostrar u ocultar archivos ocultos') },
  { group: _t('Archivos'), id: 'filesDelete', def: 'Meta+Backspace', win: 'Delete', label: _t('Borrar el elemento seleccionado') },
  { group: _t('Editor, SQL y logs'), id: 'find', def: 'Meta+KeyF', win: 'Ctrl+KeyF', label: _t('Buscar (editor, logs)') },
  { group: _t('Editor, SQL y logs'), id: 'findNext', def: 'Meta+KeyG', win: 'F3', label: _t('Siguiente resultado') },
  { group: _t('Editor, SQL y logs'), id: 'findPrev', def: 'Shift+Meta+KeyG', win: 'Shift+F3', label: _t('Resultado anterior') },
  { group: _t('Editor, SQL y logs'), id: 'save', def: 'Meta+KeyS', win: 'Ctrl+KeyS', label: _t('Guardar (archivo, cambios en una tabla)') },
  { group: _t('Editor, SQL y logs'), id: 'runSql', def: 'Meta+Enter', win: 'Ctrl+Enter', label: _t('Ejecutar consulta SQL') },
];

// Combinaciones del sistema que no se pueden usar (macOS o Windows)
const RESERVED = !IS_MAC ? {
  'Ctrl+KeyC': _t('Copiar'), 'Ctrl+KeyV': _t('Pegar'), 'Ctrl+KeyX': _t('Cortar'), 'Ctrl+KeyA': _t('Seleccionar todo'),
  'Ctrl+KeyZ': _t('Deshacer'), 'Ctrl+KeyY': _t('Rehacer'), 'Alt+F4': _t('Cerrar ventana'), 'Alt+Tab': _t('Cambiar de app'),
  'Ctrl+Comma': _t('Ajustes'), 'Ctrl+Shift+KeyC': _t('Copiar en la terminal'), 'Ctrl+Shift+KeyV': _t('Pegar en la terminal'),
  'Ctrl+Alt+Delete': 'Windows', 'Shift+F10': _t('Menú contextual'),
} : {
  'Meta+KeyQ': _t('Salir'), 'Meta+KeyW': _t('Cerrar ventana'), 'Meta+KeyH': _t('Ocultar'), 'Alt+Meta+KeyH': _t('Ocultar las demás'),
  'Meta+KeyM': _t('Minimizar'), 'Meta+KeyC': _t('Copiar'), 'Meta+KeyV': _t('Pegar'), 'Meta+KeyX': _t('Cortar'),
  'Meta+KeyA': _t('Seleccionar todo'), 'Meta+KeyZ': _t('Deshacer'), 'Shift+Meta+KeyZ': _t('Rehacer'), 'Meta+Comma': _t('Ajustes'),
  'Meta+Tab': _t('Cambiar de app'), 'Meta+Space': 'Spotlight', 'Ctrl+Meta+KeyQ': _t('Bloquear pantalla'),
  'Ctrl+Meta+KeyF': _t('Pantalla completa'), 'Meta+Backquote': _t('Cambiar de ventana'),
};

const KEY_NAMES = {
  Enter: '↵', Backspace: '⌫', Delete: '⌦', Escape: '⎋', Tab: '⇥', Space: _t('Espacio'),
  ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Home: '↖', End: '↘', PageUp: '⇞', PageDown: '⇟',
  Comma: ',', Period: '.', Slash: '/', Semicolon: ';', Quote: "'", BracketLeft: '[', BracketRight: ']',
  Backslash: '\\', Backquote: '`', Minus: '-', Equal: '=', IntlBackslash: '<',
};
const MOD_ORDER = ['Ctrl', 'Alt', 'Shift', 'Meta'];
const MOD_SYM = { Ctrl: '⌃', Alt: '⌥', Shift: '⇧', Meta: '⌘' };

const Keys = {
  layout: null, // etiquetas de la distribución de teclado del Mac (ç, º…)

  init() {
    navigator.keyboard?.getLayoutMap?.().then((m) => { this.layout = m; }).catch(() => {});
  },

  def(id) { return SHORTCUT_DEFS.find((d) => d.id === id); },
  // El atajo por defecto en esta plataforma (en Windows, el de la columna «win»)
  defaultOf(d) { return IS_MAC ? d.def : (d.win ?? d.def); },
  get(id) {
    const d = this.def(id);
    if (!d) return '';
    const def = this.defaultOf(d);
    if (d.fixed) return def;
    const v = State.appSettings?.shortcuts?.[id];
    return typeof v === 'string' ? v : def;
  },

  mods(e) {
    return MOD_ORDER.filter((m) => (m === 'Ctrl' ? e.ctrlKey : m === 'Alt' ? e.altKey : m === 'Shift' ? e.shiftKey : e.metaKey));
  },
  fromEvent(e) { return [...this.mods(e), e.code].join('+'); },

  // ¿La tecla pulsada es el atajo «id»?
  is(e, id) {
    const c = this.get(id);
    return !!c && !this.def(id).digits && this.fromEvent(e) === c;
  },
  // Grupos de números: devuelve 1…9 si coincide (o 0)
  digit(e, id) {
    const c = this.get(id);
    const n = /^Digit([1-9])$/.exec(e.code)?.[1];
    return c && n && this.mods(e).join('+') === c ? Number(n) : 0;
  },

  // ¿Es algún atajo de la app? (la terminal no debe recibirlo: en Windows Ctrl+Mayús+T mandaría ^T)
  isAny(e) {
    return SHORTCUT_DEFS.some((d) => (d.digits ? this.digit(e, d.id) : this.is(e, d.id)));
  },

  keyLabel(code) {
    if (!code) return '';
    if (/^Key[A-Z]$/.test(code)) return (this.layout?.get(code) || code.slice(3)).toUpperCase();
    if (/^Digit\d$/.test(code)) return code.slice(5);
    if (/^F\d{1,2}$/.test(code)) return code;
    if (KEY_NAMES[code] && !/^(Comma|Period|Slash|Semicolon|Quote|Bracket|Backslash|Backquote|Minus|Equal|IntlBackslash)/.test(code)) return KEY_NAMES[code];
    return this.layout?.get(code) || KEY_NAMES[code] || code;
  },
  // Texto para mostrar: «⇧⌘L», «⌥⌘1…9»
  format(combo, digits = false) {
    if (!combo) return '';
    const parts = combo.split('+');
    if (!IS_MAC) {
      // Windows: «Ctrl+Mayús+K», «Ctrl+1…9»
      const names = { Ctrl: 'Ctrl', Alt: 'Alt', Shift: _t('Mayús'), Meta: 'Win' };
      const m = parts.filter((p) => MOD_SYM[p]).map((p) => names[p]);
      if (digits) return [...m, '1…9'].join('+');
      const k = parts.find((p) => !MOD_SYM[p]);
      const WIN_KEYS = { Enter: 'Enter', Backspace: _t('Retroceso'), Delete: _t('Supr'), Escape: 'Esc', Tab: 'Tab', Home: _t('Inicio'), End: _t('Fin'), PageUp: _t('RePág'), PageDown: _t('AvPág') };
      return [...m, WIN_KEYS[k] || this.keyLabel(k)].join('+');
    }
    const mods = parts.filter((p) => MOD_SYM[p]).map((p) => MOD_SYM[p]).join('');
    if (digits) return `${mods}1…${mods}9`;
    return mods + this.keyLabel(parts.find((p) => !MOD_SYM[p]));
  },
  label(id, n) {
    const d = this.def(id);
    const c = this.get(id);
    if (!c) return '';
    if (d?.digits) return n ? `${this.format(c + '+Digit' + n)}` : this.format(c, true);
    return this.format(c);
  },

  // Comprueba una combinación nueva. Devuelve { error } o { conflict: def } o {}.
  check(id, combo) {
    const d = this.def(id);
    if (!combo) return {};
    const parts = combo.split('+');
    const key = d.digits ? 'Digit1' : parts.find((p) => !MOD_SYM[p]);
    const mods = parts.filter((p) => MOD_SYM[p]);
    if (!/^F\d{1,2}$/.test(key) && !mods.some((m) => m !== 'Shift')) return { error: IS_MAC ? _t('Usa al menos ⌘, ⌥ o ⌃ (las teclas solas se necesitan para escribir).') : _t('Usa al menos Ctrl o Alt (las teclas solas se necesitan para escribir).') };
    if (mods.length === 1 && mods[0] === 'Ctrl' && /^Key[A-Z]$/.test(key)) return { error: IS_MAC ? _t('⌃ + letra la usa la terminal (⌃C, ⌃D, ⌃R…). Añade ⌘ u ⌥.') : _t('Ctrl + letra la usa la terminal (Ctrl+C, Ctrl+D, Ctrl+R…). Añade Mayús o Alt.') };
    const full = d.digits ? `${combo}+Digit1` : combo;
    if (RESERVED[full]) return { error: IS_MAC ? _t('{0} es de macOS ({1}).', this.format(full), RESERVED[full]) : _t('{0} está reservado ({1}).', this.format(full), RESERVED[full]) };
    for (const o of SHORTCUT_DEFS) {
      if (o.id === id) continue;
      const oc = this.get(o.id);
      if (!oc) continue;
      const same = o.digits
        ? (d.digits ? oc === combo : new RegExp(`^${oc.replace(/\+/g, '\\+')}\\+Digit[1-9]$`).test(combo))
        : (d.digits ? new RegExp(`^${combo.replace(/\+/g, '\\+')}\\+Digit[1-9]$`).test(oc) : oc === combo);
      if (same) return { conflict: o };
    }
    return {};
  },

  // Ajustes → Atajos de teclado
  settingsSection(section, save) {
    const wrap = h('div', { class: 'sc-list' });
    const cur = () => ({ ...(State.appSettings?.shortcuts || {}) });
    const store = async (map) => { await save({ shortcuts: map }); render(); };
    let recording = null;
    const stopRec = () => {
      if (!recording) return;
      window.removeEventListener('keydown', recording.fn, true);
      recording = null;
    };
    this.stopRecording = stopRec; // al salir de Ajustes a mitad de una grabación
    const record = (d, btn, msg) => {
      stopRec();
      btn.classList.add('rec');
      btn.textContent = d.digits ? _t('Pulsa modificadores + un número…') : _t('Pulsa la combinación…');
      msg.textContent = _t('Esc cancela · ⌫ lo desactiva');
      msg.className = 'sc-msg';
      const fn = async (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (['Meta', 'Shift', 'Alt', 'Control', 'CapsLock', 'Fn'].includes(e.key)) return;
        if (e.key === 'Escape' && !this.mods(e).length) { stopRec(); render(); return; }
        let combo;
        if ((e.code === 'Backspace' || e.code === 'Delete') && !this.mods(e).length) combo = '';
        else if (d.digits) {
          if (!/^Digit\d$/.test(e.code)) { msg.textContent = _t('Pulsa los modificadores junto con un número (por ejemplo ⌃1).'); msg.className = 'sc-msg err'; return; }
          combo = this.mods(e).join('+');
        } else combo = this.fromEvent(e);
        const r = this.check(d.id, combo);
        if (r.error) { msg.textContent = r.error; msg.className = 'sc-msg err'; return; }
        stopRec();
        const map = cur();
        if (r.conflict) {
          if (!confirm(_t('{0} ya es «{1}». ¿Quitárselo y usarlo para «{2}»?', d.digits ? this.format(combo, true) : this.format(combo), r.conflict.label, d.label))) { render(); return; }
          map[r.conflict.id] = '';
        }
        map[d.id] = combo;
        await store(map);
      };
      recording = { fn };
      window.addEventListener('keydown', fn, true);
    };
    const render = () => {
      stopRec();
      const groups = [...new Set(SHORTCUT_DEFS.map((d) => d.group))];
      wrap.replaceChildren(...groups.map((g) => h('div', { class: 'sc-group' },
        h('div', { class: 'sc-gtitle' }, g),
        ...SHORTCUT_DEFS.filter((d) => d.group === g).map((d) => {
          const c = this.get(d.id);
          const changed = !d.fixed && c !== this.defaultOf(d);
          const msg = h('span', { class: 'sc-msg' });
          const btn = h('button', { class: 'sc-key' + (c ? '' : ' off'), disabled: !!d.fixed, title: d.fixed ? _t('Atajo estándar de macOS') : _t('Clic para cambiarlo'),
            onclick: () => record(d, btn, msg) }, c ? (d.digits ? this.format(c, true) : this.format(c)) : _t('Desactivado'));
          return h('div', { class: 'sc-row' },
            h('span', { class: 'sc-label' }, d.label, msg),
            changed ? h('button', { class: 'btn icon small ghost', title: _t('Volver a {0}', d.digits ? this.format(this.defaultOf(d), true) : this.format(this.defaultOf(d))),
              onclick: () => { const map = cur(); delete map[d.id]; store(map); } }, icon('refresh')) : null,
            btn);
        }))));
    };
    render();
    const anyChanged = () => Object.keys(cur()).length > 0;
    const sec = section(_t('Atajos de teclado'),
      h('div', { class: 'set-row set-col' }, wrap),
      h('div', { class: 'set-row' },
        h('div', { class: 'set-label' }, h('div', {}, _t('Restablecer')), h('div', { class: 'set-hint' }, _t('Vuelve a los atajos de fábrica.'))),
        h('div', { class: 'set-control' }, h('button', { class: 'btn', onclick: async () => {
          if (!anyChanged()) return toast(_t('Ya están los atajos de fábrica'));
          if (confirm(_t('¿Volver a los atajos de fábrica?'))) store({});
        } }, icon('refresh'), _t('Restablecer todos')))));
    sec.id = 'set-shortcuts';
    return sec;
  },
};
Keys.init();
