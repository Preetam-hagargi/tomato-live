// Sends a signed payment webhook, like a payment provider would.
// Usage: node --env-file=.env scripts/pay.js ORDER_ID AMOUNT [EVENT_ID] [--forge]
import { sign } from '../src/modules/payments/signature.js';
const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const [orderId, amount, eventId = `evt_${Date.now()}`] = args;
const base = process.env.BASE_URL ?? 'http://localhost:3000';
const secret = process.argv.includes('--forge')
 ? 'wrong-secret' : process.env.WEBHOOK_SECRET;
const body = JSON.stringify({ id: eventId, type: 'payment.succeeded',
 data: { order_id: orderId, amount: Number(amount) } });
const t = Math.floor(Date.now() / 1000);
const res = await fetch(`${base}/api/payments/webhook`, {
 method: 'POST',
 headers: { 'content-type': 'application/json',
 'x-signature': `t=${t},v1=${sign(secret, t, body)}` },
 body,
});
console.log(res.status, await res.text());
