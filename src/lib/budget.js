import { randomUUID } from 'node:crypto';
import { redis } from './redis.js';
import { AppError } from './errors.js';

// Fixed windows shared by all identities and replicas. Expire atomically.
export async function budget(session, kind, limit) {
 if (!session) return;
 const count = await redis.eval(`
  local n = redis.call('INCR', KEYS[1])
  if n == 1 then redis.call('EXPIRE', KEYS[1], 60) end
  return n`, 1, 'demo:' + session + ':limit:' + kind);
 if (count > limit) throw new AppError(429, 'RATE_LIMITED', 'Demo request limit reached');
}

// Track leases across replicas. Abandoned slots expire even after a hard crash.
export async function streamLease(session, limit) {
 const key = 'demo:' + session + ':streams';
 const id = randomUUID();
 const acquired = await redis.eval(`
  local now = tonumber(redis.call('TIME')[1])
  redis.call('ZREMRANGEBYSCORE',KEYS[1],'-inf',now)
  if redis.call('ZCARD',KEYS[1]) >= tonumber(ARGV[1]) then return 0 end
  redis.call('ZADD',KEYS[1],now+45,ARGV[2])
  redis.call('EXPIRE',KEYS[1],45)
  return 1`, 1, key, limit, id);
 if (!acquired) throw new AppError(429, 'STREAM_LIMIT', 'Too many tracking streams');
 return {
  renew: () => redis.eval(`
   local now = tonumber(redis.call('TIME')[1])
   if not redis.call('ZSCORE',KEYS[1],ARGV[1]) then return 0 end
   redis.call('ZADD',KEYS[1],now+45,ARGV[1])
   redis.call('EXPIRE',KEYS[1],45)
   return 1`, 1, key, id),
  release: () => redis.zrem(key, id).catch(() => {}), // TTL covers disconnects
 };
}
