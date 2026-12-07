/* Eco local predictivo (al estilo de mosh) para terminales con latencia alta.
   Muestra al instante lo que escribes, atenuado y subrayado, encima de la terminal (sin tocar su
   contenido) y lo retira cuando llega el eco real del servidor.
   Reglas de seguridad:
   - Solo caracteres imprimibles escritos al final de la línea; nada en vim/htop (pantalla alternativa).
   - Tras cada Enter (nueva "época") no se muestra nada hasta que el servidor confirme un eco:
     así una contraseña (que no se devuelve) nunca aparece en pantalla.
   - Si el servidor responde algo distinto, las predicciones se descartan. */
const PREDICT_MIN_RTT = 40; // ms: por debajo no hace falta mostrar nada

class Predictor {
  constructor(session) {
    this.s = session;
    this.q = []; // [{ ch, t }]
    this.srtt = null;
    this.epochOk = false;
    this.noEcho = false;
    this.esc = 0; // estado del parser de secuencias de escape
    this.layer = h('div', { class: 'predict-layer' });
    session.el.append(this.layer);
  }

  enabled() {
    return server(this.s.serverId)?.ssh?.predictiveEcho !== false;
  }

  // Llamado con cada entrada del usuario, antes de enviarla al servidor.
  onInput(data) {
    if (!this.enabled()) return;
    const buf = this.s.term.buffer.active;
    if (data === '\r') return this.newEpoch();
    if (data === '\x7f') { // retroceso: quitar la última predicción pendiente
      if (this.q.length) {
        this.q.pop();
        this.render();
      }
      return;
    }
    const printable = [...data].length === 1 && !/[\x00-\x1f\x7f-\x9f]/.test(data);
    if (!printable) { // flechas, tab, Ctrl-…, pegar: no se predice
      this.clear();
      this.epochOk = false;
      return;
    }
    if (buf.type !== 'normal' || this.noEcho || !this.restOfLineBlank()) {
      this.clear();
      return;
    }
    this.q.push({ ch: data, t: performance.now() });
    this.render();
  }

  newEpoch() {
    this.clear();
    this.epochOk = false;
    this.noEcho = false;
  }

  restOfLineBlank() {
    const buf = this.s.term.buffer.active;
    const line = buf.getLine(buf.baseY + buf.cursorY);
    return !line || line.translateToString(true, buf.cursorX).trim() === '';
  }

  // Llamado con cada salida del servidor (antes de escribirla en xterm).
  onOutput(data) {
    for (const c of data) {
      const code = c.charCodeAt(0);
      // Saltar secuencias de escape (CSI, OSC y ESC + 1 carácter), aunque lleguen partidas.
      if (this.esc === 1) { this.esc = c === '[' ? 2 : c === ']' ? 3 : 0; continue; }
      if (this.esc === 2) { if (code >= 0x40 && code <= 0x7e) this.esc = 0; continue; }
      if (this.esc === 3) { if (c === '\x07') this.esc = 0; else if (c === '\x1b') this.esc = 4; continue; }
      if (this.esc === 4) { this.esc = 0; continue; }
      if (c === '\x1b') { this.esc = 1; continue; }
      if (!this.q.length) continue;
      if (code < 0x20 || code === 0x7f) {
        if (c === '\x07') continue;
        this.clear(); // \r, \n, \b… mientras hay predicciones: el servidor hizo otra cosa
        continue;
      }
      if (this.q[0].ch === c) {
        const p = this.q.shift();
        const rtt = performance.now() - p.t;
        this.srtt = this.srtt == null ? rtt : this.srtt * 0.8 + rtt * 0.2;
        this.epochOk = true;
      } else {
        this.clear();
      }
    }
  }

  // Revisión periódica: predicciones que nunca se confirmaron (p. ej. contraseña).
  tick() {
    if (!this.q.length) return;
    const limit = Math.max(1200, (this.srtt || 0) * 3);
    if (performance.now() - this.q[0].t > limit) {
      if (!this.epochOk) this.noEcho = true; // sin eco en esta línea: no predecir hasta el próximo Enter
      this.clear();
    }
  }

  clear() {
    if (!this.q.length && !this.layer.childElementCount) return;
    this.q = [];
    this.layer.replaceChildren();
  }

  visible() {
    const buf = this.s.term.buffer.active;
    return this.q.length && this.epochOk && this.srtt != null && this.srtt > PREDICT_MIN_RTT &&
      buf.type === 'normal' && buf.viewportY === buf.baseY;
  }

  render() {
    const term = this.s.term;
    if (!this.visible()) {
      this.layer.replaceChildren();
      return;
    }
    const screen = this.s.el.querySelector('.xterm-screen');
    if (!screen) return;
    const cw = screen.clientWidth / term.cols;
    const ch = screen.clientHeight / term.rows;
    const off = screen.getBoundingClientRect();
    const base = this.s.el.getBoundingClientRect();
    const font = `${term.options.fontSize}px ${term.options.fontFamily}`;
    const buf = term.buffer.active;
    let x = buf.cursorX;
    let y = buf.cursorY;
    const out = [];
    const cell = (cls, text) => {
      const el = h('span', { class: cls }, text);
      Object.assign(el.style, {
        left: `${off.left - base.left + x * cw}px`, top: `${off.top - base.top + y * ch}px`,
        width: `${cw}px`, height: `${ch}px`, lineHeight: `${ch}px`, font,
      });
      return el;
    };
    for (const p of this.q) {
      if (x >= term.cols) { x = 0; y++; }
      if (y >= term.rows) break;
      out.push(cell('pc', p.ch));
      x++;
    }
    if (x >= term.cols) { x = 0; y++; }
    if (y < term.rows) out.push(cell('pcur', ' '));
    this.layer.replaceChildren(...out);
  }
}
