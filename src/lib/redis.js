import { Redis } from 'ioredis';
import { config } from '../config.js';
export const createRedis = (options = {}) => new Redis(config.redisUrl, options);
export const redis = createRedis();
