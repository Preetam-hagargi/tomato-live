// Usage: node --env-file=.env scripts/simulate.js [orders] [riders]
import { randomUUID } from 'node:crypto';
import { api, webhook, payment, setStatus, accept, sleep } from '../tests/helpers.js';
const ORDERS = Number(process.argv[2] ?? 200);
const RIDERS = Number(process.argv[3] ?? 100);
const near = { lat: 12.9716, lng: 77.5946 };
const spread = (p, size) => ({ lat: p.lat + (Math.random() - 0.5) * size,
 lng: p.lng + (Math.random() - 0.5) * size });
const actors = (await api('POST', '/api/eval/actors', { body: {
 riders: RIDERS, restaurants: 10, customers: 50, near } })).body;
const winners = new Map(); // order id -> set of rider ids
const delivered = new Set();
const errors = [];
let maxLoad = 0;
const started = Date.now();
const finished = () => delivered.size >= ORDERS
 || Date.now() - started > 8 * 60_000;
async function rider(actor) {
 let position = spread(near, 0.02);
 const jobs = new Map(); // order id -> order
 let lastPing = 0;
 while (!finished()) {
 if (Date.now() - lastPing >= 5000) {
 lastPing = Date.now();
 await api('POST', `/api/riders/${actor.id}/location`,
 { token: actor.token, body: position });
 }
 const list = await api('GET', `/api/riders/${actor.id}/offers`,
 { token: actor.token });
 for (const offer of list.body.offers ?? []) {
 const res = await accept(actor, offer.offer_id);
 if (res.status !== 200) continue;
 if (!winners.has(offer.order_id)) winners.set(offer.order_id, new Set());
 winners.get(offer.order_id).add(actor.id);
 const view = await api('GET', `/api/orders/${offer.order_id}`,
 { token: actor.token });
 jobs.set(offer.order_id, view.body);
 maxLoad = Math.max(maxLoad, jobs.size);
 }
 const [job] = jobs.values();
 if (job) {
 const target = job.status === 'READY'
 ? job.pickup_location : job.delivery_location;
 const dLat = target.lat - position.lat;
 const dLng = target.lng - position.lng;
 const far = Math.hypot(dLat, dLng);
 const step = Math.min(1, 0.005 / (far || 1));
 position = { lat: position.lat + dLat * step,
 lng: position.lng + dLng * step };
 if (far < 0.005) {
 const next = job.status === 'READY' ? 'PICKED_UP' : 'DELIVERED';
 const res = await setStatus(job.id, actor.token, next);
 if (res.status !== 200) errors.push(res.body);
 else if (next === 'PICKED_UP') job.status = next;
 else { jobs.delete(job.id); delivered.add(job.id); }
 }
 }
 await sleep(2000);
 }
}
async function placeOrder(i) {
 await sleep((i / ORDERS) * 60_000); // spread the orders over one minute
 const restaurant = actors.restaurants[i % actors.restaurants.length];
 const customer = actors.customers[i % actors.customers.length];
 const res = await api('POST', '/api/orders', {
 token: customer.token, headers: { 'idempotency-key': randomUUID() },
 body: { restaurant_id: restaurant.id,
 items: [{ name: 'Thali', quantity: 1, price: 180 }],
 delivery_location: spread(near, 0.03) } });
 if (res.status !== 201) return errors.push(res.body);
 await webhook(payment(res.body));
 await setStatus(res.body.id, restaurant.token, 'ACCEPTED');
 await setStatus(res.body.id, restaurant.token, 'READY');

}
const report = setInterval(() => console.log(
 `assigned ${winners.size}/${ORDERS}, delivered ${delivered.size}`), 5000);
await Promise.all([
 ...actors.riders.map((r) => rider(r).catch((e) => errors.push(e.message))),
 ...Array.from({ length: ORDERS }, (_, i) => placeOrder(i)),
]);
clearInterval(report);
const doubles = [...winners.values()].filter((s) => s.size > 1).length;
console.log({ delivered: delivered.size, assigned: winners.size,
 doubleAssignments: doubles, maxLoadPerRider: maxLoad, errors: errors.length,
 seconds: Math.round((Date.now() - started) / 1000) });
if (errors.length) console.log(errors.slice(0, 5));
process.exit(doubles || maxLoad > 2 || delivered.size < ORDERS ? 1 : 0);