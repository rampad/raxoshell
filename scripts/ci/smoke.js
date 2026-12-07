#!/usr/bin/env node
// Prueba de arranque (CI): abre la app compilada con datos aislados y espera a que cree la ventana principal.
// Lee el registro de arranque (<datos>/main.log con RAXO_DEBUG=1). Falla si no arranca o si hay errores.
//   node scripts/ci/smoke.js <ejecutable> [argumentos…]
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const [exe, ...args] = process.argv.slice(2);
if (!exe || !fs.existsSync(exe)) { console.error(`No existe el ejecutable: ${exe}`); process.exit(2); }
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'raxoshell-smoke-'));
const log = path.join(data, 'main.log');
const child = spawn(exe, args, {
  env: { ...process.env, RAXO_DEBUG: '1', PANEL_DATA_DIR: data, ELECTRON_ENABLE_LOGGING: '1' },
  stdio: ['ignore', 'pipe', 'pipe'],
  detached: process.platform !== 'win32',
});
let out = '';
child.stdout.on('data', (d) => { out += d; });
child.stderr.on('data', (d) => { out += d; });

function stop(code, msg) {
  console.log(msg);
  const text = fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '(sin main.log)';
  console.log('--- main.log\n' + text.trim());
  if (code) console.log('--- salida de la app (últimas líneas)\n' + out.split('\n').slice(-40).join('\n'));
  try {
    if (process.platform === 'win32') spawn('taskkill', ['/PID', String(child.pid), '/T', '/F']);
    else process.kill(-child.pid, 'SIGKILL');
  } catch { /* ya cerrada */ }
  setTimeout(() => process.exit(code), 1500);
}

child.on('exit', (code) => {
  if (!fs.existsSync(log) || !/ventana creada/.test(fs.readFileSync(log, 'utf8'))) stop(1, `✗ La app se cerró sola (código ${code}) antes de abrir la ventana`);
});

const t0 = Date.now();
const timer = setInterval(() => {
  const text = fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '';
  if (/promesa sin capturar|arranque \(/.test(text)) { clearInterval(timer); return stop(1, '✗ Errores durante el arranque'); }
  if (/ventana creada/.test(text)) {
    clearInterval(timer);
    // unos segundos más por si algo falla justo después de abrir la ventana
    return setTimeout(() => {
      const after = fs.readFileSync(log, 'utf8');
      if (/promesa sin capturar/.test(after)) return stop(1, '✗ Error justo después de abrir la ventana');
      stop(0, `✓ RaxoShell arrancó y abrió la ventana en ${Math.round((Date.now() - t0) / 1000)} s`);
    }, 8000);
  }
  if (Date.now() - t0 > 150000) { clearInterval(timer); stop(1, '✗ La ventana no apareció en 150 s'); }
}, 1000);
