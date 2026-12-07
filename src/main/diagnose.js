// Diagnóstico al perder la conexión con un servidor: causa probable y qué hacer.
// Solo comprobaciones desde este Mac (red, DNS, puerto, saludo de SSH): no se ejecuta nada en el servidor.
const os = require('os');
const net = require('net');
const dns = require('dns');
const { _t } = require('../i18n/i18n');

const isIp = (h) => net.isIP(h) !== 0;
const isPrivate = (ip) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|fd|fe80)/i.test(ip);

function macHasNetwork() {
  return Object.values(os.networkInterfaces()).flat().some((i) => i && !i.internal && !(i.family === 'IPv4' && i.address.startsWith('169.254.')));
}

function lookup(host, ms = 5000) {
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve({ error: 'TIMEOUT' }), ms);
    dns.lookup(host, (err, address) => { clearTimeout(t); resolve(err ? { error: err.code || err.message } : { address }); });
  });
}

// Abre el puerto y espera el saludo «SSH-2.0-…»
function probe(host, port, ms = 6000) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const sock = net.connect({ host, port, timeout: ms });
    let done = false;
    const end = (r) => { if (done) return; done = true; sock.destroy(); resolve({ ...r, ms: Date.now() - t0 }); };
    sock.on('connect', () => {
      sock.setTimeout(5000);
      sock.once('data', (d) => end({ open: true, banner: d.toString('utf8').split('\n')[0].trim().slice(0, 80) }));
    });
    sock.on('timeout', () => end(sock.connecting ? { error: 'TIMEOUT' } : { open: true, banner: null }));
    sock.on('error', (e) => end({ error: e.code || e.message }));
    sock.on('close', () => end({ open: true, banner: null, closed: true }));
  });
}

/**
 * ctx: { server, raw, wasOnline, lastStats, othersDown, othersTotal, jump: { name, online } | null, resumedAgo }
 * Devuelve { cause, title, detail, hints[], steps[{ label, ok, detail }], at, raw }
 */
