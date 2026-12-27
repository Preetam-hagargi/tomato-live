import { requireRole, uuidParams } from '../../lib/auth.js';
import { validateDemoSession } from '../demo/session.js';
import { config } from '../../config.js';
import { AppError } from '../../lib/errors.js';
import { budget, streamLease } from '../../lib/budget.js';
import { subscriptions } from '../../lib/events.js';
import { getLocation } from '../riders/geo.js';
import { assertCanView, findOrder, toOrder } from '../orders/service.js';
import { estimateEta } from './eta.js';

const FINAL = ['DELIVERED', 'CANCELLED'];
export async function etaFor(order) {
 const rider = order.rider_id && !FINAL.includes(order.status) ? await getLocation(order.rider_id, order.demo_session_id) : null;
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
 const open = new Set();
 let stopping = false;
 const closeAll = () => { for (const close of open) close(); };
 const bus = subscriptions(closeAll);
 const { subscribe } = bus;
 app.addHook('preClose', async () => {
  stopping = true;
  closeAll();
  bus.close();
 });
 app.get('/api/orders/:id/track', {
 // Legacy EventSource clients only outside public mode.
 onRequest: [async (req) => {
 if (!config.publicDemo && !req.headers.authorization && typeof req.query.token === 'string') {
 req.headers.authorization = `Bearer ${req.query.token}`;
 }
 }, requireRole('customer', 'restaurant', 'admin', 'demo_admin')],
 schema: { tags: ['tracking'], params: uuidParams('id') },
 }, async (req, reply) => {
 let order = await findOrder(req.params.id);
 assertCanView(order, req.user);
 const session = req.user.demo_session_id;
 await budget(session, 'tracking', config.streamRate);
 const lease = session && await streamLease(session, config.streamLimit);
 if (stopping || reply.raw.destroyed) {
  await lease?.release();
  throw new AppError(503, 'CLOSING', 'Tracking unavailable');
 }
 reply.hijack(); // from here on we write to the socket ourselves
 const res = reply.raw;
 res.writeHead(200, {
 ...reply.getHeaders(),
 'Content-Type': 'text/event-stream',
 'Cache-Control': 'no-cache, no-transform',
 'X-Accel-Buffering': 'no',
 Connection: 'keep-alive',
 });
 const cleanups = [];
 if (lease) cleanups.push(lease.release);
 const timers = [];
 let closed = false;
 let riderId = null;
 const send = (event, data) => {
 if (!closed && !res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)) close();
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
 if (req.user.demo_session_id) {
  const expiry = setTimeout(close, Math.max(0, req.user.exp * 1000 - Date.now()));
  cleanups.push(() => clearTimeout(expiry));
 }
 res.once('close', close);
 const sendEta = async () => {
 if (req.user.demo_session_id) {
  try { await validateDemoSession(req.user); } catch { return close(); }
 }
 const { eta_seconds } = await etaFor(order);
 send('eta', { eta_seconds });
 };
 const followRider = async () => {
 if (closed || !order.rider_id || riderId === order.rider_id) return;
 riderId = order.rider_id;
 // A rider ping can race the terminal status notification on another channel.
 // Check durable state before forwarding coordinates to an existing stream.
 const onLocation = async data => {
  const current = await findOrder(order.id);
  assertCanView(current, req.user);
  if (FINAL.includes(current.status)) return refresh('status');
  if (current.rider_id !== riderId) return close();
  send('location', data);
  await sendEta();
 };
 const stop = await subscribe(`rider:${riderId}`, ({ data }) => {
  onLocation(data).catch(close);
 });
 if (closed) stop(); else cleanups.push(stop);
 };
 const refresh = async (event) => {
 order = await findOrder(order.id);
 assertCanView(order, req.user);
 const { eta_seconds, rider_location } = await etaFor(order);
 send(event, { ...toOrder(order), eta_seconds, rider_location });
 if (FINAL.includes(order.status)) return close();
 await followRider();
 };
 try {
 // Subscribe first, then read, so no update can slip between the two.
 const stop = await subscribe(`order:${order.id}`,
 () => refresh('status').catch((e) => {
  req.log.error(e);
  close();
 }));
 if (closed) return stop();
 cleanups.push(stop);
 await refresh('snapshot');
 if (closed) return;
 timers.push(setInterval(() => {
  if (!res.write(': ping\n\n')) return close();
  if (lease) lease.renew().then(ok => { if (!ok) close(); }).catch(close);
 }, 15000));
 timers.push(setInterval(() => sendEta().catch(close), 10000));
 } catch (error) {
 req.log.error(error);
 close();
 }
 });
}
