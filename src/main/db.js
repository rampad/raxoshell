// Postgres y Redis a través de túneles SSH.
const { _t, tn } = require('../i18n/i18n');
const { Client: PgClient, types } = require('pg');
const Redis = require('ioredis');
const ssh = require('./ssh');
const store = require('./store');

const MAX_ROWS = 2000;
const pgClients = new Map(); // `${id}:${db}` -> Promise<PgClient>
const redisClients = new Map(); // `${id}:${db}` -> Promise<Redis>

// ---------- Postgres ----------

// Fechas y horas tal como las devuelve Postgres (sin convertir a la zona del Mac).
for (const oid of [1082, 1083, 1114, 1184, 1266]) types.setTypeParser(oid, (v) => v);

function pgConf(id) {
  const s = store.getServer(id);
  if (!s.postgres || !s.postgres.enabled) throw new Error(_t('Postgres no está configurado en este servidor'));
  return s.postgres;
}

async function pgClient(id, db) {
  const conf = pgConf(id);
  const port = await ssh.tunnel(id, conf.host || '127.0.0.1', conf.port || 5432);
  return new PgClient({
    host: '127.0.0.1',
    port,
    user: conf.user,
    password: conf.password || undefined,
    database: db,
    ssl: false,
    query_timeout: 120000,
    connectionTimeoutMillis: 10000,
    application_name: 'RaxoShell',
  });
}

async function pg(id, database) {
  const conf = pgConf(id);
  const db = database || conf.database || 'postgres';
  const key = `${id}:${db}`;
  if (pgClients.has(key)) return pgClients.get(key);

  const p = (async () => {
    const client = await pgClient(id, db);
    const drop = () => pgClients.delete(key);
    client.on('error', drop);
    client.on('end', drop);
    await client.connect();
    // Nombres de tipos para mostrar y formatear cada columna.
    const t = await client.query('SELECT oid, typname FROM pg_type');
    client.typeNames = new Map(t.rows.map((r) => [Number(r.oid), r.typname]));
    return client;
  })();
  pgClients.set(key, p);
  p.catch(() => pgClients.delete(key));
  return p;
}

// Una consulta del editor no debe colarse dentro de la transacción de solo lectura de la vista de datos
// (comparten conexión): las operaciones de varias sentencias van en fila.
function locked(c, fn) {
  const run = (c._lock || Promise.resolve()).then(fn, fn);
  c._lock = run.catch(() => {});
  return run;
}

