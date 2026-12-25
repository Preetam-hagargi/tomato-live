import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { sign } from '../src/modules/payments/signature.js';
export const BASE = process.env.BASE_URL ?? 'http://localhost:3000';
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function api(method, path, { token, body, headers = {}, raw } = {}) {
 const res = await fetch(BASE + path, {
 method,
 headers: {
 ...(token && { authorization: `Bearer ${token}` }),
 ...((body || raw) && { 'content-type': 'application/json' }),
 ...headers,
 },
 body: raw ?? (body && JSON.stringify(body)),
 });
 const text = await res.text();
 return { status: res.status, body: text ? JSON.parse(text) : null };
}
export const webhook = (event, secret = process.env.WEBHOOK_SECRET,
 t = Math.floor(Date.now() / 1000)) => {
 const raw = JSON.stringify(event);
 return api('POST', '/api/payments/webhook',
 { raw, headers: { 'x-signature': `t=${t},v1=${sign(secret, t, raw)}` } });
};
export const payment = (order) => ({ id: `evt_${randomUUID()}`,
 type: 'payment.succeeded',
 data: { order_id: order.id, amount: order.total } });
// Each test gets its own random spot, so riders from other tests are far away.
export async function setup({ riders = 1, capacity = 2 } = {}) {
 const near = { lat: -40 + Math.random() * 80, lng: -150 + Math.random() * 300 };
 const res = await api('POST', '/api/eval/actors', { body: {
 riders, restaurants: 1, customers: 1, near, rider_capacity: capacity } });
 assert.equal(res.status, 200, JSON.stringify(res.body));
 return { ...res.body, near };
}
export const ping = (rider, at) => api('POST', `/api/riders/${rider.id}/location`,
 { token: rider.token, body: at });
export const orderBody = (actors) => ({
 restaurant_id: actors.restaurants[0].id,
 items: [{ name: 'Dosa', quantity: 2, price: 120 }],
 delivery_location: { lat: actors.near.lat + 0.01, lng: actors.near.lng },
});
export async function createOrder(actors, key = randomUUID()) {
 return api('POST', '/api/orders', { token: actors.customers[0].token,
 body: orderBody(actors), headers: { 'idempotency-key': key } });
}
export const setStatus = (id, token, status) =>
 api('POST', `/api/orders/${id}/status`, { token, body: { status } });
export async function readyOrder(actors) {
 const order = (await createOrder(actors)).body;
 await webhook(payment(order));
 await setStatus(order.id, actors.restaurants[0].token, 'ACCEPTED');
 await setStatus(order.id, actors.restaurants[0].token, 'READY');
 return order;
}
export const offersFor = async (rider) => (await api('GET',
 `/api/riders/${rider.id}/offers`, { token: rider.token })).body.offers;
export async function waitFor(fn, ms = 10000) {
 const end = Date.now() + ms;
 while (Date.now() < end) {
 const value = await fn();
 if (value) return value;
 await sleep(250);
 }
 throw new Error('Timed out waiting');
}
export const accept = (rider, offerId) => api('POST',
 `/api/riders/${rider.id}/offers/${offerId}/accept`, { token: rider.token });
