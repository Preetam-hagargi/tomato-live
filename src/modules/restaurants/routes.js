import { requireRole, uuidParams } from '../../lib/auth.js';
import { query } from '../../lib/db.js';
import { notFound } from '../../lib/errors.js';
import { page, pageSchema } from '../../lib/pagination.js';
import { menu } from './menu.js';

export default async function restaurantRoutes(app) {
 const onRequest = requireRole('customer', 'restaurant', 'rider', 'admin', 'demo_admin');
 app.get('/api/restaurants', {
  onRequest, schema: { tags: ['restaurants'], querystring: pageSchema() },
 }, async req => {
  const { limit, offset } = page(req.query);
  const { rows } = await query(
   `SELECT r.id, u.name, json_build_object('lat',r.lat,'lng',r.lng) AS pickup_location
    FROM restaurants r JOIN users u ON u.id=r.id
    WHERE u.demo_session_id IS NOT DISTINCT FROM $1::uuid
    ORDER BY u.name, r.id LIMIT $2 OFFSET $3`,
   [req.user.demo_session_id ?? null, limit + 1, offset]);
  return { restaurants: rows.slice(0, limit), limit, offset, has_more: rows.length > limit };
 });

 app.get('/api/restaurants/:id/menu', {
  onRequest, schema: { tags: ['restaurants'], params: uuidParams('id') },
 }, async req => {
  const session = req.user.demo_session_id;
  const { rows } = await query(
   `SELECT r.id FROM restaurants r JOIN users u ON u.id=r.id
    WHERE r.id=$1 AND u.demo_session_id IS NOT DISTINCT FROM $2::uuid`,
   [req.params.id, session ?? null]);
  if (!rows.length) throw notFound('Restaurant');
  return { restaurant_id: rows[0].id, items: session ? menu : [] };
 });
}
