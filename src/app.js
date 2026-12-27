import { createHash } from 'node:crypto';
import Fastify from 'fastify';
import jwt from '@fastify/jwt';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import rateLimit from '@fastify/rate-limit';
import { config } from './config.js';
import { errorHandler } from './lib/errors.js';
import { query } from './lib/db.js';
import { redis } from './lib/redis.js';
export async function buildApp() {
 const app = Fastify({
 logger: {
 serializers: {
 // Never write ?token=... into the logs.
 req: (r) => ({ method: r.method, url: r.url.split('?')[0] }),
 },
 },
 trustProxy: config.trustedProxies,
 bodyLimit: 1024 * 1024,
 forceCloseConnections: true,
 ajv: { customOptions: { removeAdditional: false, coerceTypes: false } },
 });
 app.setErrorHandler(errorHandler);
 app.setNotFoundHandler((req, reply) =>
 reply.code(404).send({
 error: { code: 'NOT_FOUND', message: 'Route not found' },
 }));
 await app.register(jwt, {
 secret: config.jwtSecret,
 sign: { expiresIn: '12h' },
 });
 await app.register(rateLimit, {
 max: config.rateLimitMax,
 timeWindow: '1 minute',
 keyGenerator: (req) => config.publicDemo || !req.headers.authorization ? req.ip :
  createHash('sha256').update(req.headers.authorization).digest('hex'),
 errorResponseBuilder: () => ({
 statusCode: 429, code: 'RATE_LIMITED', message: 'Too many requests',
 }),
 });
 if (config.corsOrigins.length) {
  app.addHook('onRequest', async (req, reply) => {
   reply.header('Vary', 'Origin');
   const origin = req.headers.origin;
   if (!config.corsOrigins.includes(origin)) return;
   reply.header('Access-Control-Allow-Origin', origin);
   if (req.method === 'OPTIONS') {
    reply.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    reply.header('Access-Control-Allow-Headers', 'Authorization, Content-Type, Idempotency-Key');
    return reply.code(204).send();
   }
  });
  app.options('/*', async (_, reply) => reply.code(403).send());
 }
 await app.register(swagger, {
 openapi: {
 info: { title: 'Tomato Live API', version: '1.0.0' },
 components: {
 securitySchemes: {
 bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
 },
 },
 security: [{ bearerAuth: [] }],
 },
 });
 await app.register(swaggerUi, { routePrefix: '/docs' });
 app.get('/health', async () => {
 await query('SELECT 1');
 await redis.ping();
 return { ok: true };
 });
 await app.register(import('./modules/auth/routes.js'));
 await app.register(import('./modules/demo/routes.js'));
 await app.register(import('./modules/eval/routes.js'));
 await app.register(import('./modules/restaurants/routes.js'));
 await app.register(import('./modules/demo/dashboard.js'));
 await app.register(import('./modules/orders/routes.js'));
 await app.register(import('./modules/payments/routes.js'));
 await app.register(import('./modules/riders/routes.js'));
 await app.register(import('./modules/dispatch/routes.js'));
 await app.register(import('./modules/tracking/routes.js'));
 await app.register(import('./modules/support/routes.js'));
 return app;
}
