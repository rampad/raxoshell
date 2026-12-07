// Cliente S3 mínimo (firma AWS v4) para Backblaze B2, Cloudflare R2, Amazon S3, Wasabi, MinIO…
// Subida por partes (para archivos de cualquier tamaño, sin saber el tamaño de antemano), listar, descargar y borrar.
const https = require('https');
const http = require('http');
const crypto = require('crypto');
const { Writable } = require('stream');

const sha256 = (d) => crypto.createHash('sha256').update(d).digest('hex');
const hmac = (k, d) => crypto.createHmac('sha256', k).update(d).digest();
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
const encPath = (p) => p.split('/').map(enc).join('/');

// cfg: { endpoint, region, bucket, accessKey, secretKey, pathStyle, prefix }
function client(cfg) {
  const ep = new URL(/^https?:\/\//.test(cfg.endpoint) ? cfg.endpoint : `https://${cfg.endpoint}`);
  const region = cfg.region || 'auto';
  const pathStyle = cfg.pathStyle !== false;
  const host = pathStyle ? ep.host : `${cfg.bucket}.${ep.host}`;
  const basePath = pathStyle ? `/${enc(cfg.bucket)}` : '';

  function sign(method, key, query = {}, headers = {}, payloadHash = 'UNSIGNED-PAYLOAD') {
    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
    const day = amzDate.slice(0, 8);
    const path = basePath + (key ? '/' + encPath(key) : '/');
    const qs = Object.keys(query).sort().map((k) => `${enc(k)}=${enc(String(query[k]))}`).join('&');
    const h = { host, 'x-amz-date': amzDate, 'x-amz-content-sha256': payloadHash, ...headers };
    const names = Object.keys(h).map((k) => k.toLowerCase()).sort();
    const lower = Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), String(v).trim()]));
    const canonical = [method, path, qs, names.map((k) => `${k}:${lower[k]}\n`).join(''), names.join(';'), payloadHash].join('\n');
    const scope = `${day}/${region}/s3/aws4_request`;
    const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonical)].join('\n');
    const kSign = hmac(hmac(hmac(hmac('AWS4' + cfg.secretKey, day), region), 's3'), 'aws4_request');
    h.authorization = `AWS4-HMAC-SHA256 Credential=${cfg.accessKey}/${scope}, SignedHeaders=${names.join(';')}, Signature=${hmac(kSign, toSign).toString('hex')}`;
    return { path: path + (qs ? '?' + qs : ''), headers: h };
  }

  function request(method, key, { query, headers, body, stream = false } = {}) {
    const payloadHash = body ? sha256(body) : 'UNSIGNED-PAYLOAD';
    const s = sign(method, key, query, { ...(headers || {}), ...(body ? { 'content-length': body.length } : {}) }, payloadHash);
    const mod = ep.protocol === 'http:' ? http : https;
    return new Promise((resolve, reject) => {
      const req = mod.request({ method, host: host.split(':')[0], port: ep.port || undefined, path: s.path, headers: s.headers, timeout: 120000 }, (res) => {
        if (stream && res.statusCode < 300) return resolve(res);
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          if (res.statusCode >= 300) {
            const code = (text.match(/<Code>([^<]+)/) || [])[1] || `HTTP ${res.statusCode}`;
            const msg = (text.match(/<Message>([^<]+)/) || [])[1] || '';
            return reject(Object.assign(new Error(`S3: ${code}${msg ? ' · ' + msg : ''}`), { code, status: res.statusCode }));
          }
          resolve({ text, headers: res.headers });
        });
      });
      req.on('timeout', () => req.destroy(new Error('S3: tiempo de espera agotado')));
      req.on('error', reject);
      if (body) req.write(body);
      req.end();
    });
  }

  const full = (key) => (cfg.prefix ? cfg.prefix.replace(/\/+$/, '') + '/' : '') + key;

  return {
    // Crea el bucket (por si el proveedor lo permite con estas claves)
    async createBucket() { await request('PUT', ''); },
    // Comprueba credenciales y bucket
    async test() { await request('GET', '', { query: { 'list-type': 2, 'max-keys': 1, prefix: full('') } }); },

    async list(prefix) {
      const out = [];
      let token;
      do {
        const q = { 'list-type': 2, prefix: full(prefix) };
        if (token) q['continuation-token'] = token;
        const { text } = await request('GET', '', { query: q });
        for (const m of text.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
          const key = (m[1].match(/<Key>([^<]+)/) || [])[1];
          const size = Number((m[1].match(/<Size>(\d+)/) || [])[1] || 0);
          if (key) out.push({ key: key.slice(full('').length), size });
        }
        token = (text.match(/<NextContinuationToken>([^<]+)/) || [])[1];
      } while (token);
      return out;
    },

    async get(key) { return request('GET', full(key), { stream: true }); },
    async remove(key) { await request('DELETE', full(key)); },
    async putSmall(key, buf) { await request('PUT', full(key), { body: Buffer.from(buf) }); },

    // Flujo de escritura: subida por partes de 16 MB. done() resuelve al terminar.
    writer(key) {
      const PART = 16 * 1024 * 1024;
      const parts = [];
      let buf = [];
      let size = 0;
      let uploadId = null;
      let n = 0;
      const k = full(key);
      const flush = async (last) => {
        const body = Buffer.concat(buf);
        buf = []; size = 0;
        if (!uploadId) {
          if (last) { await request('PUT', k, { body }); return; } // archivo pequeño: una sola petición
          const { text } = await request('POST', k, { query: { uploads: '' } });
          uploadId = (text.match(/<UploadId>([^<]+)/) || [])[1];
        }
        if (!body.length && last) return;
        const partNumber = ++n;
        const { headers } = await request('PUT', k, { query: { partNumber, uploadId }, body });
        parts.push({ partNumber, etag: headers.etag });
      };
      const w = new Writable({
        write(chunk, _e, cb) { buf.push(chunk); size += chunk.length; if (size >= PART) flush(false).then(() => cb(), cb); else cb(); },
        final(cb) {
          flush(true).then(async () => {
            if (uploadId) {
              const xml = '<CompleteMultipartUpload>' + parts.map((p) => `<Part><PartNumber>${p.partNumber}</PartNumber><ETag>${p.etag}</ETag></Part>`).join('') + '</CompleteMultipartUpload>';
              await request('POST', k, { query: { uploadId }, body: Buffer.from(xml) });
            }
            cb();
          }).catch(async (e) => { if (uploadId) await request('DELETE', k, { query: { uploadId } }).catch(() => {}); cb(e); });
        },
      });
      return w;
    },
  };
}

module.exports = { client };
