import { requireRole, uuidParams, latLng } from '../../lib/auth.js';
import { query } from '../../lib/db.js';
import { page, pageSchema } from '../../lib/pagination.js';
import { TRANSITIONS } from './state.js';
import { deliveryTime, assertCanView, changeStatus, createOrder, findOrder, toOrder }
 from './service.js';
export default async function orderRoutes(app) {
 app.post('/api/orders', {
 onRequest: requireRole('customer'),
 schema: {
 tags: ['orders'],
 headers: {
 type: 'object', required: ['idempotency-key'],
 properties: {
 'idempotency-key': { type: 'string', minLength: 1, maxLength: 200 },
 },
 },
 body: {
 type: 'object', additionalProperties: false,
 required: ['restaurant_id', 'items'],
 properties: {
 restaurant_id: { type: 'string', format: 'uuid' },
 delivery_location: latLng,
 items: {
 type: 'array', minItems: 1, maxItems: 50,
 items: {
 type: 'object', additionalProperties: false,
 required: ['name', 'quantity', 'price'],
 properties: {
 name: { type: 'string', minLength: 1, maxLength: 100 },
 quantity: { type: 'integer', minimum: 1, maximum: 100 },
 price: { type: 'number', minimum: 0, maximum: 100000 },
 },
 },
 },
 },
 },
 },
 }, async (req, reply) => {
 const { order, replayed } = await createOrder(
 req.user.sub, req.headers['idempotency-key'], req.body, req.user.demo_session_id);
 if (replayed) reply.header('Idempotent-Replayed', 'true');
 return reply.code(201).send(toOrder(order));
 });
 app.get('/api/orders', {
  onRequest: requireRole('customer', 'restaurant', 'rider', 'demo_admin', 'admin'),
  schema: { tags: ['orders'], querystring: pageSchema({ status: { enum: Object.keys(TRANSITIONS) } }) },
 }, async req => {
  const { limit, offset } = page(req.query);
  const { role, sub, demo_session_id } = req.user;
  const { rows } = await query(
   `SELECT o.*, ${deliveryTime}, r.lat AS pickup_lat, r.lng AS pickup_lng
    FROM scoped_orders o JOIN restaurants r ON r.id=o.restaurant_id
    WHERE o.demo_session_id IS NOT DISTINCT FROM $1::uuid
    AND CASE $2::text
      WHEN 'customer' THEN o.customer_id=$3
      WHEN 'restaurant' THEN o.restaurant_id=$3
      WHEN 'rider' THEN o.rider_id=$3
      WHEN 'demo_admin' THEN $1 IS NOT NULL
      WHEN 'admin' THEN $1 IS NULL
      ELSE false END
    AND ($4::text IS NULL OR o.status=$4)
    ORDER BY o.created_at DESC, o.id DESC LIMIT $5 OFFSET $6`,
   [demo_session_id ?? null, role, sub, req.query.status ?? null, limit + 1, offset]);
  return { orders: rows.slice(0, limit).map(toOrder), limit, offset, has_more: rows.length > limit };
 });
 app.get('/api/orders/:id', {
 onRequest: requireRole(),
 schema: { tags: ['orders'], params: uuidParams('id') },
 }, async (req) => {
 const order = await findOrder(req.params.id);
 assertCanView(order, req.user);
 return toOrder(order);
 });
 app.post('/api/orders/:id/status', {
 onRequest: requireRole(),
 schema: {
 tags: ['orders'], params: uuidParams('id'),
 body: {
 type: 'object', additionalProperties: false, required: ['status'],
 properties: {
 status: { enum:
 ['ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED'] },
 },
 },
 },
 }, async (req) =>
 toOrder(await changeStatus(req.params.id, req.body.status, req.user)));
}