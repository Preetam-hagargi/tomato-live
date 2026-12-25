import test from 'node:test';
import assert from 'node:assert/strict';
import { api, setup, ping, readyOrder, offersFor, waitFor, accept, sleep }
 from '../helpers.js';
test('parallel accepts assign exactly once', async () => {
 const actors = await setup({ riders: 1 });
 const rider = actors.riders[0];
 await ping(rider, actors.near);
 const order = await readyOrder(actors);
 const [offer] = await waitFor(async () => {
 const list = await offersFor(rider);
 return list.length && list;
 });
 const results = await Promise.all(
 Array.from({ length: 25 }, () => accept(rider, offer.offer_id)));
 assert.ok(results.every((r) => r.status === 200));
 const view = await api('GET', `/api/orders/${order.id}`,
 { token: actors.customers[0].token });
 assert.equal(view.body.rider_id, rider.id);
});
test('a rider with capacity 1 never gets a second order', async () => {
 const actors = await setup({ riders: 1, capacity: 1 });
 const rider = actors.riders[0];
 await ping(rider, actors.near);
 await Promise.all([readyOrder(actors), readyOrder(actors)]);
 await sleep(2000);
 const offers = await offersFor(rider);
 assert.equal(offers.length, 1);
 assert.equal((await accept(rider, offers[0].offer_id)).status, 200);
 await sleep(5000);
 assert.equal((await offersFor(rider)).length, 0);
});

test('expired offer is refused and moves to another rider',
 { timeout: 60000 }, async () => {
 const actors = await setup({ riders: 2 });
 const [first, second] = actors.riders;
 await ping(first, actors.near);
 await readyOrder(actors);
 const [offer] = await waitFor(async () => {
 const list = await offersFor(first);
 return list.length && list;
 });
 await ping(second, actors.near);
 await sleep(31000);
 const late = await accept(first, offer.offer_id);
 assert.equal(late.status, 410);
 await waitFor(async () => (await offersFor(second)).length);
 // Another rider cannot use someone else's offer.
 assert.equal((await accept(second, offer.offer_id)).status, 404);
 });
