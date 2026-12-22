import { requireRole, uuidParams, latLng } from '../../lib/auth.js';
import { assertCanView, changeStatus, createOrder, findOrder, toOrder }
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
 req.user.sub, req.headers['idempotency-key'], req.body);
 if (replayed) reply.header('Idempotent-Replayed', 'true');
 return reply.code(201).send(toOrder(order));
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