const qi = (x) => '"' + String(x).replace(/"/g, '""') + '"';

function serialize(v) {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return isNaN(v) ? String(v) : v.toISOString();
  if (Buffer.isBuffer(v)) return '\\x' + v.toString('hex').slice(0, 200) + (v.length > 100 ? '…' : '');
  if (typeof v === 'object') return JSON.stringify(v);
  return v;
}

function shape(client, res, ms, limit = MAX_ROWS) {
  const rows = (res.rows || []).slice(0, limit).map((row) => row.map(serialize));
  return {
    command: res.command,
    rowCount: res.rowCount,
    fields: (res.fields || []).map((f) => f.name),
    types: (res.fields || []).map((f) => client.typeNames?.get(f.dataTypeID) || ''),
    rows,
    truncated: (res.rows || []).length > limit,
    ms,
  };
}

async function pgDatabases(id) {
  const c = await pg(id);
  const r = await c.query(`SELECT datname, pg_database_size(datname) AS size FROM pg_database
                           WHERE NOT datistemplate AND datallowconn ORDER BY 1`);
  return r.rows.map((x) => ({ name: x.datname, size: Number(x.size) }));
}

async function pgTables(id, db) {
  const c = await pg(id, db);
  const r = await c.query(`
    SELECT n.nspname AS schema, c.relname AS name,
           CASE c.relkind WHEN 'r' THEN 'tabla' WHEN 'p' THEN 'tabla' WHEN 'v' THEN 'vista'
                          WHEN 'm' THEN 'vista mat.' WHEN 'f' THEN 'externa' END AS kind,
           c.reltuples::bigint AS estimate,
           CASE WHEN c.relkind IN ('r','p','m') THEN pg_total_relation_size(c.oid) END AS size,
           obj_description(c.oid, 'pg_class') AS comment
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r','p','v','m','f')
      AND n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%'
      AND NOT c.relispartition
    ORDER BY 1, 2`);
  return r.rows.map((x) => ({ ...x, estimate: Number(x.estimate), size: x.size === null ? null : Number(x.size) }));
}

async function pgColumns(id, db, schema, table) {
  const c = await pg(id, db);
  const r = await c.query(`
    SELECT a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type, t.typname AS base,
           NOT a.attnotnull AS nullable, pg_get_expr(d.adbin, d.adrelid) AS "default",
           col_description(a.attrelid, a.attnum) AS comment,
           EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = a.attrelid AND i.indisprimary AND a.attnum = ANY(i.indkey)) AS pk,
           (SELECT format('%s.%s(%s)', fn.nspname, fc.relname, fa.attname)
              FROM pg_constraint k
              JOIN pg_class fc ON fc.oid = k.confrelid JOIN pg_namespace fn ON fn.oid = fc.relnamespace
              JOIN pg_attribute fa ON fa.attrelid = k.confrelid AND fa.attnum = k.confkey[array_position(k.conkey, a.attnum)]
             WHERE k.conrelid = a.attrelid AND k.contype = 'f' AND a.attnum = ANY(k.conkey) LIMIT 1) AS fk
    FROM pg_attribute a
    JOIN pg_type t ON t.oid = a.atttypid
    LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    WHERE a.attrelid = (quote_ident($1) || '.' || quote_ident($2))::regclass AND a.attnum > 0 AND NOT a.attisdropped
    ORDER BY a.attnum`, [schema, table]);
  return r.rows;
}

// Funciones y procedimientos del usuario (sin las que instalan las extensiones, p. ej. PostGIS).
async function pgFunctions(id, db) {
  const c = await pg(id, db);
  const r = await c.query(`
    SELECT p.oid::int AS oid, n.nspname AS schema, p.proname AS name,
           pg_get_function_identity_arguments(p.oid) AS args,
           CASE WHEN p.prokind = 'p' THEN NULL ELSE pg_get_function_result(p.oid) END AS result,
           l.lanname AS lang, p.prokind AS kind, p.provolatile AS volatility, p.prosecdef AS secdef,
           obj_description(p.oid, 'pg_proc') AS comment,
           (SELECT count(*)::int FROM pg_trigger t WHERE t.tgfoid = p.oid AND NOT t.tgisinternal) AS triggers
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    JOIN pg_language l ON l.oid = p.prolang
    WHERE n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg_toast%'
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
    ORDER BY 2, 3, 4`);
  return r.rows;
}

// Todos los triggers de la base (de usuario, no los internos de las claves foráneas).
async function pgTriggers(id, db) {
  const c = await pg(id, db);
  const r = await c.query(`
    SELECT t.oid::int AS oid, n.nspname AS schema, cl.relname AS table, t.tgname AS name, t.tgenabled AS enabled,
           pg_get_triggerdef(t.oid, true) AS def, p.oid::int AS foid, pn.nspname AS fschema, p.proname AS func
    FROM pg_trigger t
    JOIN pg_class cl ON cl.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = cl.relnamespace
    JOIN pg_proc p ON p.oid = t.tgfoid
    JOIN pg_namespace pn ON pn.oid = p.pronamespace
    WHERE NOT t.tgisinternal AND n.nspname NOT IN ('pg_catalog', 'information_schema')
    ORDER BY 2, 3, 4`);
  return r.rows;
}

// Definición completa de una función y los triggers que la usan.
async function pgFunction(id, db, oid) {
  const c = await pg(id, db);
  const info = await c.query(`
    SELECT p.oid::int AS oid, n.nspname AS schema, p.proname AS name, pg_get_function_arguments(p.oid) AS args,
           CASE WHEN p.prokind = 'p' THEN NULL ELSE pg_get_function_result(p.oid) END AS result,
           l.lanname AS lang, p.prokind AS kind, p.provolatile AS volatility, p.prosecdef AS secdef,
           p.proparallel AS parallel, pg_get_userbyid(p.proowner) AS owner, obj_description(p.oid, 'pg_proc') AS comment,
           p.procost AS cost, p.prorows AS rows
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace JOIN pg_language l ON l.oid = p.prolang
    WHERE p.oid = $1`, [Number(oid)]);
  if (!info.rows.length) throw new Error(_t('La función ya no existe'));
  let def = null;
  try {
    def = (await c.query('SELECT pg_get_functiondef($1) AS d', [Number(oid)])).rows[0].d;
  } catch {
    def = null; // p. ej. funciones de agregado: no tienen definición de este tipo
  }
  const trg = await c.query(`
    SELECT t.tgname AS name, n.nspname AS schema, cl.relname AS table, t.tgenabled AS enabled, pg_get_triggerdef(t.oid, true) AS def
    FROM pg_trigger t JOIN pg_class cl ON cl.oid = t.tgrelid JOIN pg_namespace n ON n.oid = cl.relnamespace
    WHERE t.tgfoid = $1 AND NOT t.tgisinternal ORDER BY 2, 3, 1`, [Number(oid)]);
  return { ...info.rows[0], def, triggers: trg.rows };
}

// ---------- Triggers y funciones: activar, desactivar, eliminar ----------
// Sentencias simples, sin CASCADE: si Postgres no lo permite (permisos, dependencias), el error se muestra tal cual.

async function pgTriggerSet(id, db, schema, table, name, enable) {
  const c = await pg(id, db);
  await locked(c, () => c.query(`ALTER TABLE ${qi(schema)}.${qi(table)} ${enable ? 'ENABLE' : 'DISABLE'} TRIGGER ${qi(name)}`));
}

// USER = solo los triggers del usuario (no los internos de las claves foráneas, que requieren superusuario).
async function pgTriggersSetAll(id, db, schema, table, enable) {
  const c = await pg(id, db);
  await locked(c, () => c.query(`ALTER TABLE ${qi(schema)}.${qi(table)} ${enable ? 'ENABLE' : 'DISABLE'} TRIGGER USER`));
}

async function pgDropTrigger(id, db, schema, table, name) {
  const c = await pg(id, db);
  return locked(c, async () => {
    const r = await c.query(`SELECT pg_get_triggerdef(t.oid, true) AS def FROM pg_trigger t
      WHERE t.tgrelid = $1::regclass AND t.tgname = $2 AND NOT t.tgisinternal`, [`${qi(schema)}.${qi(table)}`, name]);
    if (!r.rows.length) throw new Error(_t('El trigger ya no existe'));
    await c.query(`DROP TRIGGER ${qi(name)} ON ${qi(schema)}.${qi(table)}`);
    return { def: r.rows[0].def + ';' };
  });
}

async function pgDropFunction(id, db, oid) {
  const c = await pg(id, db);
  return locked(c, async () => {
    const r = await c.query(`
      SELECT format('%I.%I(%s)', n.nspname, p.proname, pg_get_function_identity_arguments(p.oid)) AS sig, p.prokind AS kind,
             (SELECT count(*)::int FROM pg_trigger t WHERE t.tgfoid = p.oid AND NOT t.tgisinternal) AS triggers
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE p.oid = $1`, [Number(oid)]);
    if (!r.rows.length) throw new Error(_t('La función ya no existe'));
    const f = r.rows[0];
    if (f.triggers) throw new Error(_t('La usan {0} trigger(s). Elimínalos primero.', f.triggers));
    let def = null;
    try { def = (await c.query('SELECT pg_get_functiondef($1) AS d', [Number(oid)])).rows[0].d; } catch { /* agregados */ }
    await c.query(`DROP ${f.kind === 'p' ? 'PROCEDURE' : f.kind === 'a' ? 'AGGREGATE' : 'FUNCTION'} ${f.sig}`);
    return { def: def ? def.trim() + ';' : null, sig: f.sig };
  });
}

// Estructura e información de una tabla: columnas, índices, restricciones, referencias y estadísticas.
async function pgTableInfo(id, db, schema, table) {
  const c = await pg(id, db);
  const rel = `${qi(schema)}.${qi(table)}`;
  const columns = await pgColumns(id, db, schema, table);
  const idx = await c.query(`
    SELECT i.relname AS name, pg_get_indexdef(x.indexrelid) AS def, x.indisunique AS unique, x.indisprimary AS primary,
           pg_relation_size(x.indexrelid) AS size, s.idx_scan AS scans
    FROM pg_index x JOIN pg_class i ON i.oid = x.indexrelid
    LEFT JOIN pg_stat_user_indexes s ON s.indexrelid = x.indexrelid
    WHERE x.indrelid = $1::regclass ORDER BY x.indisprimary DESC, i.relname`, [rel]);
  const cons = await c.query(`
    SELECT conname AS name, contype AS type, pg_get_constraintdef(oid) AS def
    FROM pg_constraint WHERE conrelid = $1::regclass ORDER BY contype, conname`, [rel]);
  const refs = await c.query(`
    SELECT n.nspname AS schema, cl.relname AS table, k.conname AS name, pg_get_constraintdef(k.oid) AS def
    FROM pg_constraint k JOIN pg_class cl ON cl.oid = k.conrelid JOIN pg_namespace n ON n.oid = cl.relnamespace
    WHERE k.confrelid = $1::regclass AND k.contype = 'f' ORDER BY 1, 2`, [rel]);
  const trg = await c.query(`
    SELECT t.tgname AS name, t.tgenabled AS enabled, pg_get_triggerdef(t.oid, true) AS def,
           p.oid::int AS foid, pn.nspname AS fschema, p.proname AS func
    FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid JOIN pg_namespace pn ON pn.oid = p.pronamespace
    WHERE t.tgrelid = $1::regclass AND NOT t.tgisinternal ORDER BY t.tgname`, [rel]);
  const st = await c.query(`
    SELECT c.relkind AS kind, c.reltuples::bigint AS estimate,
           pg_total_relation_size(c.oid) AS total, pg_relation_size(c.oid) AS table, pg_indexes_size(c.oid) AS indexes,
           obj_description(c.oid, 'pg_class') AS comment,
           s.n_live_tup AS live, s.n_dead_tup AS dead, s.seq_scan, s.idx_scan, s.n_tup_ins AS inserts,
           s.n_tup_upd AS updates, s.n_tup_del AS deletes,
           s.last_vacuum, s.last_autovacuum, s.last_analyze, s.last_autoanalyze,
           CASE WHEN c.relkind IN ('v','m') THEN pg_get_viewdef(c.oid, true) END AS viewdef
    FROM pg_class c LEFT JOIN pg_stat_user_tables s ON s.relid = c.oid
    WHERE c.oid = $1::regclass`, [rel]);
  const num = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, /^\d+$/.test(v) && k !== 'comment' && k !== 'viewdef' ? Number(v) : v]));
  return {
    columns,
    indexes: idx.rows.map(num),
    constraints: cons.rows,
    referencedBy: refs.rows,
    triggers: trg.rows,
    stats: num(st.rows[0] || {}),
  };
}

