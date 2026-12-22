import { requireRole, uuidParams } from '../../lib/auth.js';
import { subscribe } from '../../lib/events.js';
import { getLocation } from '../riders/geo.js';
import { assertCanView, findOrder, toOrder } from '../orders/service.js';
import { estimateEta } from './eta.js';
const open = new Set();
const FINAL = ['DELIVERED', 'CANCELLED'];
export async function etaFor(order) {
 const rider = order.rider_id ? await getLocation(order.rider_id) : null;
 const seconds = estimateEta({
 status: order.status,
 acceptedAt: order.accepted_at,
 pickup: { lat: order.pickup_lat, lng: order.pickup_lng },
 drop: { lat: order.drop_lat, lng: order.drop_lng },
 assigned: Boolean(order.rider_id),
 rider,
 });
 return { eta_seconds: seconds, rider_location: rider };
}
export default async function trackingRoutes(app) {
 app.addHook('preClose', async () => { for (const close of open) close(); });
 app.get('/api/orders/:id/track', {
 // Browsers cannot set headers on EventSource, so ?token= is allowed here.
 onRequest: [async (req) => {
 if (!req.headers.authorization && req.query.token) {
 req.headers.authorization = `Bearer ${req.query.token}`;
 }
 }, requireRole('customer', 'restaurant', 'admin')],
 schema: { tags: ['tracking'], params: uuidParams('id') },
 }, async (req, reply) => {
 let order = await findOrder(req.params.id);
 assertCanView(order, req.user);
 reply.hijack(); // from here on we write to the socket ourselves
 const res = reply.raw;
 res.writeHead(200, {
 'Content-Type': 'text/event-stream',
 'Cache-Control': 'no-cache, no-transform',
 'X-Accel-Buffering': 'no',
 Connection: 'keep-alive',
 });
const cleanups = [];
 const timers = [];
 let closed = false;
 let riderId = null;
 const send = (event, data) => {
 if (!closed) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
 };
 const close = () => {
 if (closed) return;
 closed = true;
 timers.forEach(clearInterval);
 cleanups.forEach((stop) => stop());
 open.delete(close);
 res.end();
 };
 open.add(close);
 req.raw.on('close', close);
 const sendEta = async () => {
 const { eta_seconds } = await etaFor(order);
 send('eta', { eta_seconds });
 };
 const followRider = async () => {
 if (!order.rider_id || riderId === order.rider_id) return;
 riderId = order.rider_id;
 const stop = await subscribe(`rider:${riderId}`, ({ data }) => {
 send('location', data);
 sendEta().catch(() => {});
 });
 if (closed) stop(); else cleanups.push(stop);
 };
 const refresh = async (event) => {
    order = await findOrder(order.id);
 const { eta_seconds, rider_location } = await etaFor(order);
 send(event, { ...toOrder(order), eta_seconds, rider_location });
 await followRider();
 if (FINAL.includes(order.status)) close();
 };
 try {
 // Subscribe first, then read, so no update can slip between the two.
 const stop = await subscribe(`order:${order.id}`,
 () => refresh('status').catch((e) => req.log.error(e)));
 if (closed) return stop();
 cleanups.push(stop);
 await refresh('snapshot');
 if (closed) return;
 timers.push(setInterval(() => res.write(': ping\n\n'), 15000));
 timers.push(setInterval(() => sendEta().catch(() => {}), 10000));
 } catch (error) {
 req.log.error(error);
 close();
 }
 });
}