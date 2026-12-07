// Cifrado de las copias en este Mac antes de guardarlas o subirlas (AES-256-GCM, clave derivada con scrypt).
// Formato: "RXBK1" | sal(16) | iv(12) | datos cifrados | etiqueta(16)
const crypto = require('crypto');
const { Transform } = require('stream');

const MAGIC = Buffer.from('RXBK1');
const key = (password, salt) => crypto.scryptSync(String(password), salt, 32, { N: 32768, r: 8, p: 1, maxmem: 128 * 1024 * 1024 });

function encryptStream(password) {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(password, salt), iv);
  let started = false;
  return new Transform({
    transform(chunk, _e, cb) {
      if (!started) { started = true; this.push(Buffer.concat([MAGIC, salt, iv])); }
      cb(null, c.update(chunk));
    },
    flush(cb) {
      if (!started) this.push(Buffer.concat([MAGIC, salt, iv]));
      this.push(c.final());
      this.push(c.getAuthTag());
      cb();
    },
  });
}

// Descifra; si la contraseña no es la correcta o el archivo está dañado, falla al final (etiqueta GCM).
function decryptStream(password) {
  let head = Buffer.alloc(0);
  let d = null;
  let tail = Buffer.alloc(0); // los últimos 16 bytes son la etiqueta
  return new Transform({
    transform(chunk, _e, cb) {
      try {
        if (!d) {
          head = Buffer.concat([head, chunk]);
          if (head.length < 33) return cb();
          if (!head.subarray(0, 5).equals(MAGIC)) return cb(Object.assign(new Error('No es una copia cifrada de RaxoShell'), { code: 'BAD_FORMAT' }));
          d = crypto.createDecipheriv('aes-256-gcm', key(password, head.subarray(5, 21)), head.subarray(21, 33));
          chunk = head.subarray(33);
        }
        const all = Buffer.concat([tail, chunk]);
        tail = all.subarray(Math.max(0, all.length - 16));
        cb(null, d.update(all.subarray(0, Math.max(0, all.length - 16))));
      } catch (e) { cb(e); }
    },
    flush(cb) {
      try {
        if (!d) return cb(new Error('Archivo vacío o dañado'));
        d.setAuthTag(tail);
        this.push(d.final());
        cb();
      } catch { cb(Object.assign(new Error('Contraseña incorrecta o copia dañada'), { code: 'BAD_PASSWORD' })); }
    },
  });
}

module.exports = { encryptStream, decryptStream };
