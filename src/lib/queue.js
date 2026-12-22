import { Queue } from 'bullmq';
import { createRedis } from './redis.js';
import { config } from '../config.js';
export const QUEUE_NAME = 'dispatch';
export const dispatchQueue = new Queue(QUEUE_NAME, { connection: createRedis() });
const defaults = {
 removeOnComplete: true,
 removeOnFail: true,
 attempts: 3,
 backoff: { type: 'exponential', delay: 500 },
};
// If Redis hiccups here, the sweeper in the worker picks the order up later.
const add = (name, data, options) => dispatchQueue
 .add(name, data, { ...defaults, ...options })
 .catch((error) => console.error('enqueue failed', error.message));
export const enqueueDispatch = (orderId, options) =>
 add('dispatch', { orderId }, options);
export const enqueueTimeout = (offerId, orderId) =>
 add('timeout', { offerId, orderId }, {
 delay: config.offerTtlSeconds * 1000 + 250,
 jobId: `timeout-${offerId}`,
 });