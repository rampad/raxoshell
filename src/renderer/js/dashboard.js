/* Pestaña "Resumen" de un servidor. */
const RANGES = [
  ['live', _t('En vivo'), 0],
  ['1h', '1 h', 3600000],
  ['24h', '24 h', 86400000],
  ['7d', _t('7 días'), 7 * 86400000],
];

const DashboardView = {
  id: null,
  el: null,
  range: 'live',
  hist: null,
  histTimer: null,

  mount(root, id) {
    this.id = id;
    const tile = (k) => {
      const t = { big: h('div', { class: 'big' }, '—'), s: h('div', { class: 's' }), bar: bar(0) };
      t.el = h('div', { class: 'tile' }, h('div', { class: 'k' }, k), t.big, t.bar, t.s);
      return t;
    };
    const e = (this.el = {
      cpu: tile('CPU'),
      mem: tile(_t('Memoria')),
      swap: tile('Swap'),
      disk: tile(_t('Disco (/)')),
      load: tile(_t('Carga (1 / 5 / 15 min)')),
      net: tile(_t('Red')),
      cpuChart: h('canvas', { class: 'chart' }),
      netChart: h('canvas', { class: 'chart' }),
      disks: h('tbody'),
      procs: h('tbody'),
      info: h('div', { class: 'muted' }),
      waiting: h('div', { class: 'empty' }),
      rangeSeg: h('div', { class: 'seg' }),
      cpuTitle: h('h3', {}),
      netTitle: h('h3', {}),
      diskLegend: h('span', {}, h('i', { style: { background: 'var(--disk)' } }), _t('Disco')),
    });
    e.load.bar.remove();
    e.load.big.classList.add('mid');
    e.net.bar.remove();

    root.append(
      h('div', { class: 'pad' },
        e.waiting,
        h('div', { class: 'tiles' }, e.cpu.el, e.mem.el, e.swap.el, e.disk.el, e.load.el, e.net.el),
        h('div', { class: 'chart-head' }, h('span', { class: 'muted' }, _t('Gráficas')), e.rangeSeg),
        h('div', { class: 'two' },
          h('div', { class: 'card chart-card' },
            e.cpuTitle,
            h('div', { class: 'legend' },
              h('span', {}, h('i', { style: { background: 'var(--cpu)' } }), 'CPU'),
              h('span', {}, h('i', { style: { background: 'var(--ram)' } }), 'RAM'),
              e.diskLegend),
            e.cpuChart),
          h('div', { class: 'card chart-card' },
            e.netTitle,
            h('div', { class: 'legend' },
              h('span', {}, h('i', { style: { background: 'var(--net-rx)' } }), _t('Entrada')),
              h('span', {}, h('i', { style: { background: 'var(--net-tx)' } }), _t('Salida'))),
            e.netChart)),
        h('div', { class: 'two' },
          h('div', { class: 'card' },
            h('h3', {}, _t('Discos')),
            h('table', { class: 'data' },
              h('thead', {}, h('tr', {}, h('th', {}, _t('Montaje')), h('th', {}, _t('Uso')), h('th', { class: 'num' }, _t('Usado')), h('th', { class: 'num' }, _t('Libre')), h('th', { class: 'num' }, 'Total'))),
              e.disks)),
          h('div', { class: 'card' },
            h('h3', {}, _t('Procesos con más CPU')),
            h('table', { class: 'data' },
              h('thead', {}, h('tr', {}, h('th', {}, 'PID'), h('th', {}, _t('Usuario')), h('th', {}, _t('Comando')), h('th', { class: 'num' }, 'CPU'), h('th', { class: 'num' }, 'MEM'))),
              e.procs))),
        e.info)
    );
    this.setRange(this.range);
    this.update(id);
  },

  setRange(key) {
    const e = this.el;
    this.range = key;
    this.hist = null;
    clearInterval(this.histTimer);
    e.rangeSeg.replaceChildren(...RANGES.map(([k, label]) =>
      h('button', { class: 'seg-btn' + (k === key ? ' on' : ''), onclick: () => this.setRange(k) }, label)));
    const label = key === 'live' ? _t('últimos 6 min') : RANGES.find((r) => r[0] === key)[1];
    e.cpuTitle.textContent = _t('CPU y memoria · {0}', label);
    e.netTitle.textContent = _t('Red · {0}', label);
    e.diskLegend.style.display = key === 'live' ? 'none' : '';
    if (key === 'live') {
      this.drawLive();
      return;
    }
    this.loadHistory();
    this.histTimer = setInterval(() => this.loadHistory(), 60000);
  },

  async loadHistory() {
    const id = this.id;
    const r = RANGES.find((x) => x[0] === this.range);
    if (!id || !r || !r[2]) return;
    try {
      const data = await api.history.get(id, r[2]);
      if (id !== this.id || this.range !== r[0]) return;
      this.hist = data;
      this.drawHistory();
    } catch (err) {
      toast(err.message, true);
    }
  },

  drawLive() {
    const e = this.el;
    const hist = State.history[this.id] || [];
    const times = hist.map((x) => x.t);
    drawChart(e.cpuChart, [
      { name: 'CPU', values: hist.map((x) => x.cpu), color: cssVar('--cpu'), fill: true },
      { name: 'RAM', values: hist.map((x) => x.mem), color: cssVar('--ram'), fill: true },
    ], { max: 100, grid: true, label: (v) => `${v.toFixed(0)}%`, length: State.HISTORY_LEN, times, fmt: (v) => `${v.toFixed(1)}%` });
    drawChart(e.netChart, [
      { name: _t('Entrada'), values: hist.map((x) => x.rx), color: cssVar('--net-rx'), fill: true },
      { name: _t('Salida'), values: hist.map((x) => x.tx), color: cssVar('--net-tx'), fill: true },
    ], { grid: true, label: (v) => fmtRate(v), length: State.HISTORY_LEN, times, fmt: fmtRate });
  },

  drawHistory() {
    const e = this.el;
    const r = RANGES.find((x) => x[0] === this.range);
    const { bucket, since, rows } = this.hist;
    // Rejilla completa del rango, con huecos (null) donde no hubo datos.
    const start = Math.ceil(since / bucket) * bucket;
    const byT = new Map(rows.map((x) => [x.t, x]));
    const times = [];
    for (let t = start; t <= Date.now(); t += bucket) times.push(t);
    const col = (k) => times.map((t) => (byT.has(t) ? byT.get(t)[k] : null));
    const timeFmt = r[0] === '7d'
      ? (t) => new Date(t).toLocaleString(locale(), { weekday: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
      : (t) => new Date(t).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
    const opts = { grid: true, length: times.length, times, timeFmt };
    drawChart(e.cpuChart, [
      { name: 'CPU', values: col('cpu'), color: cssVar('--cpu'), fill: true },
      { name: 'RAM', values: col('mem'), color: cssVar('--ram') },
      { name: _t('Disco'), values: col('disk'), color: cssVar('--disk') },
    ], { ...opts, max: 100, label: (v) => `${v.toFixed(0)}%`, fmt: (v) => `${v.toFixed(1)}%` });
    drawChart(e.netChart, [
      { name: _t('Entrada'), values: col('rx'), color: cssVar('--net-rx'), fill: true },
      { name: _t('Salida'), values: col('tx'), color: cssVar('--net-tx'), fill: true },
    ], { ...opts, label: (v) => fmtRate(v), fmt: fmtRate });
    if (!rows.length) toast(_t('Todavía no hay historial para este rango: se guarda mientras RaxoShell está abierta.'));
  },

  update(id) {
    if (id !== this.id || !this.el) return;
    const e = this.el;
    const st = State.stats[id];
    const status = State.status[id] || { state: 'connecting' };
    if (!st) {
      e.waiting.style.display = '';
      e.waiting.textContent = status.state === 'error' ? status.message
        : status.state === 'paused' ? _t('Desconectado. Pulsa «Conectar» para volver a vigilar este servidor.') : _t('Esperando datos del servidor…');
      e.waiting.className = status.state === 'error' ? 'empty err' : 'empty';
      return;
    }
    e.waiting.style.display = status.state === 'error' ? '' : 'none';
    if (status.state === 'error') e.waiting.textContent = status.message;

    e.cpu.big.textContent = fmtPct(st.cpu);
    setBar(e.cpu.bar, st.cpu);
    e.cpu.s.textContent = _t('{0} núcleos', st.cores);

    const memPct = (st.mem.used / st.mem.total) * 100;
    e.mem.big.textContent = fmtPct(memPct);
    setBar(e.mem.bar, memPct);
    e.mem.s.textContent = _t('{0} de {1}', fmtBytes(st.mem.used), fmtBytes(st.mem.total));

    const swapPct = st.swap.total ? (st.swap.used / st.swap.total) * 100 : 0;
    e.swap.big.textContent = st.swap.total ? fmtPct(swapPct) : _t('Sin swap');
    setBar(e.swap.bar, swapPct);
    e.swap.s.textContent = st.swap.total ? _t('{0} de {1}', fmtBytes(st.swap.used), fmtBytes(st.swap.total)) : '';

    const d = rootDisk(st);
    if (d) {
      const p = (d.used / d.size) * 100;
      e.disk.big.textContent = fmtPct(p);
      setBar(e.disk.bar, p);
      e.disk.s.textContent = _t('{0} libres de {1}', fmtBytes(d.avail), fmtBytes(d.size));
      e.disk.el.querySelector('.k').textContent = d.mount === '/' ? _t('Disco (/)') : _t('Disco ({0})', d.mount);
    }

    if (st.load) {
      e.load.big.textContent = st.load.map((x) => x.toFixed(2)).join(' / ');
      e.load.s.textContent = _t('{0}% de la capacidad', ((st.load[0] / st.cores) * 100).toFixed(0));
    } else { // Windows no tiene «load average»: se muestran los núcleos
      e.load.el.querySelector('.k').textContent = _t('Procesador');
      e.load.big.textContent = tn(st.cores, '{0} núcleo', '{0} núcleos');
      e.load.s.textContent = _t('Windows no mide la carga media');
    }

    e.net.big.textContent = `↓ ${fmtRate(st.net.rxRate)}`;
    e.net.s.textContent = `↑ ${fmtRate(st.net.txRate)}`;

    if (this.range === 'live') this.drawLive();

    e.disks.replaceChildren(...st.disks.map((x) => {
      const p = (x.used / x.size) * 100;
      return h('tr', {},
        h('td', { title: x.fs }, x.mount),
        h('td', {}, bar(p)),
        h('td', { class: 'num' }, fmtBytes(x.used)),
        h('td', { class: 'num' }, fmtBytes(x.avail)),
        h('td', { class: 'num' }, fmtBytes(x.size)));
    }));

    e.procs.replaceChildren(...st.processes.map((p) =>
      h('tr', {},
        h('td', { class: 'mono' }, p.pid),
        h('td', {}, p.user),
        h('td', { class: 'mono' }, p.cmd),
        h('td', { class: 'num' }, `${p.cpu.toFixed(1)}%`),
        h('td', { class: 'num' }, `${p.mem.toFixed(1)}%`))));

    e.info.textContent = _t('{0} · {1} · activo {2}', st.hostname, st.os, fmtUptime(st.uptime));
  },

  unmount() {
    clearInterval(this.histTimer);
    this.el = null;
    this.id = null;
  },
};
