/* Gráfico de líneas sobre canvas con tooltip al pasar el ratón.
   series: [{ name, values, color, fill }]
   opts: { max, length, grid, label(v), times: [ts], fmt(v), timeFmt(ts) } */
function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

let chartTip = null;
function tipEl() {
  if (!chartTip) {
    chartTip = h('div', { class: 'chart-tip' });
    document.body.append(chartTip);
  }
  return chartTip;
}

function drawChart(canvas, series, opts = {}) {
  canvas.__chart = { series, opts };
  if (!canvas.__hover) {
    canvas.__hover = true;
    canvas.addEventListener('mousemove', (e) => {
      const r = canvas.getBoundingClientRect();
      canvas.__mx = e.clientX - r.left;
      render(canvas);
    });
    canvas.addEventListener('mouseleave', () => {
      canvas.__mx = null;
      tipEl().style.display = 'none';
      render(canvas);
    });
  }
  render(canvas);
}

function render(canvas) {
  const { series, opts } = canvas.__chart;
  if (!canvas.isConnected) {
    tipEl().style.display = 'none';
    return;
  }
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const hgt = canvas.clientHeight;
  if (!w || !hgt) return;
  if (canvas.width !== w * dpr || canvas.height !== hgt * dpr) {
    canvas.width = w * dpr;
    canvas.height = hgt * dpr;
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, hgt);

  const n = Math.max(...series.map((s) => s.values.length), 0);
  const len = Math.max(opts.length || n, 2);
  let max = opts.max;
  if (max === undefined) {
    max = 0;
    for (const s of series) for (const v of s.values) if (v > max) max = v;
    max = max * 1.15 || 1;
  }
  const padTop = opts.grid ? 6 : 2;
  const plotH = hgt - padTop - (opts.grid ? 4 : 1);

  if (opts.grid) {
    ctx.strokeStyle = cssVar('--border');
    ctx.lineWidth = 1;
    ctx.fillStyle = cssVar('--text-3');
    ctx.font = '10px -apple-system, sans-serif';
    for (let i = 0; i <= 4; i++) {
      const y = Math.round(padTop + (plotH * i) / 4) + 0.5;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
      if (opts.label && i < 4) ctx.fillText(opts.label(max * (1 - i / 4)), 4, y + 11);
    }
  }

  const step = w / (len - 1);
  const x0 = w - (n - 1) * step;
  const yOf = (v) => padTop + plotH - (Math.min(v ?? 0, max) / max) * plotH;
  for (const s of series) {
    // Tramos continuos: los valores null (sin datos) cortan la línea.
    const segs = [];
    let cur = [];
    s.values.forEach((v, i) => {
      if (v == null) {
        if (cur.length) segs.push(cur);
        cur = [];
      } else cur.push([x0 + i * step, yOf(v)]);
    });
    if (cur.length) segs.push(cur);
    for (const pts of segs) {
      ctx.strokeStyle = s.color;
      ctx.fillStyle = s.color;
      if (pts.length === 1) {
        ctx.beginPath();
        ctx.arc(pts[0][0], pts[0][1], 1.5, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }
      ctx.beginPath();
      pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.lineWidth = 1.6;
      ctx.lineJoin = 'round';
      ctx.stroke();
      if (s.fill) {
        ctx.lineTo(pts[pts.length - 1][0], padTop + plotH);
        ctx.lineTo(pts[0][0], padTop + plotH);
        ctx.closePath();
        const g = ctx.createLinearGradient(0, padTop, 0, padTop + plotH);
        g.addColorStop(0, s.color + '55');
        g.addColorStop(1, s.color + '00');
        ctx.fillStyle = g;
        ctx.fill();
      }
    }
  }

  // Tooltip
  const tip = tipEl();
  if (canvas.__mx == null || n < 1 || !opts.times) {
    if (canvas.__mx != null) tip.style.display = 'none';
    return;
  }
  const i = Math.round((canvas.__mx - x0) / step);
  if (i < 0 || i >= n) {
    tip.style.display = 'none';
    return;
  }
  const x = x0 + i * step;
  ctx.strokeStyle = cssVar('--text-3');
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.moveTo(Math.round(x) + 0.5, padTop);
  ctx.lineTo(Math.round(x) + 0.5, padTop + plotH);
  ctx.stroke();
  ctx.setLineDash([]);
  for (const s of series) {
    if (s.values[i] == null) continue;
    ctx.beginPath();
    ctx.arc(x, yOf(s.values[i]), 3.5, 0, Math.PI * 2);
    ctx.fillStyle = s.color;
    ctx.fill();
  }
  const fmt = opts.fmt || ((v) => v.toFixed(1));
  const t = opts.times[i];
  const timeFmt = opts.timeFmt || ((ts) => new Date(ts).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
  tip.replaceChildren(
    h('div', { class: 't' }, t ? timeFmt(t) : ''),
    ...series.map((s) => h('div', { class: 'r' },
      h('i', { style: { background: s.color } }), s.name || '', h('b', {}, s.values[i] == null ? '—' : fmt(s.values[i])))));
  tip.style.display = 'block';
  const r = canvas.getBoundingClientRect();
  const tw = tip.offsetWidth;
  let left = r.left + x + 14;
  if (left + tw > window.innerWidth - 8) left = r.left + x - tw - 14;
  tip.style.left = `${left}px`;
  tip.style.top = `${r.top + 8}px`;
}
