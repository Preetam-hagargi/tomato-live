import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { api, BASE, ping, accept, setStatus, waitFor, setup } from '../helpers.js';

test('dashboard contracts', { skip: process.env.DISPOSABLE_DEMO_TESTS !== 'true' }, async t => {
 const get = (path, actor) => api('GET', path, { token: actor?.token });
 const session = async () => {
  const r = await api('POST', '/api/demo/session', { body: {} });
  assert.equal(r.status, 201);
  return r.body;
 };
 const a = await session();
 const b = await session();
 const normal = await setup({ riders: 0 });
 const rider = a.riders[0];
 const item = { name: 'Masala Dosa', quantity: 2, price: 120 };
 const place = (s, food = item) => api('POST', '/api/orders', {
  token: s.customer.token, headers: { 'idempotency-key': randomUUID() },
  body: { restaurant_id: s.restaurant.id, items: [food] },
 });
 const pay = (order, actor, body = {}) => api('POST', '/api/demo/orders/' + order.id + '/pay',
  { token: actor?.token, body });
 const list = async (actor, query = '') => {
  const r = await get('/api/orders' + query, actor);
  assert.equal(r.status, 200);
  return r.body.orders.map(o => o.id).sort();
 };
 const overview = '/api/demo/admin/overview';
 const me = '/api/riders/me';

 await t.test('scoped restaurant discovery, authoritative menu and strict prices', async () => {
  assert.equal((await get('/api/restaurants')).status, 401);
  const restaurants = (await get('/api/restaurants', a.customer)).body.restaurants;
  assert.deepEqual(restaurants.map(r => r.id), [a.restaurant.id]);
  const path = '/api/restaurants/' + a.restaurant.id + '/menu';
  assert.equal((await get(path,b.customer)).status, 404);
  const { items } = (await get(path, a.customer)).body;
  assert.deepEqual(items.map(i => [i.name,i.price]), [
   ['Masala Dosa',120], ['Paneer Pizza',249], ['Veg Burger',99], ['Veg Biryani',180],
  ]);
  assert.equal(new Set(items.map(i => i.id)).size, 4);
  assert.ok(items.every(i => i.description));
  for (const invalid of [{ ...item, price: 1 }, { ...item, name: 'Unknown' }]) {
   const res = await place(a, invalid);
   assert.equal(res.status, 422);
   assert.equal(res.body.error.code, 'MENU_MISMATCH');
  }
  assert.deepEqual(await list(a.customer), []);
 });

 const first = await place(a);
 assert.equal(first.status,201);
 const order = first.body;
 assert.equal(order.total,240);
 const spare = (await place(a)).body;
 const foreign = (await place(b)).body;
 await t.test('role, session, status and page constraints apply before serialization', async () => {
  for (const actor of [a.customer,a.restaurant,a.demo_admin]) {
   assert.deepEqual(await list(actor),[order.id,spare.id].sort());
  }
  assert.deepEqual(await list(b.customer),[foreign.id]);
  assert.deepEqual(await list(rider),[]);
  assert.ok(!(await list(normal.customers[0])).includes(order.id));
  const one = (await get('/api/orders?limit=1',a.customer)).body;
  assert.equal(one.orders.length,1);
  assert.equal(one.has_more,true);
  assert.equal(one.orders[0].ready_at,null);
  assert.notEqual((await list(a.customer,'?limit=1&offset=1'))[0],one.orders[0].id);
  for (const query of ['?limit=101','?offset=-1','?status=UNKNOWN','?customer_id='+b.customer.id]) {
   assert.equal((await get('/api/orders'+query,a.customer)).status,400);
  }
  assert.equal((await setStatus(spare.id,a.customer.token,'CANCELLED')).status,200);
  assert.deepEqual(await list(a.customer,'?status=CANCELLED'),[spare.id]);
 });

 await t.test('simulated payment requires an eligible owned order and ignores no overrides', async () => {
  assert.equal((await pay(order)).status,401);
  for (const actor of [a.restaurant,rider,a.demo_admin,normal.customers[0]]) {
   assert.equal((await pay(order,actor)).status,403);
  }
  assert.equal((await pay(order,b.customer)).status,404);
  assert.equal((await pay(order,a.customer,{ amount: 1 })).status,400);
  assert.equal((await pay(spare,a.customer)).status,409);
  assert.equal((await get('/api/orders/'+order.id,a.customer)).body.payment_status,'PENDING');
 });
 await t.test('concurrent payment and repeat calls produce a single persisted payment', async () => {
  const attempts = await Promise.all(Array.from({ length: 10 }, () => pay(order,a.customer)));
  assert.ok(attempts.every(r => r.status === 200 && r.body.payment_status === 'PAID'
   && r.body.simulated === true && r.body.amount === 240 && r.body.order_id === order.id));
  assert.equal(attempts.filter(r => r.body.duplicate === false).length,1);
  assert.equal(attempts.filter(r => r.body.duplicate === true).length,9);
  assert.equal((await pay(order,a.customer)).body.duplicate,true);
  const events = (await get(overview,a.demo_admin)).body.recent_events;
  assert.equal(events.filter(e => e.type === 'PAYMENT_RECEIVED').length,1);
 });

 await t.test('rider availability reserves pending offers and reports assigned work', async () => {
  assert.equal((await get(me,a.customer)).status,403);
  const offline = (await get(me,rider)).body;
  assert.equal(offline.online,false);
  assert.equal(offline.location,null);
  assert.equal(offline.available_capacity,2);
  assert.equal((await ping(rider,order.pickup_location)).status,200);
  for (const status of ['ACCEPTED','READY']) {
   assert.equal((await setStatus(order.id,a.restaurant.token,status)).status,200);
  }
  assert.equal((await pay(order,a.customer)).status,409);
  const data = await waitFor(async () => {
   const { body } = await get('/api/riders/'+rider.id+'/offers',rider);
   return body.offers.length && body;
  });
  const [offer] = data.offers;
  assert.ok(Date.parse(offer.created_at) <= Date.parse(data.server_time));
  assert.ok(Date.parse(offer.expires_at) > Date.parse(data.server_time));
  assert.deepEqual(offer.pickup_location,order.pickup_location);
  assert.deepEqual(offer.delivery_location,order.delivery_location);
  const reserved = (await get(me,rider)).body;
  assert.equal(reserved.pending_offers,1);
  assert.equal(reserved.available_capacity,1);
  assert.equal((await accept(rider,offer.offer_id)).status,200);
  const working = (await get(me,rider)).body;
  assert.equal(working.active_orders,1);
  assert.equal(working.pending_offers,0);
  assert.equal(working.online,true);
  assert.equal(working.location.lat,order.pickup_location.lat);
  assert.deepEqual(await list(rider),[order.id]);
  assert.deepEqual(await list(a.riders[1]),[]);
 });

 await t.test('demo overview includes only real session events, riders and counts', async () => {
  for (const actor of [a.customer,rider,a.restaurant]) assert.equal((await get(overview,actor)).status,403);
  const { body } = await get(overview,a.demo_admin);
  assert.equal(body.session_id,a.session_id);
  assert.equal(body.orders.total,2);
  assert.equal(body.orders.assigned,1);
  assert.equal(body.orders.by_status.READY,1);
  assert.equal(body.orders.by_payment_status.PAID,1);
  assert.equal(body.offers.ACCEPTED,1);
  assert.equal(body.riders.length,2);
  assert.ok(body.riders.every(r => a.riders.some(actor => actor.id === r.id)));
  assert.ok(body.recent_events.every(e => [order.id,spare.id].includes(e.order_id) && Date.parse(e.created_at)));
  const other = (await get(overview,b.demo_admin)).body;
  assert.equal(other.orders.total,1);
  assert.equal(other.offers.ACCEPTED,0);
  assert.ok(other.recent_events.every(e => e.order_id === foreign.id));
 });

 await t.test('bearer SSE hides subsequent rider locations after delivery', async () => {
  for (const status of ['PICKED_UP','DELIVERED']) {
   assert.equal((await setStatus(order.id,rider.token,status)).status,200);
  }
  await ping(rider,{ lat: 15, lng: 76 });
  const response = await fetch(BASE+'/api/orders/'+order.id+'/track', {
   headers: { authorization: 'Bearer '+a.customer.token }, signal: AbortSignal.timeout(5000),
  });
  assert.equal(response.status,200);
  const stream = await response.text();
  assert.match(stream,/^event: snapshot/);
  assert.doesNotMatch(stream,/event: location/);
  const snapshot = JSON.parse(stream.split('data: ')[1]);
  assert.equal(snapshot.status,'DELIVERED');
  const delivered = (await get(overview,a.demo_admin)).body.recent_events
   .find(e=>e.type==='DELIVERED' && e.order_id===order.id);
  assert.ok(delivered);
  assert.equal(snapshot.delivered_at, delivered.created_at);
  assert.equal((await get('/api/orders/'+order.id,a.customer)).body.delivered_at, delivered.created_at);
  assert.equal(snapshot.rider_location,null);
  assert.equal(snapshot.eta_seconds,null);
  assert.equal((await get(overview,a.demo_admin)).body.orders.delivered,1);
 });
});
