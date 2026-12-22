import { createHmac, timingSafeEqual } from 'node:crypto';
export const sign = (secret, timestamp, rawBody) =>
 createHmac('sha256', secret)
 .update(`${timestamp}.`).update(rawBody).digest('hex');
// Header format: t=<unix seconds>,v1=<hex>
export function verifySignature(header, rawBody, secret,
 now = Math.floor(Date.now() / 1000), tolerance = 300) {
 const match = /^t=(\d{1,12}),v1=([0-9a-f]{64})$/i.exec(header ?? '');
 if (!match) return false;
 const [, timestamp, given] = match;
 if (Math.abs(now - Number(timestamp)) > tolerance) return false;
 const expected = Buffer.from(sign(secret, timestamp, rawBody), 'hex');
 return timingSafeEqual(expected, Buffer.from(given, 'hex'));
}