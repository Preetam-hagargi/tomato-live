import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import jwt from '@fastify/jwt';
import { api, payment, webhook, setStatus, offersFor, ping, accept, waitFor, BASE } from '../helpers.js';

// Requires a dedicated test API, DB and Redis with ENABLE_DEMO and ENABLE_EVAL
// enabled, PUBLIC_DEMO=false. Never expire sessions on a shared installation.
test('session isolation and lifecycle', {
 skip: process.env.DISPOSABLE_DEMO_TESTS !== 'true',
}, async t => {
 const { pool, query } = await import('../../src/lib/db.js');
 const { redis } = await import('../../src/lib/redis.js');
 const { config } = await import('../../src/config.js');
 const { cleanupExpired } = await import('../../src/modules/demo/cleanup.js');
 t.after(async () => { redis.disconnect(); await pool.end(); });
 const near = { lat: 12.9716, lng: 77.5946 };
 const post = (path, body, actor) => api('POST', path, { body, token: actor?.token });
 const get = (path, actor) => api('GET', path, { token: actor.token });
 const session = async () => {
  const res = await post('/api/demo/session', {});
  assert.equal(res.status, 201);
  return res.body;
 };
 const a = await session();
 const b = await session();
 const ordinary = (await post('/api/eval/actors', {
  near, customers: 1, restaurants: 1, riders: 1,
 })).body;
 const normal = { customer: ordinary.customers[0], restaurant: ordinary.restaurants[0],
  riders: ordinary.riders };
 const place = (customer, restaurant) => api('POST', '/api/orders', {
  token: customer.token, headers: { 'idempotency-key': randomUUID() },
  body: { restaurant_id: restaurant.id, items: [{ name: 'Masala Dosa', price: 120, quantity: 1 }] },
 });
 const order = async s => {
  const res = await place(s.customer, s.restaurant);
  assert.equal(res.status, 201);
  return res.body;
 };
 const ready = async (s, o) => {
  assert.equal((await webhook(payment(o))).status, 200);
  for (const status of ['ACCEPTED','READY']) {
   assert.equal((await setStatus(o.id, s.restaurant.token, status)).status, 200);
  }
 };
 const first = await order(a);
 const second = await order(b);
 const other = await order(normal);
 const path = '/api/orders/' + first.id;
 const client = Fastify();
 await client.register(jwt, { secret: config.jwtSecret });
 const admin = { token: client.jwt.sign({ role: 'admin', sub: randomUUID() }) };
 t.after(() => client.close());

 await t.test('public demo hides registration and evaluation even with evaluation enabled', async () => {
  const { default: auth } = await import('../../src/modules/auth/routes.js');
  const { default: evaluation } = await import('../../src/modules/eval/routes.js');
  const prev = config.publicDemo;
  try {
   config.publicDemo = true;
   await client.register(auth);
   await client.register(evaluation);
   for (const url of ['/api/auth/register','/api/eval/actors']) {
    assert.equal((await client.inject({ method: 'POST', url, payload: {} })).statusCode, 404);
   }
  } finally { config.publicDemo = prev; }
 });

 await t.test('customer and restaurant scopes must match in both directions', async () => {
  for (const [x,y] of [[a,b],[a,normal],[normal,b]]) {
   assert.equal((await place(x.customer, y.restaurant)).status, 404);
  }
  for (const actor of [b.customer, b.restaurant, normal.customer, admin, b.demo_admin]) {
   assert.equal((await get(path, actor)).status, 403);
   assert.equal((await setStatus(first.id, actor.token, 'CANCELLED')).status, 403);
  }
  assert.equal((await get(path, a.customer)).body.status, 'PLACED');
  assert.equal((await get('/api/orders/' + other.id, admin)).status, 200);
 });

 await t.test('demo admin is read-only and tracking and support reject foreign actors', async () => {
  assert.equal((await get(path, a.demo_admin)).status, 200);
  assert.equal((await get('/api/orders/' + other.id, a.demo_admin)).status, 403);
  assert.equal((await setStatus(first.id, a.demo_admin.token, 'CANCELLED')).status, 403);
  assert.equal((await post('/api/riders/' + a.riders[0].id + '/location', near, a.demo_admin)).status, 403);
  for (const actor of [b.customer,b.demo_admin,admin]) {
   const res = await fetch(BASE + path + '/track', {
    headers: { authorization: 'Bearer ' + actor.token }, signal: AbortSignal.timeout(3000),
   });
   await res.body.cancel();
   assert.equal(res.status, 403);
   assert.equal((await post('/api/support/ask', { order_id: first.id, question: 'ETA?' }, actor)).status, 403);
  }
 });

 await t.test('same coordinates yield only same-scope offers and assignments', async () => {
  for (const s of [a,b,normal]) assert.equal((await ping(s.riders[0], near)).status, 200);
  const members = key => redis.zrange(key, 0, -1);
  assert.deepEqual(await members('demo:' + a.session_id + ':riders:geo'), [a.riders[0].id]);
  assert.ok(!(await members('riders:geo')).includes(a.riders[0].id));
  for (const [s,o] of [[a,first],[b,second],[normal,other]]) {
   await ready(s,o);
   const rider = s.riders[0];
   const offer = await waitFor(async () => (await offersFor(rider))[0]);
   assert.equal(offer.order_id, o.id);
   if (s === a) {
    const endpoint = '/api/riders/' + rider.id + '/offers';
    assert.equal((await get(endpoint,a.demo_admin)).body.offers[0].order_id, first.id);
    for (const foreign of [admin,b.demo_admin,b.riders[0]]) {
     assert.equal((await get(endpoint,foreign)).status, 403);
     for (const action of ['accept','reject']) {
      assert.equal((await post(endpoint+'/'+offer.offer_id+'/'+action, undefined, foreign)).status, 403);
     }
    }
    assert.equal((await accept(b.riders[0],offer.offer_id)).status, 404);
   }
   assert.equal((await accept(rider,offer.offer_id)).status, 200);
   assert.equal((await get('/api/orders/'+o.id,s.customer)).body.rider_id, rider.id);
  }
 });

 await t.test('expiration invalidates all roles and cleanup preserves unrelated active data', async () => {
  const pending = await order(a);
  await ready(a,pending);
  await waitFor(async () => (await offersFor(a.riders[0])).length);
  await query('UPDATE demo_sessions SET expires_at=now() WHERE id=$1', [a.session_id]);
  for (const actor of [a.customer,a.restaurant,...a.riders,a.demo_admin]) {
   assert.equal((await get(path,actor)).status, 401);
  }
  assert.equal((await query('SELECT * FROM scoped_offers WHERE order_id=$1',[pending.id])).rowCount,0);
  assert.equal((await query('SELECT * FROM scoped_orders WHERE id=$1',[pending.id])).rowCount,0);
  await Promise.all([cleanupExpired(),cleanupExpired()]);
  for (const sql of ['SELECT FROM demo_sessions WHERE id=$1','SELECT FROM users WHERE demo_session_id=$1']) {
   assert.equal((await query(sql,[a.session_id])).rowCount,0);
  }
  assert.equal((await query('SELECT FROM idempotency_keys WHERE customer_id=$1',[a.customer.id])).rowCount,0);
  assert.equal(await redis.exists('demo:'+a.session_id+':riders:geo'),0);
  for (const [s,o] of [[b,second],[normal,other]]) {
   assert.equal((await get('/api/orders/'+o.id,s.customer)).body.rider_id,s.riders[0].id);
   const prefix = s.session_id ? 'demo:'+s.session_id+':' : '';
   assert.equal(await redis.exists(prefix+'rider:loc:'+s.riders[0].id),1);
  }
 });
});
