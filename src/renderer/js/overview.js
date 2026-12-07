/* Vista general: resumen de la flota + tarjetas o tabla por servidor. */
function fullestDisk(st) {
  if (!st || !st.disks.length) return null;
  return st.disks.reduce((a, b) => (b.used / b.size > a.used / a.size ? b : a));
}

// Rejilla temporal para datos de historial (huecos = null).
function histGrid(data) {
  const { bucket, since, rows } = data;
  const start = Math.ceil(since / bucket) * bucket;
  const byT = new Map(rows.map((x) => [x.t, x]));
  const times = [];
  for (let t = start; t <= Date.now(); t += bucket) times.push(t);
  return { times, col: (k) => times.map((t) => (byT.has(t) ? byT.get(t)[k] : null)) };
}

// Chips de estado: Docker, servicios, actualizaciones, reinicio.
function statusChips(id, compact = false) {
  const ex = State.extras[id] || {};
  const sum = ex.summary;
  const upd = ex.updates;
  const out = { docker: null, services: null, updates: null, reboot: null };
  const chip = (cls, ic, text, title, tab) => h('span', {
    class: 'chip ' + cls, title: title || '',
    onclick: tab ? (e) => { e.stopPropagation(); App.go({ view: 'server', id, tab }); } : null,
  }, icon(ic), text);
  const recheck = (el) => {
    el.classList.add('clickable');
    el.title += _t(' · Clic para comprobar ahora');
    el.onclick = async (e) => {
      e.stopPropagation();
      el.classList.add('checking');
      toast(_t('Comprobando actualizaciones…'));
      try { await api.servers.checkUpdates(id); } catch (err) { toast(err.message, true); }
    };
    return el;
  };

  if (!sum) {
    out.services = chip('muted', 'services', _t('Comprobando…'));
  } else {
    const d = sum.docker;
    if (d.installed && !d.perm) {
      out.docker = chip('muted', 'box', compact ? _t('Sin permiso') : _t('Docker: sin permiso'),
        _t('Abre la pestaña Docker para dar la contraseña de sudo, o añade tu usuario al grupo docker'), 'docker');
    } else if (d.installed) {
      const bad = d.problems.length;
      out.docker = chip(bad ? 'bad' : 'ok', 'box', compact ? `${d.running}/${d.total}` : _t('Docker {0}/{1}', d.running, d.total),
        bad ? _t('Con problemas: ') + d.problems.map((p) => `${p.name} (${p.state})`).join(', ') : _t('{0} en ejecución de {1}', d.running, d.total), 'docker');
    } else if (!compact) {
      out.docker = chip('muted', 'box', _t('Sin Docker'));
    }
    const nf = sum.failed.length;
    out.services = chip(nf ? 'bad' : 'ok', 'services',
      nf ? (compact ? _t('{0} con fallos', nf) : tn(nf, _t('{0} servicio con fallos'), _t('{0} servicios con fallos'))) : (compact ? 'OK' : _t('Servicios OK')),
      nf ? sum.failed.map((u) => u.replace(/\.service$/, '')).join(', ') : _t('Ningún servicio systemd en estado failed'), 'servicios');
    if (sum.reboot) out.reboot = chip('warn', 'refresh', _t('Requiere reinicio'), _t('Existe /var/run/reboot-required'));
  }
  if (!upd) {
    out.updates = chip('muted', 'download', compact ? _t('Comprobando…') : _t('Actualizaciones…'), _t('Se comprueban al conectar y cada vez que cambian los paquetes'));
  } else if (upd.total > 0) {
    const sec = upd.security > 0;
    out.updates = chip(sec ? 'warn' : 'info', 'download',
      compact ? `${upd.total}${sec ? ` · ${upd.security} seg.` : ''}` : tn(upd.total, '{0} actualización', '{0} actualizaciones') + (sec ? _t(' · {0} de seguridad', upd.security) : ''),
      _t('Paquetes pendientes (apt). Comprobado ') + timeAgo(upd.t));
  } else {
    out.updates = chip('ok', 'download', compact ? _t('Al día') : _t('Sistema al día'), _t('Sin actualizaciones pendientes. Comprobado ') + timeAgo(upd.t));
  }
  if (upd) recheck(out.updates);
  return out;
}

