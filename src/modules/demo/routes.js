import { config } from '../../config.js';
import { createDemoSession } from './session.js';

export default async function demoRoutes(app) {
 if (!config.enableDemo) return;
 const empty = { type: 'object', additionalProperties: false, properties: {} };
 app.post('/api/demo/session', {
  bodyLimit: 256,
  config: { rateLimit: {
   max: config.sessionLimit, timeWindow: '1 minute',
   // Fastify only accepts forwarding from configured proxies.
   keyGenerator: (req) => config.trustedProxies ? req.ip : req.raw.socket.remoteAddress,
  } },
  schema: { tags: ['demo'], security: [], body: empty, querystring: empty },
 }, async (_req, reply) => {
  if (config.publicDemo) {
   const { budget } = await import('../../lib/budget.js');
   await budget('public', 'sessions', config.globalSessions);
  }
  const session = await createDemoSession(app.jwt);
  return reply.code(201).header('Cache-Control', 'no-store').send(session);
 });
}
