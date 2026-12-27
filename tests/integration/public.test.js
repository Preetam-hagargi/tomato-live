import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

test('public demo safeguards and tracking lifecycle', {
 skip: process.env.DISPOSABLE_DEMO_TESTS !== 'true', timeout: 45000,
}, async t => {
 const { config } = await import('../../src/config.js');
 const origin = 'https://client.example';
 Object.assign(config, { publicDemo:true, enableDemo:true, enableEval:true, orderLimit:2,
  supportLimit:1, locationLimit:1, streamLimit:3, sessionLimit:2, anthropicKey:null,
  trustedProxies:false, corsOrigins:[origin] });
 const { buildApp } = await import('../../src/app.js');
 const { shutdown } = await import('../../src/lib/shutdown.js');
 const { redis } = await import('../../src/lib/redis.js');
 const { query } = await import('../../src/lib/db.js');
 const app = await buildApp();
 const second = await buildApp();
 t.after(async () => { await second.close(); await shutdown(null, app); });
 const listen = api => api.listen({host:'127.0.0.1',port:0});
 const base = await listen(app);
 const replica = await listen(second);
 const post = (url, actor, payload={}, headers={}) => app.inject({method:'POST',url,payload,
  headers:{...(actor ? {authorization:'Bearer '+actor.token}:{}), ...headers}});
 const create = ip => post('/api/demo/session',null,{}, {'x-forwarded-for':ip});
 const a = (await create('192.0.2.1')).json();
 const b = (await create('192.0.2.2')).json();
 await t.test('peer limit ignores spoofed forwarding and public routes stay closed', async () => {
  assert.equal((await create('192.0.2.3')).statusCode,429);
  for (const path of ['/api/eval/actors','/api/auth/register'])
   assert.equal((await post(path)).statusCode,404);
  assert.equal((await post('/api/demo/session',null,{pad:'x'.repeat(300)})).statusCode,429);
  const oversized = await second.inject({method:'POST',url:'/api/demo/session',payload:{pad:'x'.repeat(300)}});
  assert.equal(oversized.statusCode,413);
 });
 await t.test('CORS preflight only for the configured origin', async () => {
  for (const allowed of [true,false]) {
   const res = await app.inject({method:'OPTIONS',url:'/api/orders',headers:{origin:allowed?origin:'https://unknown.example'}});
   assert.equal(res.statusCode,allowed?204:403);
   assert.equal(res.headers['access-control-allow-origin'],allowed?origin:undefined);
  }
 });
 const place = key => post('/api/orders',a.customer,{restaurant_id:a.restaurant.id,
  items:[{name:'Masala Dosa',price:120,quantity:1}]},{'idempotency-key':key});
 const key = randomUUID();
 const order = (await place(key)).json();
 assert.ok(order.id);
 await t.test('serialized creation cap allows idempotent replay at capacity', async () => {
  const results = await Promise.all([place(randomUUID()),place(randomUUID())]);
  assert.deepEqual(results.map(r=>r.statusCode).sort(),[201,429]);
  assert.equal((await place(key)).json().id,order.id);
 });
 await t.test('location and support budgets span identities and expire', async () => {
  const ping = r=>post('/api/riders/'+r.id+'/location',r,{lat:12,lng:77});
  assert.equal((await ping(a.riders[0])).statusCode,200);
  assert.equal((await ping(a.riders[1])).statusCode,429);
  assert.equal((await ping(b.riders[0])).statusCode,200);
  const ask = actor=>post('/api/support/ask',actor,{order_id:order.id,question:'Status?'});
  assert.equal((await ask(a.customer)).statusCode,200);
  assert.equal((await ask(a.demo_admin)).statusCode,429);
  assert.ok(await redis.ttl('demo:'+a.session_id+':limit:location')>0);
 });
 const channel = 'order:'+order.id;
 const path = '/api/orders/'+order.id+'/track';
 const track = (actor,host=base) => fetch(host+path,{headers:{origin, authorization:'Bearer '+actor.token},
  signal:AbortSignal.timeout(18000)});
 const slots = 'demo:'+a.session_id+':streams';
 async function released() {
  for (let i=0;i<60 && Number(await redis.zcard(slots));i++) await sleep(50);
  assert.equal(await redis.zcard(slots),0);
 }
 await t.test('public SSE requires headers and rejects foreign users',async()=>{
  // Inject in memory so the test credential never travels in a network URL.
  const res = await app.inject({url:path,query:{token:a.customer.token}});
  assert.equal(res.statusCode,401);
  assert.equal((await track(b.customer)).status,403);
 });
 await t.test('simultaneous streams share subscriptions and enforce the cap across replicas',async()=>{
  const streams = await Promise.all([a.customer,a.restaurant,a.demo_admin].map(actor=>track(actor)));
  for (const res of streams) {
   assert.equal(res.status,200);
   assert.equal(res.headers.get('access-control-allow-origin'),origin);
  }
  assert.equal((await track(a.customer,replica)).status,429);
  assert.equal(Number((await redis.pubsub('NUMSUB',channel))[1]),1);
  await Promise.all(streams.map(r=>r.body.cancel()));
  await released();
  assert.equal(Number((await redis.pubsub('NUMSUB',channel))[1]),0);
 });
 await t.test('reconnects receive snapshots and a terminal event closes both streams',async()=>{
  const streams = await Promise.all([track(a.customer),track(a.demo_admin)]);
  const cancel = await post('/api/orders/'+order.id+'/status',a.customer,{status:'CANCELLED'});
  assert.equal(cancel.statusCode,200);
  for (const r of streams) {
   const data = await r.text();
   assert.match(data,/event: snapshot/);
   assert.match(data,/event: status/);
   assert.match(data,/CANCELLED/);
  }
  await released();
 });
 await t.test('session expiry ends a live stream and rejects reconnect',async()=>{
  const other = (await query('SELECT id FROM orders WHERE customer_id=$1 AND id<>$2',[a.customer.id,order.id])).rows[0];
  const url = base+'/api/orders/'+other.id+'/track';
  const response = await fetch(url,{headers:{authorization:'Bearer '+a.customer.token},signal:AbortSignal.timeout(16000)});
  assert.equal(response.status,200);
  await query("UPDATE demo_sessions SET created_at=now()-interval '2 hours', expires_at=now()-interval '1 minute' WHERE id=$1",[a.session_id]);
  await response.text();
  assert.equal((await track(a.customer)).status,401);
  await released();
 });
 await t.test('server shutdown releases active stream leases', async()=>{
  const r = await post('/api/orders',b.customer,{restaurant_id:b.restaurant.id,
   items:[{name:'Masala Dosa',price:120,quantity:1}]},{'idempotency-key':randomUUID()});
  const res = await fetch(replica+'/api/orders/'+r.json().id+'/track',{headers:{authorization:'Bearer '+b.customer.token}});
  assert.equal(res.status,200);
  await second.close();
  await res.body.cancel().catch(()=>{});
  assert.equal(await redis.zcard('demo:'+b.session_id+':streams'),0);
 });
});
