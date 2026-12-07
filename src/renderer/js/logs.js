/* Panel de logs en vivo (journalctl / docker logs) con filtro, pausa y colores. */
const LogBus = {
  handlers: {},
  init() {
    api.logs.onData((logId, data) => this.handlers[logId]?.data(data));
    api.logs.onEnd((logId) => this.handlers[logId]?.end());
  },
};

const MAX_LINES = 5000;

function createLogPanel({ id, kind, target, title, onClose }) {
  const st = { lines: [], partial: '', paused: false, logId: null, ended: false, pendingRender: false };
  const out = h('div', { class: 'log-out selectable' });
  const filter = h('input', { type: 'text', placeholder: _t('Filtrar…'), class: 'log-filter', oninput: () => renderAll() });
  const live = h('span', { class: 'log-live' }, h('span', { class: 'dot connecting' }), _t('Conectando…'));
  const pauseBtn = h('button', { class: 'btn small', onclick: () => {
    st.paused = !st.paused;
    pauseBtn.replaceChildren(icon(st.paused ? 'play' : 'pause'), st.paused ? _t('Reanudar') : _t('Pausar'));
    if (!st.paused) renderAll();
  } }, icon('pause'), _t('Pausar'));

  const el = h('div', { class: 'log-panel' },
    h('div', { class: 'log-bar' },
      h('span', { class: 'log-title' }, icon('logs'), title),
      live,
      h('span', { class: 'spacer' }),
      filter,
      pauseBtn,
      h('button', { class: 'btn small icon', title: _t('Abrir en el hub de Logs (para verlo junto a otros logs)'), onclick: () => {
        App.go({ view: 'logs' });
        LogHub.add([{ serverId: id, kind, target }]);
      } }, icon('layout4')),
      h('button', { class: 'btn small icon', title: _t('Limpiar'), onclick: () => { st.lines = []; out.replaceChildren(); } }, icon('eraser')),
      h('button', { class: 'btn small icon ghost', title: _t('Cerrar'), onclick: () => { destroy(); onClose && onClose(); } }, icon('x'))),
    out);

  const cls = (l) => /\b(error|err|fail(ed|ure)?|fatal|panic|exception|crit(ical)?|emerg)\b/i.test(l) ? 'e'
    : /\bwarn(ing)?\b/i.test(l) ? 'w' : '';
  const matches = (l) => {
    const f = filter.value.trim().toLowerCase();
    return !f || l.toLowerCase().includes(f);
  };
  const lineEl = (l) => h('div', { class: cls(l) }, l || ' ');

  function atBottom() {
    return out.scrollHeight - out.scrollTop - out.clientHeight < 40;
  }

  function renderAll() {
    const stick = true;
    out.replaceChildren(...st.lines.filter(matches).slice(-2000).map(lineEl));
    if (stick) out.scrollTop = out.scrollHeight;
  }

  function append(newLines) {
    if (st.paused) return;
    const stick = atBottom();
    const frag = document.createDocumentFragment();
    for (const l of newLines) if (matches(l)) frag.append(lineEl(l));
    out.append(frag);
    while (out.childElementCount > 2000) out.firstChild.remove();
    if (stick) out.scrollTop = out.scrollHeight;
  }

  const handler = {
    data(chunk) {
      const text = st.partial + chunk.replace(/\r/g, '');
      const parts = text.split('\n');
      st.partial = parts.pop();
      st.lines.push(...parts);
      if (st.lines.length > MAX_LINES) st.lines.splice(0, st.lines.length - MAX_LINES);
      append(parts);
    },
    end() {
      st.ended = true;
      if (st.partial) handler.data('\n');
      live.replaceChildren(h('span', { class: 'dot offline' }), _t('Terminado'));
      delete LogBus.handlers[st.logId];
    },
  };

  const notice = h('div', { class: 'log-notice', style: { display: 'none' } });
  out.before(notice);

  async function start(limited) {
    let r;
    try {
      r = await Sudo.run(id, () => api.logs.start(id, kind, target, { limited }));
    } catch (err) {
      // canceló la contraseña: abrir la vista limitada y explicar qué falta
      if (err.code === 'CANCELLED' && !limited && kind !== 'docker') return start(true);
      throw err;
    }
    if (st.destroyed) { api.logs.stop(r.logId); return; }
    st.logId = r.logId;
    st.ended = false;
    LogBus.handlers[st.logId] = handler;
    live.replaceChildren(h('span', { class: 'dot online' }), _t('En vivo'));
    notice.style.display = r.limited ? '' : 'none';
    if (r.limited) {
      notice.replaceChildren(icon('lock'),
        h('span', null, _t('Vista limitada: sin sudo solo ves los mensajes de tu usuario, no los de los servicios del sistema.')),
        h('button', { class: 'btn small primary', onclick: restartWithSudo }, _t('Ver con sudo')));
    }
  }

  async function restartWithSudo() {
    if (!(await Sudo.ask(id))) return;
    if (st.logId) { api.logs.stop(st.logId); delete LogBus.handlers[st.logId]; st.logId = null; }
    st.lines = []; st.partial = ''; out.replaceChildren();
    live.replaceChildren(h('span', { class: 'dot connecting' }), _t('Conectando…'));
    run(false);
  }

  function run(limited) {
    start(limited).catch((err) => {
      live.replaceChildren(h('span', { class: 'dot error' }), _t('Error'));
      out.append(h('div', { class: 'e' }, err.message));
    });
  }
  run(false);

  function destroy() {
    st.destroyed = true;
    if (st.logId) {
      api.logs.stop(st.logId);
      delete LogBus.handlers[st.logId];
    }
    el.remove();
  }

  return { el, destroy };
}
