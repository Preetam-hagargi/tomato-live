import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import jwt from '@fastify/jwt';
import rateLimit from '@fastify/rate-limit';
import { config } from '../../src/config.js';
import { migrate, pool, query } from '../../src/lib/db.js';
import { errorHandler } from '../../src/lib/errors.js';
import { requireRole } from '../../src/lib/auth.js';
import demoRoutes from '../../src/modules/demo/routes.js';

const url = '/api/demo/session';
const create = (app, payload = {}) => app.inject({ method: 'POST', url, payload });

async function build(t, enabled) {
 const previous = config.enableDemo;
 const app = Fastify({ trustProxy: true, ajv: { customOptions: { removeAdditional: false } } });
 t.after(async () => {
  config.enableDemo = previous;
  await app.close();
 });
 config.enableDemo = enabled;
 app.setErrorHandler(errorHandler);
 await app.register(jwt, { secret: randomUUID(), sign: { expiresIn: '12h' } });
 await app.register(rateLimit, { keyGenerator: req => req.headers.authorization ?? req.ip });
 await app.register(demoRoutes);
 app.get('/protected', { onRequest: requireRole() }, async () => ({ ok: true }));
 return app;
}

test('disabled demo does not register a session route', async t => {
 assert.equal((await create(await build(t, false))).statusCode, 404);
});

test('demo sessions on temporary PostgreSQL tables', async t => {
 // This test file runs in its own process. Only pg_temp is writable via unqualified SQL.
 pool.options.max = 1;
 pool.options.options = '-c search_path=pg_temp';
 t.after(() => pool.end());
 assert.equal((await query('SHOW search_path')).rows[0].search_path, 'pg_temp');

 await t.test('fresh migration is repeatable', async () => {
  await migrate();
  await migrate();
  assert.equal((await query('SELECT demo_session_id FROM users')).rowCount, 0);
 });

 await t.test('upgrade preserves an existing user and enforces the nullable FK', async () => {
  // Exercise a second schema in an independent temporary connection.
  const client = new (await import('pg')).default.Client({
   connectionString: config.databaseUrl, options: '-c search_path=pg_temp',
  });
  await client.connect();
  try {
   assert.equal((await client.query('SHOW search_path')).rows[0].search_path, 'pg_temp');
   const { readFile } = await import('node:fs/promises');
   const sql = await readFile(new URL('../../src/db/schema.sql', import.meta.url), 'utf8');
   await client.query(sql.slice(0, sql.indexOf('CREATE TABLE IF NOT EXISTS demo_sessions')));
   const { rows: [old] } = await client.query(
    "INSERT INTO users(role,name) VALUES ('customer','Existing') RETURNING *");
   await client.query(sql);
   await client.query(sql);
   assert.deepEqual((await client.query('SELECT * FROM users')).rows,
    [{ ...old, demo_session_id: null }]);
   await assert.rejects(client.query('UPDATE users SET demo_session_id = gen_random_uuid()'),
    { code: '23503' });
  } finally {
   await client.end();
  }
 });

 const app = await build(t, true);
 const check = token => app.inject({ url: '/protected', headers: { authorization: 'Bearer ' + token } });
 const sessions = [];
 await t.test('two sessions have disjoint actors, verified claims and bounded expiry', async () => {
  const ids = new Set();
  for (let i = 0; i < 2; i++) {
   const response = await create(app);
   assert.equal(response.statusCode, 201);
   assert.equal(response.headers['cache-control'], 'no-store');
   const s = response.json();
   sessions.push(s);
   assert.deepEqual(Object.keys(s).sort(), ['customer','demo_admin','expires_at','restaurant','riders','session_id']);
   assert.equal(s.riders.length, 2);
   ids.add(s.session_id);
   ids.add(s.demo_admin.id);
   const admin = app.jwt.verify(s.demo_admin.token);
   assert.equal(admin.sub, s.demo_admin.id);
   assert.equal(admin.role, 'demo_admin');
   assert.equal(admin.demo_session_id, s.session_id);
   assert.equal(admin.exp, Math.floor(Date.parse(s.expires_at) / 1000));
   assert.equal((await check(s.demo_admin.token)).statusCode, 200);
   for (const actor of [s.customer, s.restaurant, ...s.riders]) {
    ids.add(actor.id);
    const claims = app.jwt.verify(actor.token);
    assert.equal(claims.sub, actor.id);
    assert.equal(claims.demo_session_id, s.session_id);
    assert.equal(claims.role, actor === s.customer ? 'customer' : actor === s.restaurant ? 'restaurant' : 'rider');
    assert.equal(claims.exp, Math.floor(Date.parse(s.expires_at) / 1000));
    assert.equal(claims.exp - claims.iat, 3600);
    assert.equal((await check(actor.token)).statusCode, 200);
   }
  }
  assert.equal(ids.size, 12);
  assert.equal((await query("SELECT * FROM users WHERE role='admin'")).rowCount, 0);
  assert.equal((await query('SELECT * FROM riders WHERE capacity=2')).rowCount, 4);
  assert.equal((await query('SELECT * FROM restaurants WHERE abs(lat)<=85 AND abs(lng)<=180')).rowCount, 2);
 });

 await t.test('rejects mismatched membership, role and expired session', async () => {
  const [a,b] = sessions;
  const claims = { sub: a.customer.id, role: 'customer', demo_session_id: b.session_id };
  assert.equal((await check(app.jwt.sign(claims))).statusCode, 401);
  assert.equal((await check(app.jwt.sign({ ...claims, role: 'rider', demo_session_id: a.session_id }))).statusCode, 401);
  await query('UPDATE demo_sessions SET expires_at = now() WHERE id=$1', [a.session_id]);
  assert.equal((await check(a.customer.token)).statusCode, 401);
  assert.equal((await check(b.customer.token)).statusCode, 200);
 });

 await t.test('rejects client actor settings and limits by peer address', async () => {
  for (const payload of [{ role: 'admin' }, { riders: 50 }, { capacity: 10 }]) {
   assert.equal((await create(app, payload)).statusCode, 400);
  }
  const limited = await app.inject({ method: 'POST', url, payload: {},
   headers: { authorization: 'ignored', 'x-forwarded-for': '192.0.2.2' } });
  assert.equal(limited.statusCode, 429);
  assert.equal((await query('SELECT * FROM demo_sessions')).rowCount, 2);
 });
});
