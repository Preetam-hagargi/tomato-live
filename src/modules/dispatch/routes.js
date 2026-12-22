import { requireRole, uuidParams, assertSelf } from '../../lib/auth.js';
import { query } from '../../lib/db.js';
import { acceptOffer, rejectOffer } from './service.js';
export default async function offerRoutes(app) {
 const onRequest = requireRole('rider', 'admin');
 app.get('/api/riders/:id/offers', {
 onRequest, schema: { tags: ['dispatch'], params: uuidParams('id') },
 }, async (req) => {
 assertSelf(req, req.params.id);
 const { rows } = await query(
 `SELECT id AS offer_id, order_id FROM offers WHERE rider_id = $1
 AND status = 'PENDING' AND expires_at > clock_timestamp()
 ORDER BY created_at`, [req.params.id]);
 return { offers: rows };
 });
 for (const [action, run] of [['accept', acceptOffer], ['reject', rejectOffer]]) {
 app.post(`/api/riders/:id/offers/:offerId/${action}`, {
 onRequest,
 schema: { tags: ['dispatch'], params: uuidParams('id', 'offerId') },
 }, async (req) => {
 assertSelf(req, req.params.id);
 return run(req.params.id, req.params.offerId);
 });
 }
}