const RAW = { getTypeParser: () => (v) => v };

const OPS = {
  '=': '= $', '!=': '<> $', '>': '> $', '<': '< $', '>=': '>= $', '<=': '<= $',
  contains: 'ILIKE $', starts: 'ILIKE $', null: 'IS NULL', notnull: 'IS NOT NULL',
};

// Navegar por los datos de una tabla con paginación, orden y filtros. Siempre en transacción de solo lectura.
async function pgBrowse(id, db, schema, table, opt = {}) {
  const c = await pg(id, db);
  const limit = Math.min(Math.max(Number(opt.limit) || 100, 1), 1000);
  const offset = Math.max(Number(opt.offset) || 0, 0);
  const params = [];
  const where = [];
  for (const f of opt.filters || []) {
    const op = OPS[f.op];
    if (!op || !f.col) continue;
    const col = `${qi(f.col)}::text`;
    if (f.op === 'null' || f.op === 'notnull') { where.push(`${qi(f.col)} ${op}`); continue; }
    let v = String(f.value ?? '');
    if (f.op === 'contains') v = `%${v.replace(/[\\%_]/g, '\\$&')}%`;
    if (f.op === 'starts') v = `${v.replace(/[\\%_]/g, '\\$&')}%`;
    params.push(v);
    where.push(`${col} ${op}${params.length}`);
  }
  if (opt.where && opt.where.trim()) where.push(`(${opt.where})`);
  let order = opt.orderBy ? ` ORDER BY ${qi(opt.orderBy)} ${opt.orderDir === 'desc' ? 'DESC' : 'ASC'} NULLS LAST` : '';
  if (!order) {
    // Sin orden elegido: por clave primaria, para que las filas no cambien de sitio al editarlas.
    const pk = await c.query(`SELECT a.attname FROM pg_index i
      JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
      WHERE i.indrelid = $1::regclass AND i.indisprimary ORDER BY array_position(i.indkey, a.attnum)`, [`${qi(schema)}.${qi(table)}`]);
    if (pk.rows.length) order = ` ORDER BY ${pk.rows.map((x) => qi(x.attname)).join(', ')}`;
  }
  const whereSql = where.length ? ` WHERE ${where.join(' AND ')}` : '';
  const sql = `SELECT * FROM ${qi(schema)}.${qi(table)}${whereSql}${order} LIMIT ${limit + 1} OFFSET ${offset}`;
  return locked(c, async () => {
  const t0 = Date.now();
  await c.query('BEGIN READ ONLY');
  try {
    // Valores en su forma de texto de Postgres: se muestran tal cual y al editarlos vuelven exactos.
    const res = await c.query({ text: sql, values: params, rowMode: 'array', types: RAW });
    let count = null;
    if (opt.count) {
      await c.query("SET LOCAL statement_timeout = '8s'");
      const r = await c.query({ text: `SELECT count(*) FROM ${qi(schema)}.${qi(table)}${whereSql}`, values: params });
      count = Number(r.rows[0].count);
    }
    await c.query('COMMIT');
    const out = shape(c, res, Date.now() - t0, limit);
    out.hasMore = res.rows.length > limit;
    out.count = count;
    out.sql = sql;
    return out;
  } catch (err) {
    await c.query('ROLLBACK').catch(() => {});
    if (/statement timeout/i.test(err.message)) throw new Error(_t('Contar las filas tardó demasiado (más de 8 s)'));
    throw err;
  }
  });
}

