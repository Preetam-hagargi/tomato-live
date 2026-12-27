import { config } from '../../config.js';
import { requireRole, uuidParams } from '../../lib/auth.js';
import { query } from '../../lib/db.js';
import { simulatePayment } from '../payments/service.js';
import { profiles } from '../riders/profile.js';
import { TRANSITIONS } from '../orders/state.js';

async function orderCounts(session) {
 const { rows } = await query(
  `SELECT status, payment_status, count(*)::int AS n, count(rider_id)::int AS assigned
   FROM scoped_orders WHERE demo_session_id=$1 GROUP BY status,payment_status`, [session]);
 const by_status = Object.fromEntries(Object.keys(TRANSITIONS).map(status => [status, 0]));
 const by_payment_status = { PENDING: 0, PAID: 0, REFUND_REQUIRED: 0 };
 let total = 0;
 let assigned = 0;
 for (const row of rows) {
  total += row.n;
  assigned += row.assigned;
  by_status[row.status] += row.n;
  by_payment_status[row.payment_status] += row.n;
 }
 return { total, by_status, by_payment_status, assigned, delivered: by_status.DELIVERED };
}

async function offerCounts(session) {
 // Report persisted outcomes. The expiry worker records EXPIRED on its next pass.
 const { rows } = await query(
  'SELECT status, count(*)::int AS n FROM scoped_offers WHERE demo_session_id=$1 GROUP BY status',
  [session]);
 const counts = { PENDING: 0, ACCEPTED: 0, REJECTED: 0, EXPIRED: 0, CANCELLED: 0 };
 for (const row of rows) counts[row.status] = row.n;
 return counts;
}

async function recentEvents(session) {
 const { rows } = await query(
  `SELECT e.id, e.order_id, e.type, e.created_at
   FROM order_events e JOIN scoped_orders o ON o.id=e.order_id
   WHERE o.demo_session_id=$1 ORDER BY e.id DESC LIMIT 25`, [session]);
 return rows;
}

export default async function dashboardRoutes(app) {
 if (!config.enableDemo) return;
 const empty = { type: 'object', properties: {}, additionalProperties: false };
 app.post('/api/demo/orders/:id/pay', {
  onRequest: requireRole('customer'),
  schema: { tags: ['demo'], summary: 'Simulate a payment using the stored order total',
   params: uuidParams('id'), body: empty, querystring: empty },
 }, async req => simulatePayment(req.params.id, req.user));

 app.get('/api/demo/admin/overview', {
  onRequest: requireRole('demo_admin'), schema: { tags: ['demo'], querystring: empty },
 }, async req => {
  const session = req.user.demo_session_id;
  const [orders, riders, offers, recent_events] = await Promise.all([
   orderCounts(session), profiles(session), offerCounts(session), recentEvents(session),
  ]);
  return { scope: 'demo_session', session_id: session, orders, riders, offers, recent_events };
 });
}
