import { config } from '../../config.js';
import { createHash, randomUUID } from 'node:crypto';
import { tx, query } from '../../lib/db.js';
import { AppError, conflict, forbidden, notFound } from '../../lib/errors.js';
import { publish, recordEvent } from '../../lib/events.js';
import { enqueueDispatch } from '../../lib/queue.js';
import { priceDemoItems } from '../restaurants/menu.js';
import { canTransition, roleMayRequest } from './state.js';
// Same content in a different key order must produce the same hash.
const canonical = (v) => {
 if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
 if (v && typeof v === 'object') {
 return `{${Object.keys(v).sort()
 .map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
 }
 return JSON.stringify(v);
};
export const toOrder = (row) => ({
 id: row.id,
 status: row.status,
 total: Number(row.total),
 payment_status: row.payment_status,
 customer_id: row.customer_id,
 restaurant_id: row.restaurant_id,
 rider_id: row.rider_id,
 items: row.items,
 delivery_location: { lat: row.drop_lat, lng: row.drop_lng },
 pickup_location: row.pickup_lat === undefined
 ? undefined : { lat: row.pickup_lat, lng: row.pickup_lng },
 created_at: row.created_at,
 accepted_at: row.accepted_at,
 ready_at: row.ready_at,
 picked_up_at: row.picked_up_at,
 delivered_at: row.delivered_at ?? null,
});
export const deliveryTime = `(SELECT e.created_at FROM order_events e
 WHERE e.order_id=o.id AND e.type='DELIVERED' ORDER BY e.id LIMIT 1) AS delivered_at`;
export async function findOrder(id, db = { query }) {
 const { rows } = await db.query(
 `SELECT o.*, ${deliveryTime}, r.lat AS pickup_lat, r.lng AS pickup_lng
 FROM scoped_orders o JOIN restaurants r ON r.id = o.restaurant_id
 WHERE o.id = $1`, [id]);
 if (!rows[0]) throw notFound('Order');
 return rows[0];
}
export function assertCanView(order, user) {
 if (order.demo_session_id !== (user.demo_session_id ?? null)) throw forbidden();
 if (user.role === 'demo_admin') return;
 const owner = { customer: order.customer_id, restaurant: order.restaurant_id,
 rider: order.rider_id };
 if (user.role !== 'admin' && owner[user.role] !== user.sub) throw forbidden();
}
export async function createOrder(customerId, key, body, sessionId = null) {
 const hash = createHash('sha256').update(canonical(body)).digest('hex');
 const result = await tx(async (db) => {
 if (sessionId) {
 const active = await db.query(
  'SELECT id FROM demo_sessions WHERE id=$1 AND expires_at>clock_timestamp() FOR UPDATE', [sessionId]);
 if (!active.rowCount) throw forbidden();
 }
 const id = randomUUID();
 // A second request with the same key waits here until the first commits.
 const claim = await db.query(
 `INSERT INTO idempotency_keys (customer_id, key, request_hash, order_id)
 VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
 [customerId, key, hash, id]);
 if (claim.rowCount === 0) {
 const { rows } = await db.query(
 `SELECT request_hash, order_id FROM idempotency_keys
 WHERE customer_id = $1 AND key = $2`, [customerId, key]);
 if (rows[0].request_hash !== hash) {
 throw conflict('IDEMPOTENCY_CONFLICT',
 'This Idempotency-Key was used with a different body');
 }
 const order = await findOrder(rows[0].order_id, db);
 if (order.demo_session_id !== sessionId || order.customer_id !== customerId) throw forbidden();
 return { order, replayed: true };
 }
 if (sessionId) {
  const count = await db.query(`SELECT count(*)::int AS n FROM orders o
   JOIN users u ON u.id=o.customer_id WHERE u.demo_session_id=$1`, [sessionId]);
  if (count.rows[0].n >= config.orderLimit) throw new AppError(429, 'ORDER_LIMIT', 'Demo order limit reached');
 }
 const restaurant = (await db.query(
  `SELECT r.lat, r.lng FROM restaurants r JOIN users u ON u.id=r.id
 WHERE r.id=$1 AND u.demo_session_id IS NOT DISTINCT FROM $2::uuid`,
 [body.restaurant_id, sessionId])).rows[0];
 if (!restaurant) throw notFound('Restaurant');
 // Add money in whole paise to avoid floating point errors.
 const items = sessionId ? priceDemoItems(body.items) : body.items;
 const paise = items.reduce(
 (sum, i) => sum + Math.round(i.price * 100) * i.quantity, 0);
 const drop = body.delivery_location
 ?? { lat: restaurant.lat + 0.01, lng: restaurant.lng + 0.01 };
 await db.query(
 `INSERT INTO orders (id, customer_id, restaurant_id, items, total,
 drop_lat, drop_lng) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
 [id, customerId, body.restaurant_id, JSON.stringify(items),
 paise / 100, drop.lat, drop.lng]);
 await recordEvent(db, id, 'PLACED');
 return { order: await findOrder(id, db), replayed: false };
 });
 return result;
}
export async function changeStatus(orderId, to, user) {
 const result = await tx(async (db) => {
 const order = (await db.query(
 `SELECT o.*, s.demo_session_id FROM orders o JOIN scoped_orders s ON s.id=o.id WHERE o.id=$1 FOR UPDATE OF o`, [orderId])).rows[0];
 if (!order) throw notFound('Order');
 assertCanView(order, user);
 if (!roleMayRequest(user.role, order.status, to)) throw forbidden();
 if (order.status === to) return { changed: false }; // safe to repeat
 if (!canTransition(order.status, to)) {
 throw conflict('INVALID_TRANSITION',
 `Cannot go from ${order.status} to ${to}`);
 }
 if (to === 'ACCEPTED' && order.payment_status !== 'PAID') {
 throw conflict('PAYMENT_REQUIRED', 'Order has not been paid');
 }
 if (to === 'PICKED_UP' && !order.rider_id) {
 throw conflict('NO_RIDER', 'No rider is assigned yet');
 }
 await db.query(
 `UPDATE orders SET status = $2::text,
 accepted_at = CASE WHEN $2::text = 'ACCEPTED' THEN now()
 ELSE accepted_at END,
 ready_at = CASE WHEN $2::text = 'READY' THEN now() ELSE ready_at END,
 picked_up_at = CASE WHEN $2::text = 'PICKED_UP' THEN now()
 ELSE picked_up_at END,
 payment_status = CASE WHEN $2::text = 'CANCELLED'
 AND payment_status = 'PAID' THEN 'REFUND_REQUIRED'
 ELSE payment_status END
 WHERE id = $1`, [orderId, to]);
 if (to === 'DELIVERED' || to === 'CANCELLED') {
 await db.query(
 `UPDATE offers SET status = 'CANCELLED'
 WHERE order_id = $1 AND status = 'PENDING'`, [orderId]);
 if (order.rider_id) {
 await db.query(
 'UPDATE riders SET active_orders = active_orders - 1 WHERE id = $1',
 [order.rider_id]);
 }
 }
 await recordEvent(db, orderId, to, { by: user.role });
 return { changed: true };
 });
 const order = await findOrder(orderId);
 // Only publish and enqueue after the commit, never before.
 if (result.changed) {
 await publish(`order:${orderId}`, 'status', { status: to });
 if (to === 'READY') await enqueueDispatch(orderId);
 }
 return order;
}