// Aplica cambios de la rejilla (editar, borrar, insertar) en UNA transacción.
// Cada UPDATE/DELETE debe afectar exactamente a una fila; si no, se deshace todo.
async function pgApply(id, db, schema, table, ops) {
  const c = await pg(id, db);
  const cols = await pgColumns(id, db, schema, table);
  const type = Object.fromEntries(cols.map((x) => [x.name, x.type]));
  const pk = cols.filter((x) => x.pk).map((x) => x.name);
  if (!pk.length && ops.some((o) => o.type !== 'insert')) throw new Error(_t('La tabla no tiene clave primaria: no se puede editar ni borrar filas de forma segura'));
  const rel = `${qi(schema)}.${qi(table)}`;
  const col = (name) => {
    if (!(name in type)) throw new Error(_t('Columna desconocida: {0}', name));
    return qi(name);
  };
  const stmts = [];
  for (const o of ops) {
    const params = [];
    const val = (name, v) => {
      if (v === null) return 'NULL';
      params.push(String(v));
      return `$${params.length}::${type[name]}`;
    };
    const where = () => pk.map((k) => {
      if (!o.pk || !(k in o.pk)) throw new Error(_t('Falta la clave primaria de la fila'));
      return o.pk[k] === null ? `${qi(k)} IS NULL` : `${qi(k)} = ${val(k, o.pk[k])}`;
    }).join(' AND ');
    if (o.type === 'update') {
      const sets = Object.entries(o.set || {}).map(([k, v]) => `${col(k)} = ${val(k, v)}`);
      if (!sets.length) continue;
      stmts.push({ text: `UPDATE ${rel} SET ${sets.join(', ')} WHERE ${where()}`, values: params, one: true });
    } else if (o.type === 'delete') {
      stmts.push({ text: `DELETE FROM ${rel} WHERE ${where()}`, values: params, one: true });
    } else if (o.type === 'deleteMany') {
      // Una sola sentencia para muchas filas (con la latencia de la red, una por fila sería lentísimo).
      const list = o.pks || [];
      if (!list.length) continue;
      let cond;
      if (pk.length === 1) {
        const k = pk[0];
        if (list.some((x) => !(k in x) || x[k] === null)) throw new Error(_t('Falta la clave primaria de alguna fila'));
        params.push(list.map((x) => String(x[k])));
        cond = `${qi(k)} = ANY($1::${type[k]}[])`;
      } else {
        cond = list.map((x) => {
          if (pk.some((k) => !(k in x))) throw new Error(_t('Falta la clave primaria de alguna fila'));
          return '(' + pk.map((k) => (x[k] === null ? `${qi(k)} IS NULL` : `${qi(k)} = ${val(k, x[k])}`)).join(' AND ') + ')';
        }).join(' OR ');
      }
      stmts.push({ text: `DELETE FROM ${rel} WHERE ${cond}`, values: params, expect: new Set(list.map((x) => JSON.stringify(pk.map((k) => x[k])))).size });
    } else if (o.type === 'insert') {
      const keys = Object.keys(o.values || {});
      stmts.push({
        text: keys.length
          ? `INSERT INTO ${rel} (${keys.map(col).join(', ')}) VALUES (${keys.map((k) => val(k, o.values[k])).join(', ')})`
          : `INSERT INTO ${rel} DEFAULT VALUES`,
        values: params,
      });
    }
  }
  return locked(c, async () => {
    await c.query('BEGIN');
    try {
      let n = 0;
      for (const st of stmts) {
        const r = await c.query({ text: st.text, values: st.values });
        if (st.expect !== undefined && r.rowCount !== st.expect) {
          throw new Error(_t('Se esperaba borrar {0} filas pero la condición afectaba a {1} (¿alguien las cambió o eliminó?). No se guardó nada.', st.expect, r.rowCount));
        }
        if (st.one && r.rowCount !== 1) {
          throw new Error(r.rowCount === 0
            ? _t('Una de las filas ya no existe (¿la cambió o eliminó alguien?). No se guardó nada.')
            : _t('La condición afectaba a {0} filas en lugar de 1. No se guardó nada.', r.rowCount));
        }
        n += r.rowCount;
      }
      await c.query('COMMIT');
      return { statements: stmts.length, rows: n };
    } catch (err) {
      await c.query('ROLLBACK').catch(() => {});
      throw err;
    }
  });
}

