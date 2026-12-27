import { Queue } from 'bullmq';
import { createRedis } from './redis.js';
import { config } from '../config.js';
export const QUEUE_NAME = 'dispatch';
const connection = createRedis();
export const dispatchQueue = new Queue(QUEUE_NAME, { connection });
dispatchQueue.on('error', err => console.error('Dispatch queue', err.code ?? err.name));
export async function closeQueue() {
 try { await dispatchQueue.close(); } finally { connection.disconnect(); }
}
const defaults = {
 removeOnComplete: true,
 removeOnFail: true,
 attempts: 3,
 backoff: { type: 'exponential', delay: 500 },
};
// If Redis hiccups here, the sweeper in the worker picks the order up later.
const add = (name, data, options) => dispatchQueue
 .add(name, data, { ...defaults, ...options })
 .catch((error) => console.error('enqueue failed', error.code ?? error.name));
export const enqueueDispatch = (orderId, options) =>
 add('dispatch', { orderId }, options);
export const enqueueTimeout = (offerId, orderId) =>
 add('timeout', { offerId, orderId }, {
 delay: config.offerTtlSeconds * 1000 + 250,
 jobId: `timeout-${offerId}`,
 });