async function diagnose(ctx) {
  const s = ctx.server;
  const host = s.ssh.host;
  const port = Number(s.ssh.port) || 22;
  const raw = ctx.raw || '';
  const steps = [];
  const hints = [];
  const out = (cause, title, detail) => ({ cause, title, detail, hints, steps, at: Date.now(), raw });

  // Lo que pasaba justo antes de caer
  const st = ctx.lastStats;
  if (st && ctx.wasOnline) {
    const mem = st.mem?.total ? (st.mem.used / st.mem.total) * 100 : null;
    const root = (st.disks || []).find((d) => d.mount === '/');
    if (mem !== null && mem >= 95) hints.push(_t('Justo antes iba al {0}% de memoria: puede haberse quedado sin memoria (el sistema mata procesos o se cuelga).', Math.round(mem)));
    if (st.cpu >= 95) hints.push(_t('Justo antes iba al {0}% de CPU: puede estar saturado.', Math.round(st.cpu)));
    if (root && root.size && root.used / root.size >= 0.98) hints.push(_t('El disco estaba lleno ({0}%): muchos servicios, incluido SSH, fallan sin espacio.', Math.round((root.used / root.size) * 100)));
  }
  const overloaded = hints.length > 0;

  // 1) tu Mac
  const netOk = macHasNetwork();
  steps.push({ label: _t('Tu Mac tiene red'), ok: netOk });
  if (!netOk) return out('noNetwork', _t('Tu Mac no tiene conexión a la red'), _t('Comprueba el Wi-Fi o el cable. RaxoShell reconectará sola cuando vuelva.'));
  if (ctx.resumedAgo !== null && ctx.resumedAgo < 90000) {
    steps.push({ label: _t('El Mac acaba de salir del reposo'), ok: false });
    return out('sleep', _t('Tu Mac acaba de salir del reposo'), _t('Las conexiones se cortan al dormir el Mac. RaxoShell reconecta sola en unos segundos.'));
  }

  // 2) errores que ya dicen la causa
  if (/Host denied|huella/i.test(raw)) {
    return out('hostkey', _t('La huella del servidor cambió'), _t('Si reinstalaste o recreaste el servidor es normal: usa «Olvidar huella SSH» en Configurar. Si no lo has hecho, desconfía: alguien podría estar suplantando al servidor.'));
  }
  if (/authentication methods failed|Autenticación fallida/i.test(raw)) {
    return out('auth', _t('El servidor rechaza tus credenciales'), _t('SSH responde, pero no acepta tu clave o contraseña. ¿Alguien cambió la contraseña, borró tu clave de authorized_keys o bloqueó el usuario?'));
  }

  // 3) servidor de salto
  if (ctx.jump) {
    steps.push({ label: _t('Servidor de salto {0} conectado', ctx.jump.name), ok: ctx.jump.online });
    if (!ctx.jump.online) return out('jumpDown', _t('El servidor de salto {0} no está conectado', ctx.jump.name), _t('Este servidor solo se alcanza a través de {0}. Arregla primero la conexión con {0}.', ctx.jump.name));
    if (/Connection refused/i.test(raw)) return out('jumpRefused', _t('{0} llega al servidor, pero SSH rechaza la conexión', ctx.jump.name), _t('sshd está parado o el puerto {0} cambió en el servidor interno.', port));
    if (/timed out|unreachable|No route/i.test(raw)) return out('jumpTimeout', _t('{0} no consigue llegar a este servidor', ctx.jump.name), _t('El servidor interno puede estar apagado o la red privada entre ambos falla.'));
    return out('jumpOther', _t('Falla la conexión a través de {0}', ctx.jump.name), raw);
  }

  // 4) DNS
  let ip = host;
  if (!isIp(host)) {
    const r = await lookup(host);
    steps.push({ label: _t('El nombre {0} existe (DNS)', host), ok: !r.error, detail: r.address || r.error });
    if (r.error === 'ENOTFOUND') return out('dns', _t('El nombre {0} no existe en DNS', host), _t('¿Cambiaste el dominio, se borró el registro o caducó el dominio? Prueba a configurar el servidor con su IP.'));
    if (r.error) return out('dnsTemp', _t('No se pudo consultar el DNS'), _t('Suele ser tu conexión o tu servidor DNS, no el servidor.'));
    ip = r.address;
  }

  // 5) puerto y saludo de SSH
  const p = await probe(ip, port);
  const allDown = ctx.othersTotal > 0 && ctx.othersDown === ctx.othersTotal;
  if (p.error) {
    steps.push({ label: _t('Puerto {0} abierto', port), ok: false, detail: p.error });
    if (allDown && ['TIMEOUT', 'EHOSTUNREACH', 'ENETUNREACH'].includes(p.error)) {
      hints.unshift(_t('Ninguno de tus otros servidores responde tampoco.'));
      return out('localNet', _t('Parece un problema de tu conexión, no del servidor'), _t('Todos tus servidores dejaron de responder a la vez. Revisa tu internet o la VPN.'));
    }
    if (p.error === 'ECONNREFUSED') {
      return out('refused', _t('El servidor está encendido, pero SSH no acepta conexiones en el puerto {0}', port),
        ctx.wasOnline ? _t('Si acabas de reiniciarlo, espera un minuto. Si no, sshd se ha parado o un firewall rechaza la conexión. Entra por la consola web de tu proveedor.')
          : _t('sshd no está en marcha, el puerto no es {0} o un firewall rechaza la conexión.', port));
    }
    if (p.error === 'TIMEOUT') {
      return out(overloaded ? 'overload' : 'timeout', overloaded ? _t('El servidor no responde: probablemente está saturado') : _t('El servidor no responde'),
        overloaded ? _t('Mira abajo cómo iba antes de caer. Reinícialo desde el panel de tu proveedor si no se recupera.')
          : _t('Puede estar apagado o colgado, o un firewall (o tu proveedor) bloquea el puerto {0}. Míralo en el panel de tu proveedor.', port));
    }
    if (p.error === 'EHOSTUNREACH' || p.error === 'ENETUNREACH') {
      return out('unreachable', _t('No hay ruta hasta {0}', ip), isPrivate(ip)
        ? _t('Es una IP privada: ¿estás conectado a la VPN o a esa red? Si desde la Terminal sí llegas, activa RaxoShell en Ajustes del Sistema → Privacidad y seguridad → Red local.')
        : _t('Tu red no llega a esa dirección. Revisa tu conexión o la VPN.'));
    }
    if (p.error === 'ECONNRESET') return out('reset', _t('La conexión se corta nada más llegar'), _t('Algo cierra la conexión (firewall, fail2ban…). ¿Puede que te haya bloqueado fail2ban por intentos fallidos? Prueba desde otra red.'));
    return out('unknown', _t('No se puede conectar'), raw || p.error);
  }
  steps.push({ label: _t('Puerto {0} abierto', port), ok: true, detail: `${p.ms} ms` });
  const isSsh = p.banner && p.banner.startsWith('SSH-');
  steps.push({ label: _t('SSH responde'), ok: !!isSsh, detail: p.banner || _t('sin respuesta') });
  if (!isSsh) {
    return out(overloaded ? 'overload' : 'noBanner', overloaded ? _t('El puerto responde, pero el servidor está demasiado saturado para atender') : _t('El puerto {0} responde, pero no es SSH o no contesta', port),
      overloaded ? _t('Mira abajo cómo iba antes de caer.') : _t('El servidor puede estar saturado (sin memoria o CPU), o en ese puerto hay otro servicio.'));
  }
  if (ctx.wasOnline) return out('dropped', _t('Se cortó la conexión, pero SSH ya responde'), _t('Fue un corte momentáneo (red o reinicio de sshd). RaxoShell reconecta sola.'));
  return out('sshOk', _t('SSH responde, pero la conexión falla'), raw);
}

module.exports = { diagnose };