// Todas las conexiones de clientes al servidor Postgres (todas las bases).
async function pgConnections(id, db) {
  const mon = await pgClient(id, db);
  await mon.connect();
  try {
    const [rows, lim] = await Promise.all([
      mon.query(`SELECT a.pid, a.usename AS user, a.datname AS db, a.application_name AS app,
                   a.client_addr::text AS addr, a.client_hostname AS host, a.client_port AS port, s.ssl,
                   a.state, a.wait_event_type AS wait, a.wait_event, left(a.query, 2000) AS query,
                   extract(epoch FROM now() - a.backend_start)::float AS age,
                   extract(epoch FROM now() - a.state_change)::float AS since,
                   extract(epoch FROM now() - a.xact_start)::float AS xact
                 FROM pg_stat_activity a LEFT JOIN pg_stat_ssl s ON s.pid = a.pid
                 WHERE a.backend_type = 'client backend' AND a.pid <> pg_backend_pid()
                 ORDER BY a.backend_start`),
      mon.query(`SELECT current_setting('max_connections')::int AS max,
                   current_setting('superuser_reserved_connections')::int AS reserved`),
    ]);
    return { list: rows.rows, max: lim.rows[0].max, reserved: lim.rows[0].reserved };
  } finally {
    mon.end().catch(() => {});
  }
}

