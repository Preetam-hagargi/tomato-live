import { randomUUID } from 'node:crypto';
import { config } from '../../config.js';
import { query, tx } from '../../lib/db.js';
import { AppError, conflict, forbidden, notFound } from '../../lib/errors.js';
import { publish, recordEvent } from '../../lib/events.js';
import { sign, verifySignature } from './signature.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function simulatePayment(orderId, actor) {
 if (!actor.demo_session_id || actor.role !== 'customer') throw forbidden();
 const { rows: [order] } = await query(
  `SELECT id, total FROM scoped_orders
   WHERE id=$1 AND customer_id=$2 AND demo_session_id=$3`,
  [orderId, actor.sub, actor.demo_session_id]);
 if (!order) throw notFound('Order');
 const raw = Buffer.from(JSON.stringify({
  id: 'demo_' + randomUUID(), type: 'payment.succeeded',
  data: { order_id: order.id, amount: Number(order.total) },
 }));
 const t = Math.floor(Date.now() / 1000);
 const signature = sign(config.webhookSecret, t, raw);
 const { duplicate } = await processPayment(raw, `t=${t},v1=${signature}`, actor);
 return { simulated: true, order_id: order.id, amount: Number(order.total), payment_status: 'PAID', duplicate };
}

// Both sources verify the exact signed bytes and use the same durable payment transaction.
export async function processPayment(raw, signature, demoActor) {
 if (!Buffer.isBuffer(raw) || !verifySignature(signature, raw, config.webhookSecret)) {
  throw new AppError(401, 'BAD_SIGNATURE', 'Invalid signature');
 }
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

 const result = await tx(async db => {
  const claim = () => db.query(
   'INSERT INTO webhook_events (id) VALUES ($1) ON CONFLICT DO NOTHING', [id]);
  if (!demoActor && !(await claim()).rowCount) return { duplicate: true };

  const { rows: [order] } = await db.query(
   `SELECT o.*, s.demo_session_id FROM orders o JOIN scoped_orders s ON s.id=o.id
    WHERE o.id=$1 FOR UPDATE OF o`, [data.order_id]);
  if (!order) throw notFound('Order');
  if (Math.round(data.amount * 100) !== Math.round(order.total * 100)) {
   throw new AppError(422, 'AMOUNT_MISMATCH', 'Amount does not match');
  }
  if (demoActor) {
   if (order.demo_session_id !== demoActor.demo_session_id || order.customer_id !== demoActor.sub) {
    throw forbidden();
   }
   if (order.status !== 'PLACED' || order.payment_status === 'REFUND_REQUIRED') {
    throw conflict('INVALID_PAYMENT_STATE', 'Only placed orders can be paid in the demo');
   }
   // Serialize concurrent clicks on the order before claiming a new demo event.
   if (order.payment_status === 'PAID') return { duplicate: true };
   if (!(await claim()).rowCount) throw conflict('EVENT_CONFLICT', 'Duplicate payment event');
  }
  if (order.payment_status !== 'PENDING') return {};
  const next = order.status === 'CANCELLED' ? 'REFUND_REQUIRED' : 'PAID';
  await db.query('UPDATE orders SET payment_status=$2 WHERE id=$1', [order.id, next]);
  await recordEvent(db, order.id, 'PAYMENT_RECEIVED', { event_id: id, ...(demoActor ? { simulated: true } : {}) });
  return { paid: order.id };
 });
 if (result.paid) await publish(`order:${result.paid}`, 'status', { payment: 'PAID' });
 return { received: true, duplicate: result.duplicate === true };
}
