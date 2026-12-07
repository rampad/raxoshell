/* Cron: descripción en lenguaje claro y próxima ejecución (con la zona horaria del servidor). */
const CRON_MACROS = { '@yearly': '0 0 1 1 *', '@annually': '0 0 1 1 *', '@monthly': '0 0 1 * *', '@weekly': '0 0 * * 0', '@daily': '0 0 * * *', '@midnight': '0 0 * * *', '@hourly': '0 * * * *' };
const CRON_NAMES = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12, sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
const WEEKDAYS = [_t('domingo'), _t('lunes'), _t('martes'), _t('miércoles'), _t('jueves'), _t('viernes'), _t('sábado')];

const Cron = {
  field(str, min, max) {
    const out = new Set();
    for (const part of String(str).toLowerCase().split(',')) {
      const [range, stepS] = part.split('/');
      const step = stepS ? Number(stepS) : 1;
      if (!step || step < 1) return null;
      let a; let b;
      if (range === '*') { a = min; b = max; } else {
        const [x, y] = range.split('-').map((v) => (v in CRON_NAMES ? CRON_NAMES[v] : Number(v)));
        if (Number.isNaN(x) || (y !== undefined && Number.isNaN(y))) return null;
        a = x; b = y === undefined ? (stepS ? max : x) : y;
      }
      if (a < min || b > max + (max === 6 ? 1 : 0) || a > b) return null;
      for (let v = a; v <= b; v += step) out.add(max === 6 && v === 7 ? 0 : v);
    }
    return [...out].sort((p, q) => p - q);
  },

  parse(expr) {
    const e = CRON_MACROS[expr] || expr;
    const f = e.trim().split(/\s+/);
    if (f.length !== 5) return null;
    const [mi, ho, dom, mo, dow] = [this.field(f[0], 0, 59), this.field(f[1], 0, 23), this.field(f[2], 1, 31), this.field(f[3], 1, 12), this.field(f[4], 0, 6)];
    if (!mi || !ho || !dom || !mo || !dow) return null;
    return { mi, ho, dom, mo, dow, domAny: f[2] === '*', dowAny: f[4] === '*', raw: f };
  },

  // Próxima ejecución (ms) a partir de ahora, con el desfase horario del servidor en minutos
  next(expr, tzOffset = 0, from = Date.now()) {
    const p = this.parse(expr);
    if (!p) return null;
    const off = tzOffset * 60000;
    const d = new Date(Math.floor((from + off) / 60000) * 60000 + 60000); // hora del servidor, en campos UTC
    const dayOk = (x) => {
      const dm = p.dom.includes(x.getUTCDate());
      const dw = p.dow.includes(x.getUTCDay());
      if (p.domAny && p.dowAny) return true;
      if (p.domAny) return dw;
      if (p.dowAny) return dm;
      return dm || dw; // si ambos están restringidos, basta con uno (como cron)
    };
    for (let i = 0; i < 600000; i++) {
      if (!p.mo.includes(d.getUTCMonth() + 1)) { d.setUTCMonth(d.getUTCMonth() + 1, 1); d.setUTCHours(0, 0, 0, 0); continue; }
      if (!dayOk(d)) { d.setUTCDate(d.getUTCDate() + 1); d.setUTCHours(0, 0, 0, 0); continue; }
      if (!p.ho.includes(d.getUTCHours())) { d.setUTCHours(d.getUTCHours() + 1, 0, 0, 0); continue; }
      if (!p.mi.includes(d.getUTCMinutes())) { d.setUTCMinutes(d.getUTCMinutes() + 1, 0, 0); continue; }
      return d.getTime() - off;
    }
    return null;
  },

  describe(expr) {
    if (expr === '@reboot') return _t('Al arrancar el servidor');
    const p = this.parse(expr);
    if (!p) return expr;
    const [fm, fh, fdom, fmo, fdow] = p.raw;
    const two = (n) => String(n).padStart(2, '0');
    const single = (s) => /^\d+$/.test(s);
    const at = () => {
      if (single(fm) && /^[\d,]+$/.test(fh)) return p.ho.map((x) => `${two(x)}:${two(p.mi[0])}`).join(', ');
      return null;
    };
    let when = null;
    if (fm === '*' && fh === '*') when = _t('Cada minuto');
    else if (/^\*\/\d+$/.test(fm) && fh === '*') when = _t('Cada {0} minutos', fm.slice(2));
    else if (fm === '0' && fh === '*') when = _t('Cada hora en punto');
    else if (single(fm) && fh === '*') when = _t('Cada hora, en el minuto {0}', fm);
    else if (fm === '0' && /^\*\/\d+$/.test(fh)) when = _t('Cada {0} horas en punto', fh.slice(2));
    else if (single(fm) && /^\*\/\d+$/.test(fh)) when = _t('Cada {0} horas, en el minuto {1}', fh.slice(2), fm);
    else if (at()) when = _t('a las {0}', at());
    if (!when) return expr;
    const timeOnly = when.startsWith(_t('a las {0}', '').trim().split(' ')[0]);
    let days = '';
    if (fdom === '*' && fmo === '*' && fdow === '*') days = timeOnly ? _t('Todos los días') : '';
    else if (fdom === '*' && fmo === '*' && fdow === '1-5') days = _t('De lunes a viernes');
    else if (fdom === '*' && fmo === '*' && (fdow === '0,6' || fdow === '6,0' || fdow === '6-7')) days = _t('Fines de semana');
    else if (fdom === '*' && fmo === '*') days = _t('Cada {0}', p.dow.map((x) => WEEKDAYS[x]).join(', '));
    else if (fmo === '*' && fdow === '*' && /^[\d,]+$/.test(fdom)) days = _t('El día {0} de cada mes', p.dom.join(', '));
    else if (fdow === '*' && /^[\d,]+$/.test(fdom) && /^[\d,]+$/.test(fmo)) days = _t('El {0} del mes {1}', p.dom.join(', '), p.mo.join(', '));
    else return expr;
    return [days, when].filter(Boolean).join(' ').replace(/^./, (c) => c.toUpperCase());
  },
};

