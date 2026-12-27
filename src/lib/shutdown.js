import { pool } from './db.js';
import { redis } from './redis.js';
import { closeQueue } from './queue.js';

export async function shutdown(stop, app) {
 try {
  await app?.close();
 } finally {
  try { await stop?.(); }
  finally {
   try { await closeQueue(); }
   finally { redis.disconnect(); await pool.end(); }
  }
 }
}

export function onShutdown(stop, app) {
 let closing = false;
 function close() {
  if (closing) return;
  closing = true;
  setTimeout(() => process.exit(1), 30000).unref();
  shutdown(stop, app).catch(() => {
   console.error('Incomplete shutdown');
   process.exitCode = 1;
  });
 }
 process.once('SIGINT', close);
 process.once('SIGTERM', close);
}
