import { createRedis, redis } from './redis.js';

export async function publish(channel, type, data) {
 const message = JSON.stringify({ type, data, at: new Date().toISOString() });
 await redis.publish(channel, message).catch(() => {});
}

// One dedicated connection per app. Never SUBSCRIBE during the INFO handshake.
// On connection loss the stream must reconnect for a fresh durable snapshot.
export function subscriptions(onDisconnect) {
 let client;
 let ready;
 const channels = new Map();
 function close() {
  const old = client;
  client = null;
  channels.clear();
  old?.disconnect();
 }
 async function subscribe(channel, listener) {
  if (!client) {
   const socket = createRedis({ lazyConnect: true, enableOfflineQueue: false,
    autoResubscribe: false, retryStrategy: () => null, connectTimeout: 5000 });
   client = socket;
   socket.on('error', err => console.error('Tracking Redis connection', err.code ?? err.name));
   socket.once('close', () => {
    if (client !== socket) return;
    close();
    onDisconnect();
   });
   socket.on('message', (name, raw) => {
    if (client !== socket) return;
    const entry = channels.get(name);
    if (!entry) return;
    const event = JSON.parse(raw);
    for (const fn of entry.listeners) fn(event);
   });
   ready = socket.connect();
  }
  const socket = client;
  await ready;
  if (socket !== client) throw new Error('Tracking connection closed');
  let entry = channels.get(channel);
  if (!entry) {
   entry = { listeners: new Set(), ack: socket.subscribe(channel) };
   channels.set(channel, entry);
  }
  entry.listeners.add(listener);
  try {
   await entry.ack;
  } catch (error) {
   if (channels.get(channel) === entry) channels.delete(channel);
   throw error;
  }
  return () => {
   if (!entry.listeners.delete(listener) || entry.listeners.size || channels.get(channel) !== entry) return;
   channels.delete(channel);
   socket.unsubscribe(channel).catch(() => {
    if (client === socket) { close(); onDisconnect(); }
   });
  };
 }
 return { subscribe, close };
}

export const recordEvent = (db, orderId, type, data = {}) => db.query(
 'INSERT INTO order_events (order_id, type, data) VALUES ($1,$2,$3)',
 [orderId, type, data]);
