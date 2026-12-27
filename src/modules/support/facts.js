import { query } from '../../lib/db.js';
import { findOrder } from '../orders/service.js';
import { etaFor } from '../tracking/routes.js';
// Each tool reads real data for ONE order, chosen by the server, not the model.
export function buildTools(orderId) {
 return {
 get_order: async () => {
 const o = await findOrder(orderId);
 return { status: o.status, payment_status: o.payment_status,
 rider_id: o.rider_id, created_at: o.created_at,
 accepted_at: o.accepted_at, ready_at: o.ready_at,
 picked_up_at: o.picked_up_at };
 },
 get_offers: async () => (await query(
 `SELECT status, created_at, expires_at FROM scoped_offers
 WHERE order_id = $1 ORDER BY created_at`, [orderId])).rows,
 get_rider_location: async () => {
 const o = await findOrder(orderId);
 return (await etaFor(o)).rider_location; // null = offline or unassigned
 },
 get_events: async () => (await query(
 `SELECT type, created_at FROM order_events
 WHERE order_id = $1 ORDER BY id`, [orderId])).rows,
 get_eta: async () => {
 const { eta_seconds } = await etaFor(await findOrder(orderId));
 return { eta_seconds,
 eta_minutes: eta_seconds == null ? null : Math.ceil(eta_seconds / 60) };
 },
 };
}
export async function gatherFacts(tools) {
 const [order, offers, rider, events, eta] = await Promise.all([
 tools.get_order(), tools.get_offers(), tools.get_rider_location(),
 tools.get_events(), tools.get_eta(),
 ]);
 return { order, offers, rider, events, eta_seconds: eta.eta_seconds };
}