async function pgQuery(id, db, sql) {
  const c = await pg(id, db);
  const t0 = Date.now();
  let res = await locked(c, () => c.query({ text: sql, rowMode: 'array' }));
  const ms = Date.now() - t0;
  // Varias sentencias: mostrar la última que devuelve filas (o la última).
  if (Array.isArray(res)) res = [...res].reverse().find((r) => r.fields && r.fields.length) || res[res.length - 1];
  return shape(c, res, ms);
}

// Detiene la consulta en curso de RaxoShell en esa base (abre una conexión aparte para pedirlo).
async function pgCancel(id, db) {
  const key = `${id}:${db}`;
  if (!pgClients.has(key)) return false;
  const busy = await pgClients.get(key);
  const other = await pgClient(id, db);
  await other.connect();
  try {
    await other.query('SELECT pg_cancel_backend($1)', [busy.processID]);
    return true;
  } finally {
    other.end().catch(() => {});
  }
}

// Panorama de la base: tamaño, conexiones, caché, tablas más grandes y consultas activas.
async function pgOverview(id, db) {
  const conf = pgConf(id);
  const c = await pg(id, db);
  // Va en una conexión aparte para no esperar detrás de una consulta larga del editor.
  const mon = await pgClient(id, db);
  await mon.connect();
  try {
    const [info, conns, top, act] = await Promise.all([
      mon.query(`SELECT version() AS version, pg_database_size(current_database()) AS size,
                   current_setting('max_connections')::int AS max_conn,
                   extract(epoch FROM now() - pg_postmaster_start_time())::float AS uptime,
                   d.xact_commit, d.xact_rollback, d.blks_hit, d.blks_read, d.deadlocks, d.temp_bytes
                 FROM pg_stat_database d WHERE d.datname = current_database()`),
      mon.query(`SELECT coalesce(state, 'otro') AS state, count(*)::int AS n FROM pg_stat_activity
                 WHERE backend_type = 'client backend' GROUP BY 1`),
      mon.query(`SELECT n.nspname AS schema, c.relname AS name, pg_total_relation_size(c.oid) AS size, c.reltuples::bigint AS rows
                 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                 WHERE c.relkind IN ('r','p','m') AND n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%'
                 ORDER BY 3 DESC LIMIT 10`),
      mon.query(`SELECT pid, usename AS user, datname AS db, application_name AS app, client_addr::text AS client,
                   state, wait_event_type AS wait, extract(epoch FROM now() - query_start)::float AS secs,
                   left(query, 2000) AS query, pid = $1 AS mine
                 FROM pg_stat_activity
                 WHERE backend_type = 'client backend' AND pid <> pg_backend_pid() AND state IS DISTINCT FROM 'idle'
                 ORDER BY query_start NULLS LAST`, [c.processID]),
    ]);
    const i = info.rows[0];
    const hit = Number(i.blks_hit), read = Number(i.blks_read);
    return {
      version: i.version.split(' on ')[0].replace(/,.*$/, ''),
      size: Number(i.size),
      maxConn: i.max_conn,
      uptime: i.uptime,
      commits: Number(i.xact_commit),
      rollbacks: Number(i.xact_rollback),
      cacheHit: hit + read ? (hit / (hit + read)) * 100 : null,
      deadlocks: Number(i.deadlocks),
      tempBytes: Number(i.temp_bytes),
      conns: Object.fromEntries(conns.rows.map((r) => [r.state, r.n])),
      top: top.rows.map((r) => ({ ...r, size: Number(r.size), rows: Number(r.rows) })),
      activity: act.rows,
      user: conf.user,
    };
  } finally {
    mon.end().catch(() => {});
  }
}

