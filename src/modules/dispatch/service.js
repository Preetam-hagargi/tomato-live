import { config } from '../../config.js';
import { tx, query } from '../../lib/db.js';
import { AppError, conflict, notFound } from '../../lib/errors.js';
import { publish, recordEvent } from '../../lib/events.js';
import { enqueueDispatch, enqueueTimeout } from '../../lib/queue.js';
import { findNearby } from '../riders/geo.js';
import { distanceKm } from '../tracking/eta.js';
import { findOrder } from '../orders/service.js';
// Offers that are still open count against capacity.
const HAS_ROOM = `r.active_orders + (SELECT count(*) FROM offers f
 WHERE f.rider_id = r.id AND f.status = 'PENDING'
 AND f.expires_at > clock_timestamp()) < r.capacity`;
async function chooseRadius() {
 const { rows } = await query(
 `SELECT count(*)::int AS n FROM orders
 WHERE status = 'READY' AND rider_id IS NULL`);
 return rows[0].n > config.surgeThreshold
 ? config.surgeRadiusKm : config.radiusKm;
}
// Batching: put first any rider already collecting from the same restaurant
// whose other drop is close to this one.
async function preferBatch(order, candidates) {
 if (!config.batching) return candidates;
 const { rows } = await query(
 `SELECT rider_id, drop_lat, drop_lng FROM orders
 WHERE restaurant_id = $1 AND status = 'READY' AND rider_id IS NOT NULL`,
 [order.restaurant_id]);
 const good = new Set(rows.filter((o) => distanceKm(
 { lat: o.drop_lat, lng: o.drop_lng },
 { lat: order.drop_lat, lng: order.drop_lng }) <= config.batchDropKm)
 .map((o) => o.rider_id));
 return [...candidates].sort((a, b) => good.has(b.id) - good.has(a.id));
}
export async function dispatchOrder(orderId) {
 const order = await findOrder(orderId);
 if (order.status !== 'READY' || order.rider_id) return null;
 const radius = await chooseRadius();
 let candidates = await findNearby(order.pickup_lat, order.pickup_lng, radius);
 candidates = await preferBatch(order, candidates);
 if (candidates.length === 0) return null; // the sweeper will try again
 const offer = await tx(async (db) => {
 const locked = (await db.query(
 'SELECT status, rider_id FROM orders WHERE id = $1 FOR UPDATE',
 [orderId])).rows[0];
 if (locked.status !== 'READY' || locked.rider_id) return null;
 await db.query(
 `UPDATE offers SET status = 'EXPIRED' WHERE order_id = $1
 AND status = 'PENDING' AND expires_at <= clock_timestamp()`, [orderId]);
 const open = await db.query(
 `SELECT 1 FROM offers WHERE order_id = $1 AND status = 'PENDING'`,
 [orderId]);
 if (open.rowCount) return null;
 const tried = new Set((await db.query(
 `SELECT rider_id FROM offers WHERE order_id = $1
 AND created_at > clock_timestamp() - make_interval(secs => $2)`,
 [orderId, config.reofferCooldownSeconds])).rows.map((r) => r.rider_id));
 const ids = candidates.map((c) => c.id).filter((id) => !tried.has(id));
 const free = new Set((await db.query(
 `SELECT r.id FROM riders r WHERE r.id = ANY($1::uuid[]) AND ${HAS_ROOM}`,
 [ids])).rows.map((r) => r.id));
 for (const id of ids.filter((i) => free.has(i))) {
 // SKIP LOCKED: if another worker is using this rider, take the next one.
 const lock = await db.query(
 'SELECT id FROM riders WHERE id = $1 FOR NO KEY UPDATE SKIP LOCKED',
 [id]);
 if (!lock.rowCount) continue;
 // Check again now that we hold the lock.
 const room = await db.query(
 `SELECT 1 FROM riders r WHERE r.id = $1 AND ${HAS_ROOM}`, [id]);
 if (!room.rowCount) continue;
 const { rows } = await db.query(
 `INSERT INTO offers (order_id, rider_id, expires_at) VALUES ($1,$2,
 clock_timestamp() + make_interval(secs => $3)) RETURNING id`,
 [orderId, id, config.offerTtlSeconds]);
 await recordEvent(db, orderId, 'OFFERED', { rider_id: id });
 return { id: rows[0].id, riderId: id };
 }
 return null;
 });
 if (offer) await enqueueTimeout(offer.id, orderId);
 return offer;
}
export async function expireOverdueOffers() {
 const { rows } = await query(
 `UPDATE offers SET status = 'EXPIRED' WHERE status = 'PENDING'
 AND expires_at <= clock_timestamp() RETURNING order_id, rider_id`);
 for (const row of rows) {
 await recordEvent({ query }, row.order_id, 'OFFER_EXPIRED',
 { rider_id: row.rider_id });
 await enqueueDispatch(row.order_id);
 }
}
export async function acceptOffer(riderId, offerId) {
 const found = (await query(
 'SELECT order_id, rider_id FROM offers WHERE id = $1', [offerId])).rows[0];
 if (!found || found.rider_id !== riderId) throw notFound('Offer');
 const orderId = found.order_id;
 const fresh = await tx(async (db) => {
 // Lock order first, then offer, then rider. Same order everywhere.
 const order = (await db.query(
 'SELECT status, rider_id FROM orders WHERE id = $1 FOR UPDATE',
 [orderId])).rows[0];
 const offer = (await db.query(
 'SELECT status FROM offers WHERE id = $1 FOR UPDATE',
 [offerId])).rows[0];
 if (offer.status === 'ACCEPTED' && order.rider_id === riderId) return false;
 const expired = new AppError(410, 'OFFER_EXPIRED', 'Offer has expired');
 if (offer.status === 'EXPIRED') throw expired;
 if (offer.status !== 'PENDING' || order.status !== 'READY'
 || order.rider_id) {
 throw conflict('OFFER_UNAVAILABLE', 'Offer is no longer available');
 }
 // The time check is done by the database, even if the timer job is late.
 const won = await db.query(
 `UPDATE offers SET status = 'ACCEPTED'
 WHERE id = $1 AND expires_at > clock_timestamp()`, [offerId]);
 if (!won.rowCount) throw expired;
 const room = await db.query(
 `UPDATE riders SET active_orders = active_orders + 1
 WHERE id = $1 AND active_orders < capacity`, [riderId]);
 if (!room.rowCount) {
 throw conflict('CAPACITY_EXCEEDED', 'You are at full capacity');
 }
 await db.query('UPDATE orders SET rider_id = $2 WHERE id = $1',
 [orderId, riderId]);
 await recordEvent(db, orderId, 'RIDER_ASSIGNED', { rider_id: riderId });
 return true;
 });
 if (fresh) {
 await publish(`order:${orderId}`, 'status', { rider_id: riderId });
 }
 return { offer_id: offerId, order_id: orderId, accepted: true };
}
export async function rejectOffer(riderId, offerId) {
 const { rows } = await query(
 `UPDATE offers SET status = 'REJECTED'
 WHERE id = $1 AND rider_id = $2 AND status = 'PENDING' RETURNING order_id`,
 [offerId, riderId]);
 if (!rows[0]) throw conflict('OFFER_UNAVAILABLE', 'Nothing to reject');
 await enqueueDispatch(rows[0].order_id);
 return { offer_id: offerId, rejected: true };
}