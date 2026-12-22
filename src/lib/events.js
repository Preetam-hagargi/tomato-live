import { createRedis, redis } from './redis.js';
// Redis pub/sub, so live updates work even with several API instances.
let subscriber;
const listeners = new Map();
export async function publish(channel, type, data) {
 const message = JSON.stringify({ type, data, at: new Date().toISOString() });
 await redis.publish(channel, message).catch(() => {});
}
export async function subscribe(channel, listener) {
 if (!subscriber) {
 subscriber = createRedis();
 subscriber.on('message', (ch, raw) => {
 for (const fn of listeners.get(ch) ?? []) fn(JSON.parse(raw));
 });
 }
 if (!listeners.has(channel)) listeners.set(channel, new Set());
 listeners.get(channel).add(listener);
 await subscriber.subscribe(channel);
 return () => {
 const set = listeners.get(channel);
 set?.delete(listener);
 if (set && set.size === 0) {
 listeners.delete(channel);
 subscriber.unsubscribe(channel).catch(() => {});
 }
 };
}
// The permanent history of an order. Call it inside the same transaction.
export const recordEvent = (db, orderId, type, data = {}) => db.query(
 'INSERT INTO order_events (order_id, type, data) VALUES ($1,$2,$3)',
 [orderId, type, data]);