async function pgKill(id, db, pid, terminate = false) {
  const c = await pgClient(id, db); // conexión aparte: no espera detrás de otra consulta
  await c.connect();
  try {
    const r = await c.query(`SELECT ${terminate ? 'pg_terminate_backend' : 'pg_cancel_backend'}($1) AS ok`, [Number(pid)]);
    if (!r.rows[0].ok) throw new Error(_t('No se pudo (¿permisos insuficientes?)'));
  } finally {
    c.end().catch(() => {});
  }
}

// ---------- Redis ----------

function redisConf(id) {
  const s = store.getServer(id);
  if (!s.redis || !s.redis.enabled) throw new Error(_t('Redis no está configurado en este servidor'));
  return s.redis;
}

async function redis(id, db = 0) {
  const key = `${id}:${db}`;
  if (redisClients.has(key)) return redisClients.get(key);
  const conf = redisConf(id);
  const p = (async () => {
    const port = await ssh.tunnel(id, conf.host || '127.0.0.1', conf.port || 6379);
    const client = new Redis({
      host: '127.0.0.1',
      port,
      username: conf.username || undefined,
      password: conf.password || undefined,
      db: Number(db) || 0,
      lazyConnect: true,
      connectTimeout: 10000,
      maxRetriesPerRequest: 1,
      retryStrategy: () => null,
      enableOfflineQueue: false,
    });
    const drop = () => redisClients.delete(key);
    client.on('end', drop);
    client.on('error', () => {});
    await client.connect();
    return client;
  })();
  redisClients.set(key, p);
  p.catch(() => redisClients.delete(key));
  return p;
}

async function redisInfo(id) {
  const c = await redis(id, 0);
  // Un solo viaje: INFO + CONFIG GET en la misma tubería.
  const [[, info], [cfgErr, cfg]] = await c.pipeline().info().config('GET', 'databases').exec();
  const out = { dbs: [], version: '', memory: '', clients: '' };
  for (const line of info.split('\r\n')) {
    let m;
    if ((m = line.match(/^db(\d+):keys=(\d+)/))) out.dbs.push({ db: Number(m[1]), keys: Number(m[2]) });
    if ((m = line.match(/^redis_version:(.+)/))) out.version = m[1];
    if ((m = line.match(/^used_memory_human:(.+)/))) out.memory = m[1];
    if ((m = line.match(/^connected_clients:(.+)/))) out.clients = m[1];
  }
  out.totalDbs = (!cfgErr && Number(cfg?.[1])) || 16; // CONFIG puede estar deshabilitado
  return out;
}

async function redisScan(id, db, pattern, cursor = '0') {
  const c = await redis(id, db);
  const [next, keys] = await c.scan(cursor, 'MATCH', pattern || '*', 'COUNT', 500);
  const pipe = c.pipeline();
  for (const k of keys) pipe.type(k).pttl(k);
  const res = keys.length ? await pipe.exec() : [];
  const items = keys.map((k, i) => ({ key: k, type: res[i * 2][1], ttl: res[i * 2 + 1][1] }));
  items.sort((a, b) => a.key.localeCompare(b.key));
  return { cursor: next, items };
}

