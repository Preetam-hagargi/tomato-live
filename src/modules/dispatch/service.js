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
async function chooseRadius(session) {
 const { rows } = await query(
 `SELECT count(*)::int AS n FROM scoped_orders
 WHERE status = 'READY' AND rider_id IS NULL
 AND demo_session_id IS NOT DISTINCT FROM $1::uuid`, [session]);
 return rows[0].n > config.surgeThreshold
 ? config.surgeRadiusKm : config.radiusKm;
}
// Batching: put first any rider already collecting from the same restaurant
// whose other drop is close to this one.
async function preferBatch(order, candidates) {
 if (!config.batching) return candidates;
 const { rows } = await query(
 `SELECT rider_id, drop_lat, drop_lng FROM scoped_orders
 WHERE restaurant_id = $1 AND status = 'READY' AND rider_id IS NOT NULL`,
 [order.restaurant_id]);
 const good = new Set(rows.filter((o) => distanceKm(
 { lat: o.drop_lat, lng: o.drop_lng },
 { lat: order.drop_lat, lng: order.drop_lng }) <= config.batchDropKm)
 .map((o) => o.rider_id));
 return [...candidates].sort((a, b) => good.has(b.id) - good.has(a.id));
}
export async function dispatchOrder(orderId) {
 // Jobs may outlive a cleaned-up session. A missing or expired order is a no-op.
 const order = await findOrder(orderId).catch(error => {
  if (error.code === 'NOT_FOUND') return null;
  throw error;
 });
 if (!order) return null;
 if (order.status !== 'READY' || order.rider_id) return null;
 const radius = await chooseRadius(order.demo_session_id);
 let candidates = await findNearby(order.pickup_lat, order.pickup_lng, radius, order.demo_session_id);
 candidates = await preferBatch(order, candidates);
 if (candidates.length === 0) return null; // the sweeper will try again
 const offer = await tx(async (db) => {
 if (order.demo_session_id) {
  const active = await db.query(
   'SELECT id FROM demo_sessions WHERE id=$1 AND expires_at>clock_timestamp() FOR SHARE',
   [order.demo_session_id]);
  if (!active.rowCount) return null;
 }
 const locked = (await db.query(
 'SELECT status, rider_id FROM orders WHERE id = $1 FOR UPDATE',
 [orderId])).rows[0];
 if (!locked || locked.status !== 'READY' || locked.rider_id) return null;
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
 `SELECT r.id FROM riders r JOIN users u ON u.id=r.id WHERE r.id = ANY($1::uuid[])
 AND u.demo_session_id IS NOT DISTINCT FROM $2::uuid AND ${HAS_ROOM}`,
 [ids, order.demo_session_id])).rows.map((r) => r.id));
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
 `INSERT INTO offers (order_id, rider_id, expires_at)
 SELECT $1,$2,clock_timestamp()+make_interval(secs => $3)
 WHERE $4::uuid IS NULL OR EXISTS (
 SELECT 1 FROM demo_sessions WHERE id=$4 AND expires_at>clock_timestamp()) RETURNING id`,
 [orderId, id, config.offerTtlSeconds, order.demo_session_id]);
 if (!rows.length) return null;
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
 // Lock orders before offers, like acceptance and cleanup. A busy order
 // stays eligible for the next sweep instead of reversing the lock order.
 `WITH due AS MATERIALIZED (
   SELECT s.id FROM scoped_offers s JOIN orders o ON o.id=s.order_id
   WHERE s.status='PENDING' AND s.expires_at<=clock_timestamp()
   FOR UPDATE OF o SKIP LOCKED
 ), expired AS (
   UPDATE offers f SET status='EXPIRED' FROM due s
   WHERE s.id=f.id AND f.status='PENDING' AND f.expires_at<=clock_timestamp()
   RETURNING f.order_id, f.rider_id
 )
 INSERT INTO order_events(order_id,type,data)
 SELECT order_id,'OFFER_EXPIRED',jsonb_build_object('rider_id',rider_id)
 FROM expired RETURNING order_id`);
 for (const row of rows) await enqueueDispatch(row.order_id);
}
export async function acceptOffer(riderId, offerId, session = null) {
 const found = (await query(
 `SELECT order_id, rider_id FROM scoped_offers WHERE id = $1
 AND demo_session_id IS NOT DISTINCT FROM $2::uuid`, [offerId, session])).rows[0];
 if (!found || found.rider_id !== riderId) throw notFound('Offer');
 const orderId = found.order_id;
 const fresh = await tx(async (db) => {
 // Lock order first, then offer, then rider. Same order everywhere.
 const order = (await db.query(
 'SELECT status, rider_id FROM orders WHERE id = $1 FOR UPDATE',
 [orderId])).rows[0];
 const offer = (await db.query(
  `SELECT f.status FROM offers f JOIN scoped_offers s ON s.id=f.id
 WHERE f.id=$1 AND s.demo_session_id IS NOT DISTINCT FROM $2::uuid FOR UPDATE OF f`,
 [offerId, session])).rows[0];
 if (!order || !offer) throw notFound('Offer');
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
export async function rejectOffer(riderId, offerId, session = null) {
 const { rows } = await query(
 `UPDATE offers SET status = 'REJECTED'
 WHERE id = $1 AND rider_id = $2 AND status = 'PENDING'
 AND id IN (SELECT id FROM scoped_offers WHERE demo_session_id IS NOT DISTINCT FROM $3::uuid)
 RETURNING order_id`, [offerId, riderId, session]);
 if (!rows[0]) throw conflict('OFFER_UNAVAILABLE', 'Nothing to reject');
 await enqueueDispatch(rows[0].order_id);
 return { offer_id: offerId, rejected: true };
}