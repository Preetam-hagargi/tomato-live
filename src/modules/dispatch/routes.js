import { requireRole, uuidParams, assertSelf } from '../../lib/auth.js';
import { query } from '../../lib/db.js';
import { acceptOffer, rejectOffer } from './service.js';
export default async function offerRoutes(app) {
 const onRequest = requireRole('rider', 'admin');
 app.get('/api/riders/:id/offers', {
 onRequest: requireRole('rider', 'admin', 'demo_admin'), schema: { tags: ['dispatch'], params: uuidParams('id') },
 }, async (req) => {
 await assertSelf(req, req.params.id);
 const { rows } = await query(
 `SELECT f.id AS offer_id, f.order_id, f.created_at, f.expires_at,
 json_build_object('lat',r.lat,'lng',r.lng) AS pickup_location,
 json_build_object('lat',o.drop_lat,'lng',o.drop_lng) AS delivery_location
 FROM scoped_offers f JOIN orders o ON o.id=f.order_id
 JOIN restaurants r ON r.id=o.restaurant_id
 WHERE f.rider_id = $1 AND f.demo_session_id IS NOT DISTINCT FROM $2::uuid
 AND f.status = 'PENDING' AND f.expires_at > clock_timestamp()
 ORDER BY f.created_at`, [req.params.id, req.user.demo_session_id ?? null]);
 return { offers: rows, server_time: new Date() };
 });
 for (const [action, run] of [['accept', acceptOffer], ['reject', rejectOffer]]) {
 app.post(`/api/riders/:id/offers/:offerId/${action}`, {
 onRequest,
 schema: { tags: ['dispatch'], params: uuidParams('id', 'offerId') },
 }, async (req) => {
 await assertSelf(req, req.params.id);
 return run(req.params.id, req.params.offerId, req.user.demo_session_id);
 });
 }
}