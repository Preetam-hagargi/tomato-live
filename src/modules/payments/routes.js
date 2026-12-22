import { config } from '../../config.js';
import { tx } from '../../lib/db.js';
import { AppError, notFound } from '../../lib/errors.js';
import { publish, recordEvent } from '../../lib/events.js';
import { verifySignature } from './signature.js';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export default async function paymentRoutes(app) {
 // Inside this plugin only: keep the body as raw bytes for the HMAC.
 app.removeAllContentTypeParsers();
 app.addContentTypeParser('application/json', { parseAs: 'buffer' },
 (req, body, done) => done(null, body));
 app.post('/api/payments/webhook', {
 config: { rateLimit: false },
 schema: { tags: ['payments'], security: [] },
 }, async (req) => {
 const raw = req.body;
 const ok = Buffer.isBuffer(raw) && verifySignature(
 req.headers['x-signature'], raw, config.webhookSecret);
 if (!ok) throw new AppError(401, 'BAD_SIGNATURE', 'Invalid signature');
 let event;
 try {
 event = JSON.parse(raw.toString('utf8'));
 } catch {
 throw new AppError(400, 'BAD_REQUEST', 'Body is not JSON');
 }
 const { id, type, data } = event ?? {};
 if (typeof id !== 'string' || !id || typeof type !== 'string') {
 throw new AppError(400, 'VALIDATION_ERROR', 'id and type are required');
 }
 if (type !== 'payment.succeeded') return { received: true, ignored: true };
 if (!UUID.test(data?.order_id) || typeof data?.amount !== 'number') {
 throw new AppError(400, 'VALIDATION_ERROR', 'Bad order_id or amount');
 }
 const result = await tx(async (db) => {
 const seen = await db.query(
 'INSERT INTO webhook_events (id) VALUES ($1) ON CONFLICT DO NOTHING',
 [id]);
 if (seen.rowCount === 0) return { duplicate: true };
 const order = (await db.query(
 'SELECT * FROM orders WHERE id = $1 FOR UPDATE',
 [data.order_id])).rows[0];
 // Throwing rolls back the event id too, so the sender may retry.
 if (!order) throw notFound('Order');
 if (Math.round(data.amount * 100) !== Math.round(order.total * 100)) {
 throw new AppError(422, 'AMOUNT_MISMATCH', 'Amount does not match');
 }
 if (order.payment_status !== 'PENDING') return {};
 const next = order.status === 'CANCELLED' ? 'REFUND_REQUIRED' : 'PAID';
 await db.query('UPDATE orders SET payment_status = $2 WHERE id = $1',
 [order.id, next]);
 await recordEvent(db, order.id, 'PAYMENT_RECEIVED', { event_id: id });
 return { paid: order.id };
 });
 if (result.paid) {
 await publish(`order:${result.paid}`, 'status', { payment: 'PAID' });
 }
 return { received: true, duplicate: result.duplicate === true };
 });
}