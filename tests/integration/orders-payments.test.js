import test from 'node:test';
import assert from 'node:assert/strict';
import { api, setup, createOrder, webhook, payment, setStatus } from '../helpers.js';
test('20 parallel requests with one key create one order', async () => {
 const actors = await setup({ riders: 0 });
 const results = await Promise.all(
 Array.from({ length: 20 }, () => createOrder(actors, 'same-key')));
 assert.equal(new Set(results.map((r) => r.body.id)).size, 1);
});
test('forged, stale and replayed webhooks', async () => {
 const actors = await setup({ riders: 0 });
 const order = (await createOrder(actors)).body;
 const restaurant = actors.restaurants[0].token;
 const unpaid = await setStatus(order.id, restaurant, 'ACCEPTED');
 assert.equal(unpaid.body.error.code, 'PAYMENT_REQUIRED');
 const event = payment(order);
 assert.equal((await webhook(event, 'wrong-secret')).status, 401);
 const old = Math.floor(Date.now() / 1000) - 3600;
 assert.equal((await webhook(event, undefined, old)).status, 401);
 assert.equal((await webhook(event)).body.duplicate, false);
 assert.equal((await webhook(event)).body.duplicate, true);
 assert.equal((await setStatus(order.id, restaurant, 'ACCEPTED')).status, 200);
});
test('skipping a state and missing auth are refused', async () => {
 const actors = await setup({ riders: 0 });
 const order = (await createOrder(actors)).body;
 const res = await setStatus(order.id, actors.restaurants[0].token, 'READY');
 assert.equal(res.status, 409);
 assert.equal((await api('GET', `/api/orders/${order.id}`)).status, 401);
});