import { redis } from '../../lib/redis.js';
import { config } from '../../config.js';
const GEO = 'riders:geo'; // positions, searchable by distance
const SEEN = 'riders:seen'; // rider id -> last ping time
const key = (id) => `rider:loc:${id}`; // disappears after 60 seconds
export async function saveLocation(id, lat, lng) {
 const at = Date.now();
 await redis.multi()
 .set(key(id), JSON.stringify({ lat, lng, at }), 'EX', config.riderTtlSeconds)
 .geoadd(GEO, lng, lat, id) // note: longitude comes first
 .zadd(SEEN, at, id)
 .exec();
 return { lat, lng, at };
}
export async function getLocation(id) {
 const raw = await redis.get(key(id));
 return raw ? JSON.parse(raw) : null; // null means offline
}
export async function findNearby(lat, lng, radiusKm) {
 const found = await redis.geosearch(GEO, 'FROMLONLAT', lng, lat,
 'BYRADIUS', radiusKm, 'km', 'ASC', 'COUNT', 500, 'WITHDIST');
 if (found.length === 0) return [];
 const alive = await redis.mget(found.map(([id]) => key(id)));
 return found
 .filter((_, i) => alive[i])
 .map(([id, km]) => ({ id, km: Number(km) }));
}
export async function removeStale() {
 const cutoff = Date.now() - config.riderTtlSeconds * 1000;
 const stale = await redis.zrangebyscore(SEEN, '-inf', cutoff, 'LIMIT', 0, 1000);
 if (stale.length) {
 await redis.multi().zrem(GEO, ...stale).zrem(SEEN, ...stale).exec();
 }
}
