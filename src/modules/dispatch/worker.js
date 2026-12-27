import { Worker } from 'bullmq';
import { createRedis } from '../../lib/redis.js';
import { query } from '../../lib/db.js';
import { QUEUE_NAME, enqueueDispatch } from '../../lib/queue.js';
import { cleanupExpired } from '../demo/cleanup.js';
import { removeStale } from '../riders/geo.js';
import { dispatchOrder, expireOverdueOffers } from './service.js';
export function startWorker() {
 const connection = createRedis({ maxRetriesPerRequest: null });
 const worker = new Worker(QUEUE_NAME, async (job) => {
 if (job.name === 'timeout') await expireOverdueOffers();
 else await dispatchOrder(job.data.orderId);
 }, {
 connection,
 concurrency: 10,
 });
 worker.on('error', error => console.error('Worker connection', error.code ?? error.name));
 worker.on('failed', (job, error) =>
 console.error('job failed', job?.name, error.code ?? error.name));
 // Safety net: repairs anything a crash or Redis restart may have lost.
 let pending;
 async function sweep() {
 try {
 await removeStale();
 await expireOverdueOffers();
 const { rows } = await query(
 `SELECT o.id FROM scoped_orders o WHERE o.status = 'READY'
 AND o.rider_id IS NULL AND NOT EXISTS (SELECT 1 FROM offers f
 WHERE f.order_id = o.id AND f.status = 'PENDING')
 ORDER BY o.ready_at LIMIT 300`);
 for (const { id } of rows) {
 await enqueueDispatch(id, { jobId: `sweep-${id}`, attempts: 1 });
 }
 await cleanupExpired();
 } catch (error) {
 console.error('sweeper', error.code ?? error.name);
 }
 }
 const sweeper = setInterval(() => {
 if (!pending) pending = sweep().finally(() => { pending = null; });
 }, 3000);
 return async () => {
 clearInterval(sweeper);
 try {
  await pending;
  await worker.close();
 } finally { connection.disconnect(); }
 };
}