const OverviewView = {
  cards: {},
  rows: {},
  sum: null,
  mode: 'cards',
  histTimer: null,

  mount(root) {
    this.cards = {};
    this.rows = {};
    try { this.mode = localStorage.getItem('overviewMode') || 'cards'; } catch { /* sin storage */ }
    this.size = lsGet('overview.cardSize', 'm'); // tamaño de las tarjetas: s | m | l
    this.sub = h('div', { class: 'sub' });
    this.modeSeg = h('div', { class: 'seg' });
    this.sizeSeg = h('div', { class: 'seg size-seg' });
    root.append(
      h('div', { class: 'header' },
        h('div', {}, h('h1', {}, _t('Vista general')), this.sub),
        h('span', { class: 'spacer' }),
        State.servers.length ? this.sizeSeg : null,
        State.servers.length ? this.modeSeg : null,
        h('button', { class: 'btn primary', onclick: () => ServerForm.open() }, icon('plus'), _t('Añadir servidor')))
    );
    const body = h('div', { class: 'tab-body pad' });
    root.append(body);

    if (!State.servers.length) {
      this.sub.textContent = _t('Sin servidores');
      body.append(
        h('div', { class: 'empty' },
          h('h2', {}, _t('Aún no hay servidores')),
          h('p', {}, _t('Añade tus servidores Ubuntu para ver su estado, abrir terminales y consultar Postgres y Redis.')),
          h('div', { class: 'srv-pick' },
            h('button', { class: 'btn primary', onclick: () => ServerForm.open() }, icon('plus'), _t('Añadir servidor')),
            h('button', { class: 'btn', onclick: () => SshImport.open() }, icon('download'), _t('Importar de ~/.ssh/config…'))))
      );
      return;
    }

    const sumTile = (ic, color, label) => {
      const v = h('div', { class: 'v' }, '—');
      const el = h('div', { class: 'sum' }, h('div', { class: 'ic' }, icon(ic)), h('div', {}, h('div', { class: 'k' }, label), v));
      el.querySelector('.ic').style.setProperty('--c', color);
      return { el, v };
    };
    this.sum = {
      online: sumTile('server', 'var(--ok)', _t('En línea')),
      cpu: sumTile('cpu', 'var(--cpu)', 'CPU media'),
      mem: sumTile('memory', 'var(--ram)', _t('Memoria en uso')),
      alerts: sumTile('alert', 'var(--warn)', _t('Alertas')),
    };
    body.append(h('div', { class: 'summary' }, ...Object.values(this.sum).map((x) => x.el)));
    this.sum.alerts.el.classList.add('clickable');
    this.sum.alerts.el.onclick = () => AlertSettings.open();
    this.alertsBox = h('div', { class: 'alerts-box' });
    body.append(this.alertsBox);

    this.content = h('div');
    body.append(this.content);
    this.renderMode();
    this.renderAlerts();
    this.loadHist();
    this.histTimer = setInterval(() => this.loadHist(), 5 * 60000);
  },

  setSize(z) {
    this.size = z;
    lsSet('overview.cardSize', z);
    this.renderMode();
  },

  setMode(m) {
    this.mode = m;
    try { localStorage.setItem('overviewMode', m); } catch { /* sin storage */ }
    this.renderMode();
  },

  renderMode() {
    this.modeSeg.replaceChildren(
      h('button', { class: 'seg-btn' + (this.mode === 'cards' ? ' on' : ''), onclick: () => this.setMode('cards') }, icon('grid'), _t('Tarjetas')),
      h('button', { class: 'seg-btn' + (this.mode === 'table' ? ' on' : ''), onclick: () => this.setMode('table') }, icon('logs'), _t('Tabla')));
    // Tamaño de las tarjetas (solo en modo tarjetas)
    this.sizeSeg.style.display = this.mode === 'cards' ? '' : 'none';
    this.sizeSeg.replaceChildren(...[['s', 'S', _t('Tarjetas pequeñas: caben más servidores')], ['m', 'M', _t('Tarjetas medianas')], ['l', 'L', _t('Tarjetas grandes: anillos y gráfica más grandes')]].map(([z, l, title]) =>
      h('button', { class: 'seg-btn' + (this.size === z ? ' on' : ''), title, onclick: () => this.setSize(z) }, l)));
    this.cards = {};
    this.rows = {};
    if (this.mode === 'table') {
      const tbody = h('tbody');
      this.content.replaceChildren(h('div', { class: 'card fleet-wrap' },
        h('table', { class: 'data fleet' },
          h('thead', {}, h('tr', {},
            h('th', {}, _t('Servidor')), h('th', {}, 'CPU'), h('th', {}, 'RAM'), h('th', {}, _t('Disco más lleno')),
            h('th', { class: 'num' }, _t('Carga')), h('th', {}, _t('Red')), h('th', {}, 'Docker'), h('th', {}, _t('Servicios')),
            h('th', {}, _t('Actualizaciones')), h('th', {}, _t('Activo')), h('th', {}))),
          tbody)));
      for (const s of State.servers) {
        this.rows[s.id] = h('tr');
        tbody.append(this.rows[s.id]);
      }
    } else {
      const grid = h('div', { class: 'grid-overview size-' + (['s', 'm', 'l'].includes(this.size) ? this.size : 'm') });
      for (const s of State.servers) grid.append(this.buildCard(s));
      this.content.replaceChildren(grid);
    }
    for (const s of State.servers) this.update(s.id);
  },

  async loadHist() {
    for (const s of State.servers) {
      try {
        State.hist24[s.id] = await api.history.get(s.id, 86400000);
        if (this.sum) this.update(s.id);
      } catch { /* sin historial */ }
    }
  },

  buildCard(s) {
    const go = (tab) => (e) => {
      e.stopPropagation();
      App.go({ view: 'server', id: s.id, tab });
    };
    const c = {
      pillText: h('span'),
      meta: h('div', { class: 'meta' }),
      cpu: ring('CPU', 'var(--cpu)'),
      mem: ring('RAM', 'var(--ram)'),
      disk: ring(_t('Disco'), 'var(--disk)'),
      chips: h('div', { class: 'chips' }),
      sparkLabel: h('span'),
      canvas: h('canvas'),
      statsLine: h('div', { class: 'stats-line' }),
      errText: h('div'),
      waiting: h('div', { class: 'waiting' }, _t('Conectando…')),
      paused: h('div', { class: 'errbox paused-box' },
        h('div', {}, _t('Desconectado. RaxoShell no intenta conectarse a este servidor.')),
        h('div', { style: { display: 'flex', gap: '8px', marginTop: '12px' } },
          h('button', { class: 'btn small primary', onclick: (e) => { e.stopPropagation(); ServerPower.connect(s.id); } }, icon('plug'), _t('Conectar')))),
    };
    c.pill = h('span', { class: 'pill' }, h('span', { class: 'dot' }), c.pillText);
    c.live = h('div', {},
      h('div', { class: 'gauges' }, c.cpu.el, c.mem.el, c.disk.el),
      c.chips,
      h('div', { class: 'spark-head' }, c.sparkLabel,
        h('span', { class: 'spark-legend' },
          h('span', {}, h('i', { style: { background: 'var(--cpu)' } }), 'CPU'),
          h('span', {}, h('i', { style: { background: 'var(--ram)' } }), 'RAM'))),
      c.canvas);
    c.err = h('div', { class: 'errbox' }, c.errText,
      h('div', { style: { display: 'flex', gap: '8px', marginTop: '12px' } },
        h('button', { class: 'btn small', onclick: async (e) => {
          e.stopPropagation();
          toast(_t('Reconectando…'));
          try { await api.servers.reconnect(s.id); } catch (err) { toast(err.message, true); }
        } }, icon('refresh'), _t('Reintentar')),
        h('button', { class: 'btn small', onclick: (e) => { e.stopPropagation(); Diag.dialog(s.id); } }, icon('eye'), _t('Diagnóstico')),
        h('button', { class: 'btn small', title: _t('Dejar de intentar conectar'), onclick: (e) => { e.stopPropagation(); ServerPower.disconnect(s.id); } }, icon('pause'), _t('Desconectar')),
        h('button', { class: 'btn small ghost', onclick: (e) => { e.stopPropagation(); ServerForm.open(s); } }, icon('settings'), _t('Configurar'))));

    const actions = [h('button', { class: 'btn small', title: _t('Abrir terminal'), onclick: go('terminal') }, icon('terminal'), 'Terminal')];
    if (s.postgres && s.postgres.enabled) actions.push(h('button', { class: 'btn small icon', title: 'Postgres', onclick: go('postgres') }, icon('database')));
    if (s.redis && s.redis.enabled) actions.push(h('button', { class: 'btn small icon', title: 'Redis', onclick: go('redis') }, icon('layers')));

    c.el = h('div', { class: 'srv-card', onclick: () => App.go({ view: 'server', id: s.id, tab: 'resumen' }) },
      h('div', { class: 'top' }, h('div', { class: 'ttl' }, h('b', {}, s.name), c.meta), c.pill),
      c.live, c.waiting, c.err, c.paused,
      h('div', { class: 'foot' }, c.statsLine, ...actions));
    this.cards[s.id] = c;
    return c.el;
  },

  update(id) {
    if (this.mode === 'table') this.updateRow(id);
    else this.updateCard(id);
    this.updateSummary();
  },

  updateCard(id) {
    const c = this.cards[id];
    if (!c) return;
    const s = server(id);
    const st = State.stats[id];
    const status = State.status[id] || { state: 'connecting' };
    const down = Diag.isDown(id);

    c.el.className = 'srv-card s-' + (down && status.state === 'connecting' ? 'error' : status.state);
    c.pillText.textContent = STATE_LABEL[status.state];
    c.meta.textContent = [`${s.ssh.username}@${s.ssh.host}`, st && st.os, st && _t('activo {0}', fmtUptime(st.uptime))].filter(Boolean).join(' · ');
    const paused = status.state === 'paused';
    c.paused.style.display = paused ? '' : 'none';
    c.err.style.display = down && !paused ? '' : 'none';
    c.errText.replaceChildren(...Diag.box(id));
    c.live.style.display = !down && st ? '' : 'none';
    c.waiting.style.display = !down && !st && !paused ? '' : 'none';
    if (paused) c.live.style.display = 'none';
    if (!st || down || paused) {
      c.statsLine.replaceChildren();
      return;
    }

    const memPct = (st.mem.used / st.mem.total) * 100;
    const d = fullestDisk(st);
    c.cpu.set(st.cpu, _t('{0} núcleos', st.cores));
    c.mem.set(memPct, `${fmtBytes(st.mem.used)} / ${fmtBytes(st.mem.total, 0)}`);
    c.disk.set(d ? (d.used / d.size) * 100 : null, d ? `${fmtBytes(d.used, 0)} / ${fmtBytes(d.size, 0)}` : '');
    c.disk.setLabel(d && d.mount !== '/' ? _t('Disco {0}', d.mount) : _t('Disco'));
    c.disk.el.title = d ? _t('Disco más lleno: {0}', d.mount) : '';
    const ch = statusChips(id);
    c.chips.replaceChildren(...[ch.docker, ch.services, ch.updates, ch.reboot].filter(Boolean));
    c.statsLine.replaceChildren(
      h('span', { title: _t('Red: entrada') }, '↓ ', h('b', {}, fmtRate(st.net.rxRate))),
      h('span', { title: _t('Red: salida') }, '↑ ', h('b', {}, fmtRate(st.net.txRate))));

    // Gráfica: 24 h si hay historial suficiente; si no, los últimos 6 min en vivo.
    const h24 = State.hist24[id];
    if (h24 && h24.rows.length >= 10) {
      const g = histGrid(h24);
      c.sparkLabel.textContent = _t('Últimas 24 h');
      drawChart(c.canvas, [
        { name: 'CPU', values: g.col('cpu'), color: cssVar('--cpu'), fill: true },
        { name: 'RAM', values: g.col('mem'), color: cssVar('--ram') },
      ], { max: 100, length: g.times.length, times: g.times, fmt: (v) => `${v.toFixed(0)}%`,
        timeFmt: (t) => new Date(t).toLocaleString(locale(), { weekday: 'short', hour: '2-digit', minute: '2-digit' }) });
    } else {
      const hist = State.history[id] || [];
      c.sparkLabel.textContent = _t('Últimos 6 min (el historial de 24 h se va llenando)');
      drawChart(c.canvas, [
        { name: 'CPU', values: hist.map((x) => x.cpu), color: cssVar('--cpu'), fill: true },
        { name: 'RAM', values: hist.map((x) => x.mem), color: cssVar('--ram') },
      ], { max: 100, length: State.HISTORY_LEN, times: hist.map((x) => x.t), fmt: (v) => `${v.toFixed(0)}%` });
    }
  },

  updateRow(id) {
    const tr = this.rows[id];
    if (!tr) return;
    const s = server(id);
    const st = State.stats[id];
    const status = State.status[id] || { state: 'connecting' };
    const down = status.state === 'error' || status.state === 'offline';
    const meter = (pct, label) => h('div', { class: 'meter' }, bar(pct), h('span', {}, label));
    const nameCell = h('td', {},
      h('div', { class: 'fleet-name' }, h('span', { class: 'dot ' + status.state }), h('b', {}, s.name)),
      h('div', { class: 'faint fleet-host' }, `${s.ssh.username}@${s.ssh.host}`));
    const go = (tab) => (e) => { e.stopPropagation(); App.go({ view: 'server', id, tab }); };
    const actions = h('td', { class: 'actions' },
      h('button', { class: 'btn small icon', title: 'Terminal', onclick: go('terminal') }, icon('terminal')));

    tr.onclick = () => App.go({ view: 'server', id, tab: 'resumen' });
    if (status.state === 'paused') {
      tr.replaceChildren(nameCell,
        h('td', { colspan: 9, class: 'faint' }, _t('Desconectado'), ' ',
          h('button', { class: 'btn small', onclick: (e) => { e.stopPropagation(); ServerPower.connect(id); } }, icon('plug'), _t('Conectar'))),
        actions);
      return;
    }
    if (down || !st) {
      tr.replaceChildren(nameCell,
        h('td', { colspan: 9, class: down ? 'err' : 'faint' }, down ? (status.message || STATE_LABEL[status.state]) : _t('Conectando…')),
        actions);
      return;
    }
    const memPct = (st.mem.used / st.mem.total) * 100;
    const d = fullestDisk(st);
    const ch = statusChips(id, true);
    tr.replaceChildren(
      nameCell,
      h('td', {}, meter(st.cpu, fmtPct(st.cpu))),
      h('td', {}, meter(memPct, fmtPct(memPct))),
      h('td', { title: d ? d.mount : '' }, d ? [meter((d.used / d.size) * 100, fmtPct((d.used / d.size) * 100)),
        h('div', { class: 'faint sub-mount' }, d.mount)] : '—'),
      h('td', { class: 'num' }, st.load ? st.load[0].toFixed(2) : '—'),
      h('td', { class: 'faint nowrap net-cell' }, h('div', {}, `↓ ${fmtRate(st.net.rxRate)}`), h('div', {}, `↑ ${fmtRate(st.net.txRate)}`)),
      h('td', {}, ch.docker || h('span', { class: 'faint' }, '—')),
      h('td', {}, ch.services),
      h('td', {}, h('div', { class: 'chips tight' }, ch.updates, ch.reboot)),
      h('td', { class: 'faint nowrap' }, fmtUptime(st.uptime)),
      actions);
  },

  updateSummary() {
    if (!this.sum) return;
    let online = 0, cpuSum = 0, cpuN = 0, memUsed = 0, memTotal = 0;
    for (const s of State.servers) {
      const status = State.status[s.id] || {};
      const st = State.stats[s.id];
      if (status.state === 'error' || status.state === 'offline' || !st) continue;
      online++;
      if (st.cpu !== null) { cpuSum += st.cpu; cpuN++; }
      memUsed += st.mem.used;
      memTotal += st.mem.total;
    }
    const alerts = State.alerts.active.length;
    const n = State.servers.length;
    this.sub.textContent = tn(n, _t('{0} servidor · {1} en línea'), _t('{0} servidores · {1} en línea'), online);
    this.sum.online.v.replaceChildren(`${online}`, h('small', {}, _t('de {0}', n)));
    this.sum.cpu.v.textContent = cpuN ? fmtPct(cpuSum / cpuN) : '—';
    this.sum.mem.v.replaceChildren(memTotal ? fmtBytes(memUsed) : '—', memTotal ? h('small', {}, _t('de {0}', fmtBytes(memTotal, 0))) : '');
    this.sum.alerts.v.replaceChildren(`${alerts}`, h('small', {}, alerts ? _t('requieren atención') : _t('todo en orden')));
    this.sum.alerts.el.querySelector('.ic').style.setProperty('--c', alerts ? 'var(--bad)' : 'var(--ok)');
  },

  renderAlerts() {
    if (!this.alertsBox) return;
    const act = State.alerts.active;
    this.updateSummary();
    if (!act.length) {
      this.alertsBox.replaceChildren();
      return;
    }
    const tabFor = (a) => (a.key === 'services' ? 'servicios' : a.key === 'containers' ? 'docker' : 'resumen');
    this.alertsBox.replaceChildren(
      h('div', { class: 'alerts-head' }, icon('alert'), _t('Alertas activas ({0})', act.length),
        h('span', { class: 'spacer' }),
        h('button', { class: 'btn small ghost', onclick: () => api.alerts.dismiss(null) }, icon('check'), _t('Descartar todas')),
        h('button', { class: 'btn small ghost', onclick: () => AlertSettings.open() }, icon('settings'), _t('Ajustes'))),
      ...act.map((a) => h('div', { class: 'alert-row ' + a.level, onclick: () => App.go({ view: 'server', id: a.id, tab: tabFor(a) }) },
        h('span', { class: 'alert-ic' }, icon('alert')),
        h('b', {}, a.server),
        h('span', {}, a.title),
        h('span', { class: 'muted ellipsis' }, a.detail),
        h('span', { class: 'faint', style: { marginLeft: 'auto', whiteSpace: 'nowrap' } }, _t('desde {0}', timeAgo(a.since))),
        h('button', { class: 'btn small ghost alert-x', title: _t('Descartar'), onclick: (e) => { e.stopPropagation(); api.alerts.dismiss([`${a.id}|${a.key}`]); } }, icon('x')))));
  },

  unmount() {
    clearInterval(this.histTimer);
    this.alertsBox = null;
    this.cards = {};
    this.rows = {};
    this.sum = null;
  },
};
