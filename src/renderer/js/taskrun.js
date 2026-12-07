/* Ventana con la salida en vivo de una tarea larga en un servidor (compose pull/up, limpieza de Docker…). */
const TaskRun = {
  runs: {}, // runId -> { pre, done }
  inited: false,
  init() {
    if (this.inited) return;
    this.inited = true;
    api.snippets.onData((runId, _id, chunk) => {
      const r = this.runs[runId];
      if (!r) return;
      const stick = r.pre.scrollTop + r.pre.clientHeight >= r.pre.scrollHeight - 8;
      r.pre.textContent += stripAnsi(chunk);
      if (stick) r.pre.scrollTop = r.pre.scrollHeight;
    });
    api.snippets.onEnd((runId, id, info) => { const r = this.runs[runId]; if (r) r.done(info); });
  },

  // Devuelve una promesa con { ok, code, error }
  open({ id, title, command, sudo = false, okText }) {
    this.init();
    return new Promise((resolve) => {
      const dlg = h('dialog', { class: 'small-dialog task-dialog' });
      const pre = h('pre', { class: 'mono task-out' });
      const state = h('span', { class: 'chip muted' }, h('span', { class: 'sn-spin' }), _t('Ejecutando…'));
      const closeBtn = h('button', { type: 'button', class: 'btn', onclick: () => { if (runId && !finished) api.snippets.cancel(runId); else finish(); } }, _t('Cancelar'));
      let runId = null;
      let finished = false;
      let result = { ok: false };
      const finish = () => { dlg.close(); dlg.remove(); delete this.runs[runId]; resolve(result); };
      dlg.append(h('div', { class: 'm-head' }, title, h('span', { class: 'spacer' }), state),
        h('div', { class: 'm-body' }, h('div', { class: 'faint mono task-cmd' }, '$ ' + command), pre),
        h('div', { class: 'm-foot' }, h('span', { class: 'spacer' }), closeBtn));
      dlg.addEventListener('cancel', (e) => { e.preventDefault(); if (finished) finish(); });
      document.body.append(dlg);
      dlg.showModal();
      const start = async () => {
        try {
          runId = await api.snippets.run(command, [id], { sudo });
        } catch (e) {
          pre.textContent = e.message;
          finished = true;
          state.replaceChildren(icon('alert'), _t('Error'));
          state.className = 'chip bad';
          closeBtn.textContent = _t('Cerrar');
          return;
        }
        this.runs[runId] = { pre, done: async (info) => {
          if (info.needSudo) {
            if (await Sudo.ask(id)) { delete this.runs[runId]; pre.textContent = ''; return start(); }
          }
          finished = true;
          result = { ok: !info.error && info.code === 0, code: info.code, error: info.error };
          if (info.error) pre.textContent += '\n' + info.error;
          state.replaceChildren(icon(result.ok ? 'check' : 'alert'), result.ok ? (okText || _t('Hecho')) : info.signal ? _t('Cancelado') : _t('Falló (código {0})', info.code ?? '?'));
          state.className = 'chip ' + (result.ok ? 'ok' : 'bad');
          closeBtn.textContent = _t('Cerrar');
          closeBtn.classList.add('primary');
        } };
      };
      start();
    });
  },
};