// Pestaña Servicios → «Programadas»: cron y timers de systemd
const ScheduledView = {
  ctxs: {},
  ctx(id) {
    if (!this.ctxs[id]) this.ctxs[id] = { id, data: null, loading: null, error: null };
    return this.ctxs[id];
  },

  mount(el, id) {
    this.el = el;
    this.id = id;
    const c = this.ctx(id);
    if (c.data) this.render(id); else el.replaceChildren(h('div', { class: 'empty' }, _t('Leyendo cron y timers…')));
    this.load(id);
  },

  async load(id) {
    const c = this.ctx(id);
    if (c.loading) return c.loading;
    c.loading = api.cron.list(id).then((d) => { c.data = d; c.error = null; }).catch((e) => { c.error = e.message; })
      .finally(() => { c.loading = null; if (this.id === id && this.el?.isConnected) this.render(id); });
    return c.loading;
  },

  rel(t) {
    if (!t) return '—';
    const s = Math.round((t - Date.now()) / 1000);
    const abs = Math.abs(s);
    const txt = abs < 60 ? _t('{0} s', abs) : abs < 3600 ? _t('{0} min', Math.round(abs / 60)) : abs < 86400 ? _t('{0} h', Math.round(abs / 3600)) : _t('{0} d', Math.round(abs / 86400));
    return s >= 0 ? _t('en {0}', txt) : _t('hace {0}', txt);
  },

  render(id) {
    const c = this.ctx(id);
    const d = c.data;
    if (!this.el) return;
    if (!d) { this.el.replaceChildren(h('div', { class: 'empty err' }, c.error || _t('Cargando…'))); return; }
    const src = (j) => ({ mine: _t('Tu crontab'), root: _t('crontab de root'), user: _t('crontab de {0}', j.user) }[j.source] || j.source);
    const jobs = d.jobs.map((j) => ({ ...j, nextT: j.schedule === '@reboot' ? null : Cron.next(j.schedule, d.tzOffset) })).sort((a, b) => (a.nextT || Infinity) - (b.nextT || Infinity));
    const fmtAt = (t) => (t ? new Date(t).toLocaleString(locale(), { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
    const periodicLabel = { hourly: _t('Cada hora'), daily: _t('Cada día'), weekly: _t('Cada semana'), monthly: _t('Cada mes') };
    fill(this.el,
      h('div', { class: 'cr-bar' },
        d.noCron ? h('span', { class: 'chip warn' }, icon('alert'), _t('cron no está instalado: solo hay timers de systemd')) : null,
        d.noCron ? null : h('button', { class: 'btn', onclick: () => this.edit(id, false) }, icon('edit'), _t('Editar mi crontab ({0})', d.user)),
        d.user !== 'root' && !d.noCron ? h('button', { class: 'btn', onclick: () => this.edit(id, true) }, icon('lock'), _t('Editar crontab de root…')) : null,
        h('span', { class: 'spacer' }),
        d.tzOffset ? h('span', { class: 'faint' }, _t('Hora del servidor: UTC{0}', (d.tzOffset >= 0 ? '+' : '−') + String(Math.floor(Math.abs(d.tzOffset) / 60)).padStart(2, '0') + ':' + String(Math.abs(d.tzOffset) % 60).padStart(2, '0'))) : h('span', { class: 'faint' }, _t('Hora del servidor: UTC')),
        h('button', { class: 'btn icon', title: _t('Actualizar'), onclick: () => this.load(id) }, icon('refresh'))),
      h('h3', { class: 'cr-h' }, 'Cron', h('span', { class: 'faint' }, ` · ${jobs.length}`), !d.rootRead ? h('span', { class: 'faint cr-note' }, _t(' · las de otros usuarios necesitan sudo')) : null),
      jobs.length ? h('table', { class: 'data ops-table cr-table' },
        h('thead', {}, h('tr', {}, h('th', {}, _t('Cuándo')), h('th', {}, _t('Próxima')), h('th', {}, _t('Comando')), h('th', {}, _t('Usuario')), h('th', {}, _t('Origen')))),
        h('tbody', {}, ...jobs.map((j) => h('tr', {},
          h('td', { title: j.schedule }, Cron.describe(j.schedule), h('div', { class: 'faint mono cr-expr' }, j.schedule)),
          h('td', { title: fmtAt(j.nextT) }, j.schedule === '@reboot' ? h('span', { class: 'faint' }, '—') : this.rel(j.nextT)),
          h('td', { class: 'mono cr-cmd', title: j.command }, j.command),
          h('td', {}, j.user || ''),
          h('td', { class: 'faint' }, src(j))))))
        : h('p', { class: 'faint cr-empty' }, _t('No hay tareas de cron.')),
      h('h3', { class: 'cr-h' }, _t('Timers de systemd'), h('span', { class: 'faint' }, ` · ${d.timers.length}`)),
      d.timers.length ? h('table', { class: 'data ops-table cr-table' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Timer'), h('th', {}, _t('Próxima')), h('th', {}, _t('Última')), h('th', {}, _t('Ejecuta')), h('th', {}))),
        h('tbody', {}, ...d.timers.map((t) => h('tr', {},
          h('td', {}, h('span', { class: 'mono strong' }, t.id.replace(/\.timer$/, '')), h('div', { class: 'faint cr-expr' }, t.description)),
          h('td', { title: fmtAt(t.next) }, t.active !== 'active' ? h('span', { class: 'faint' }, _t('inactivo')) : this.rel(t.next)),
          h('td', { title: fmtAt(t.last), class: 'faint' }, this.rel(t.last)),
          h('td', { class: 'mono faint' }, t.unit),
          h('td', { class: 'actions' },
            /\.service$/.test(t.unit) ? h('button', { class: 'btn small', onclick: () => ServicesView.openLog(id, 'service', t.unit, _t('Logs · {0}', t.unit.replace(/\.service$/, ''))) }, icon('logs'), 'Logs') : null,
            /\.service$/.test(t.unit) ? h('button', { class: 'btn small', title: _t('Lanzar {0} ahora, sin esperar al timer', t.unit), onclick: async () => {
              if (!confirm(_t('¿Ejecutar {0} ahora en {1}?', t.unit, server(id).name))) return;
              try { await Sudo.run(id, () => api.services.action(id, t.unit, 'start')); toast(_t('{0} lanzado', t.unit)); setTimeout(() => this.load(id), 1500); } catch (e) { if (e.code !== 'CANCELLED') toast(e.message, true); }
            } }, icon('play'), _t('Ejecutar ahora')) : null)))))
        : h('p', { class: 'faint cr-empty' }, _t('No hay timers.')),
      d.periodic.length ? [h('h3', { class: 'cr-h' }, _t('Scripts periódicos'), h('span', { class: 'faint' }, ' · /etc/cron.{hourly,daily,weekly,monthly}')),
        h('div', { class: 'cr-periodic' }, ...['hourly', 'daily', 'weekly', 'monthly'].map((w) => {
          const list = d.periodic.filter((p) => p.when === w);
          return list.length ? h('div', {}, h('div', { class: 'faint' }, periodicLabel[w]), h('div', { class: 'cr-chips' }, ...list.map((p) => h('span', { class: 'chip muted mono' }, p.name)))) : null;
        }))] : null);
  },

  // Editor del crontab con vista previa de cada línea
  async edit(id, asRoot) {
    const c = this.ctx(id);
    const d = c.data;
    let text = asRoot ? d?.root : d?.crontab;
    if (asRoot && !d?.rootRead) {
      // pedir sudo y volver a leer para tener el de root
      try { await Sudo.run(id, async () => { const r = await api.cron.list(id); if (!r.rootRead) throw Object.assign(new Error(_t('Esta acción necesita la contraseña de sudo')), { code: 'NEED_SUDO' }); c.data = r; }); } catch (e) { if (e.code !== 'CANCELLED') toast(e.message, true); return; }
      text = c.data.root;
    }
    const dlg = h('dialog', { class: 'small-dialog cr-dialog' });
    const ta = h('textarea', { class: 'mono cr-ta', spellcheck: false, rows: 12 });
    ta.value = text || _t('# minuto hora día mes día-semana comando\n# 30 3 * * * /home/usuario/backup.sh\n');
    const prev = h('div', { class: 'cr-prev' });
    const err = h('span', { class: 'err' });
    const paint = () => {
      const rows = ta.value.split('\n').map((l) => cronLine(l)).filter(Boolean);
      prev.replaceChildren(...(rows.length ? rows.map((r) => {
        const ok = r.schedule === '@reboot' || Cron.parse(r.schedule);
        const n = ok && r.schedule !== '@reboot' ? Cron.next(r.schedule, d?.tzOffset || 0) : null;
        return h('div', { class: 'cr-prow' + (ok ? '' : ' bad') }, h('b', {}, ok ? Cron.describe(r.schedule) : _t('Horario no válido: {0}', r.schedule)),
          n ? h('span', { class: 'faint' }, ' · ' + this.rel(n)) : null, h('div', { class: 'mono faint' }, r.command));
      }) : [h('span', { class: 'faint' }, _t('Sin tareas'))]));
    };
    const cronLine = (l) => {
      const s = l.trim();
      if (!s || s.startsWith('#') || /^[A-Za-z_]\w*\s*=/.test(s)) return null;
      const m = s.match(/^(@\w+)\s+(.*)$/);
      if (m) return { schedule: m[1], command: m[2] };
      const f = s.split(/\s+/);
      return f.length >= 6 ? { schedule: f.slice(0, 5).join(' '), command: f.slice(5).join(' ') } : { schedule: s, command: '' };
    };
    ta.addEventListener('input', paint);
    paint();
    const ex = [['*/5 * * * *', _t('cada 5 min')], ['0 * * * *', _t('cada hora')], ['30 3 * * *', _t('cada día 03:30')], ['0 9 * * 1-5', _t('laborables 09:00')], ['0 4 * * 0', _t('domingos 04:00')], ['@reboot', _t('al arrancar')]];
    const close = () => { dlg.close(); dlg.remove(); };
    dlg.append(h('form', { onsubmit: async (e) => {
      e.preventDefault();
      try {
        await (asRoot ? Sudo.run(id, () => api.cron.save(id, ta.value, true)) : api.cron.save(id, ta.value, false));
        close();
        toast(_t('Crontab guardado'));
        this.load(id);
      } catch (e2) { if (e2.code !== 'CANCELLED') err.textContent = e2.message; }
    } },
      h('div', { class: 'm-head' }, asRoot ? _t('Crontab de root · {0}', server(id).name) : _t('Crontab de {0} · {1}', d?.user || '', server(id).name)),
      h('div', { class: 'm-body' },
        h('div', { class: 'cr-help faint mono' }, _t('minuto  hora  día  mes  día-semana  comando')),
        h('div', { class: 'cr-ex' }, ...ex.map(([e2, l]) => h('button', { type: 'button', class: 'chip clickable', onclick: () => {
          const pos = ta.selectionStart;
          const ins = (ta.value.endsWith('\n') || !ta.value ? '' : '\n') + e2 + ' ';
          ta.value = ta.value + ins;
          ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); paint(); void pos;
        } }, h('span', { class: 'mono' }, e2), ' ', h('span', { class: 'faint' }, l)))),
        ta,
        h('div', { class: 'cr-prevh faint' }, _t('Así lo entenderá el servidor:')),
        prev),
      h('div', { class: 'm-foot' }, err, h('span', { class: 'spacer' }),
        h('button', { type: 'button', class: 'btn', onclick: close }, _t('Cancelar')),
        h('button', { type: 'submit', class: 'btn primary' }, _t('Guardar en el servidor')))));
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
    document.body.append(dlg);
    dlg.showModal();
    ta.focus();
  },
};