async function redisGet(id, db, key) {
  const c = await redis(id, db);
  const LIMIT = 1000;
  // 2 viajes en total: [TYPE, PTTL] y luego [longitud, valor] en tuberías.
  const [[, type], [, ttl]] = await c.pipeline().type(key).pttl(key).exec();
  const p = c.pipeline();
  switch (type) {
    case 'string': p.strlen(key).getrange(key, 0, 1024 * 1024 - 1); break;
    case 'hash': p.hlen(key).hscan(key, 0, 'COUNT', LIMIT); break;
    case 'list': p.llen(key).lrange(key, 0, LIMIT - 1); break;
    case 'set': p.scard(key).sscan(key, 0, 'COUNT', LIMIT); break;
    case 'zset': p.zcard(key).zrange(key, 0, LIMIT - 1, 'WITHSCORES'); break;
    case 'stream': p.xlen(key).xrevrange(key, '+', '-', 'COUNT', 100); break;
    case 'none': throw new Error(_t('La clave ya no existe'));
    default: return { key, type, ttl, length: null, value: _t('(tipo {0} no soportado en el visor)', type) };
  }
  const [[e1, length], [e2, raw]] = await p.exec();
  if (e1 || e2) throw e1 || e2;
  let value;
  if (type === 'string' || type === 'list') value = raw;
  else if (type === 'hash') value = pairs(raw[1]);
  else if (type === 'set') value = raw[1];
  else if (type === 'zset') value = pairs(raw);
  else value = raw.map(([eid, fields]) => [eid, JSON.stringify(Object.fromEntries(pairs(fields)))]);
  return { key, type, ttl, length, value };
}

function pairs(flat) {
  const out = [];
  for (let i = 0; i < flat.length; i += 2) out.push([flat[i], flat[i + 1]]);
  return out;
}

async function redisSetString(id, db, key, value) {
  const c = await redis(id, db);
  await c.set(key, value, 'KEEPTTL');
}

async function redisDelete(id, db, key) {
  const c = await redis(id, db);
  return c.del(key);
}

// Divide una línea estilo redis-cli respetando comillas.
function splitArgs(line) {
  const args = [];
  const re = /"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|(\S+)/g;
  let m;
  while ((m = re.exec(line))) {
    if (m[1] !== undefined) args.push(m[1].replace(/\\(.)/g, (_, ch) => ({ n: '\n', t: '\t', r: '\r' }[ch] ?? ch)));
    else if (m[2] !== undefined) args.push(m[2].replace(/\\'/g, "'"));
    else args.push(m[3]);
  }
  return args;
}

function formatReply(r, indent = '') {
  if (r === null || r === undefined) return indent + '(nil)';
  if (Array.isArray(r)) {
    if (!r.length) return indent + _t('(lista vacía)');
    return r.map((x, i) => {
      const inner = formatReply(x, '').split('\n');
      const head = `${indent}${i + 1}) `;
      return head + inner[0] + inner.slice(1).map((l) => '\n' + ' '.repeat(head.length) + l).join('');
    }).join('\n');
  }
  if (typeof r === 'number') return `${indent}(integer) ${r}`;
  if (Buffer.isBuffer(r)) r = r.toString();
  if (r instanceof Error) return `${indent}(error) ${r.message}`;
  if (typeof r === 'object') return formatReply(Object.entries(r).flat(), indent); // HGETALL, etc.
  return indent + (typeof r === 'string' && r.includes('\n') ? r : JSON.stringify(r));
}

async function redisCommand(id, db, line) {
  const args = splitArgs(line);
  if (!args.length) return '';
  const cmd = args[0].toUpperCase();
  if (['SUBSCRIBE', 'PSUBSCRIBE', 'MONITOR', 'SYNC', 'PSYNC'].includes(cmd)) {
    throw new Error(_t('{0} no está soportado en la consola', cmd));
  }
  if (cmd === 'SELECT') throw new Error(_t('Usa el selector de base de datos de arriba para cambiar de DB'));
  const c = await redis(id, db);
  const reply = await c.call(args[0], ...args.slice(1));
  return formatReply(reply);
}

// ---------- Cierre ----------

async function closeServer(id) {
  for (const map of [pgClients, redisClients]) {
    for (const [key, p] of map) {
      if (!key.startsWith(id + ':')) continue;
      map.delete(key);
      p.then((c) => (c instanceof Redis ? c.disconnect() : c.end())).catch(() => {});
    }
  }
}

module.exports = {
  pgDatabases, pgTables, pgColumns, pgFunctions, pgTriggers, pgFunction,
  pgTriggerSet, pgTriggersSetAll, pgDropTrigger, pgDropFunction, pgTableInfo, pgBrowse, pgQuery, pgCancel, pgOverview, pgKill, pgApply, pgConnections,
  redisInfo, redisScan, redisGet, redisSetString, redisDelete, redisCommand,
  closeServer, splitArgs, formatReply,
};
