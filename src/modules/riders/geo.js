import { redis } from '../../lib/redis.js';
import { config } from '../../config.js';
const GEO = 'riders:geo'; // positions, searchable by distance
const SEEN = 'riders:seen'; // rider id -> last ping time
const prefix = session => session ? `demo:${session}:` : '';
const key = (id, session) => prefix(session) + `rider:loc:${id}`; // disappears after 60 seconds
export async function saveLocation(id, lat, lng, session) {
 const at = Date.now();
 const batch = redis.multi()
 .set(key(id, session), JSON.stringify({ lat, lng, at }), 'EX', config.riderTtlSeconds)
 .geoadd(prefix(session) + GEO, lng, lat, id) // note: longitude comes first
 .zadd(prefix(session) + SEEN, at, id);
 // A demo has two riders. Expire its entire index after the last ping.
 if (session) {
  batch.expire(prefix(session) + GEO, config.riderTtlSeconds)
   .expire(prefix(session) + SEEN, config.riderTtlSeconds);
 }
 await batch.exec();
 return { lat, lng, at };
}
export async function getLocation(id, session) {
 const raw = await redis.get(key(id, session));
 return raw ? JSON.parse(raw) : null; // null means offline
}
export async function findNearby(lat, lng, radiusKm, session) {
 const found = await redis.geosearch(prefix(session) + GEO, 'FROMLONLAT', lng, lat,
 'BYRADIUS', radiusKm, 'km', 'ASC', 'COUNT', 500, 'WITHDIST');
 if (found.length === 0) return [];
 const alive = await redis.mget(found.map(([id]) => key(id, session)));
 return found
 .filter((_, i) => alive[i])
 .map(([id, km]) => ({ id, km: Number(km) }));
}
export async function clearDemoLocations(session, riders) {
 if (!session) throw new Error('Demo session required');
 const batch = redis.multi().del(prefix(session) + GEO, prefix(session) + SEEN);
 if (riders.length) {
  // Pre-isolation releases indexed these same rider UUIDs globally.
  batch.zrem(GEO, ...riders).zrem(SEEN, ...riders);
  for (const id of riders) batch.del(key(id, session), key(id));
 }
 await batch.exec();
}
export async function removeStale() {
 const cutoff = Date.now() - config.riderTtlSeconds * 1000;
 const stale = await redis.zrangebyscore(SEEN, '-inf', cutoff, 'LIMIT', 0, 1000);
 if (stale.length) {
 await redis.multi().zrem(GEO, ...stale).zrem(SEEN, ...stale).exec();
 }
}
