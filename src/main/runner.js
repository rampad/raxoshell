// Ejecuta un comando en uno o varios servidores a la vez, con la salida en vivo de cada uno.
// Con sudo usa el mismo mecanismo que el resto de la app (root, sudo sin contraseña o la contraseña en memoria).
const { _t } = require('../i18n/i18n');
const ssh = require('./ssh');
const remote = require('./remote');

const MAX_OUT = 1024 * 1024; // 1 MB por servidor
const runs = new Map(); // runId -> Map(serverId -> { stream, pgid, prefix, stdin })
let seq = 0;

const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

function run(command, serverIds, { sudo = false } = {}, emit) {
  const runId = `r${++seq}`;
  const streams = new Map();
  runs.set(runId, streams);
  let pending = serverIds.length;
  const finished = () => { if (--pending === 0) runs.delete(runId); };
  for (const id of serverIds) {
    const t0 = Date.now();
    (async () => {
      let prefix = '';
      let stdin = null;
      if (sudo) {
        const p = await remote.privParts(id); // NEED_SUDO si falta la contraseña
        prefix = p.prefix;
        stdin = p.stdin;
      }
      // En su propio grupo de procesos (setsid -w) y avisando del PGID, para poder detenerlo entero al cancelar
      const inner = `echo "@@PGID $$" >&2; exec sh -c ${q(command)}`;
      const cmd = `${prefix}setsid -w sh -c ${q(inner)}`;
      const stream = await ssh.execStream(id, cmd);
      if (!runs.has(runId)) { stream.close(); return; } // cancelado mientras conectaba
      const entry = { stream, pgid: null, prefix, stdin };
      streams.set(id, entry);
      if (stdin) stream.write(stdin);
      stream.end(); // sin entrada: un comando que lea stdin no se queda esperando
      let size = 0;
      const out = (d, err) => {
        if (size > MAX_OUT) return;
        size += d.length;
        emit('data', runId, id, size > MAX_OUT ? d.toString('utf8') + '\n' + _t('[salida recortada a 1 MB]') + '\n' : d.toString('utf8'), err);
      };
      stream.on('data', (d) => out(d, false));
      let first = true;
      stream.stderr.on('data', (d) => {
        if (first) {
          first = false;
          const m = /^@@PGID (\d+)\n?/.exec(d.toString('utf8'));
          if (m) { entry.pgid = Number(m[1]); d = Buffer.from(d.toString('utf8').slice(m[0].length)); if (!d.length) return; }
        }
        // aviso de setsid cuando se detiene el grupo al cancelar: no es parte de la salida
        if (entry.cancelled) d = Buffer.from(d.toString('utf8').replace(/^setsid: child \d+ did not exit normally.*\n?/m, ''));
        if (d.length) out(d, true);
      });
      await new Promise((resolve) => stream.on('close', (code, signal) => {
        streams.delete(id);
        emit('end', runId, id, { code: code ?? null, signal: entry.cancelled ? 'TERM' : signal || null, ms: Date.now() - t0 });
        resolve();
      }));
    })().catch((err) => {
      emit('end', runId, id, { error: ssh.friendlyError(err), needSudo: err.code === 'NEED_SUDO', ms: Date.now() - t0 });
    }).finally(finished);
  }
  return runId;
}

// Detiene el grupo de procesos (TERM y, si sigue vivo a los 3 s, KILL). La salida termina sola.
function cancel(runId, serverId) {
  const streams = runs.get(runId);
  if (!streams) return;
  for (const [id, e] of streams) {
    if (serverId && id !== serverId) continue;
    e.cancelled = true;
    if (e.pgid) {
      // pkill -g: todo el grupo (el kill de dash no acepta «--»)
      const g = e.pgid;
      const k = `pkill -TERM -g ${g} 2>/dev/null || kill -TERM -${g} 2>/dev/null; sleep 3; pkill -KILL -g ${g} 2>/dev/null || kill -KILL -${g} 2>/dev/null; true`;
      const p = e.stdin ? ssh.exec(id, e.prefix + `sh -c ${q(k)}`, 10000, e.stdin) : ssh.exec(id, e.prefix + `sh -c ${q(k)}`, 10000);
      p.catch(() => {});
    } else {
      try { e.stream.close(); } catch { /* ya cerrado */ }
    }
  }
}

module.exports = { run, cancel };
