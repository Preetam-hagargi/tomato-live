const env = process.env;
function required(name) {
 if (!env[name]) throw new Error(`Missing environment variable ${name}`);
 return env[name];
}
function limit(name, fallback) {
 const value = Number(env[name] ?? fallback);
 if (!Number.isSafeInteger(value) || value <= 0) throw new Error('Invalid ' + name);
 return value;
}
for (const name of ['PUBLIC_DEMO','ENABLE_DEMO','ENABLE_EVAL','RUN_WORKER','BATCHING_ENABLED']) {
 if (env[name] !== undefined && !['true','false'].includes(env[name])) throw new Error('Invalid ' + name);
}
const corsOrigins = (env.CORS_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
for (const origin of corsOrigins) {
 const url = URL.parse(origin);
 if (!url || url.origin !== origin || !['https:', 'http:'].includes(url.protocol) ||
     (env.NODE_ENV === 'production' && url.protocol !== 'https:')) throw new Error('Invalid CORS origin');
}
if (env.NODE_ENV === 'production') {
 if (env.ENABLE_EVAL === 'true' || (env.ENABLE_DEMO === 'true' && env.PUBLIC_DEMO === 'false') ||
     (env.PUBLIC_DEMO === 'true' && env.ENABLE_DEMO !== 'true')) throw new Error('Unsafe production demo configuration');
 if (required('JWT_SECRET').length < 32 || required('WEBHOOK_SECRET').length < 32 ||
     env.JWT_SECRET === env.WEBHOOK_SECRET) throw new Error('Set distinct strong production secrets');
}
if (limit('PORT', 3000) > 65535) throw new Error('Invalid PORT');
export const config = {
 corsOrigins,
 host: env.HOST || '0.0.0.0',
 trustedProxies: env.TRUSTED_PROXIES ? env.TRUSTED_PROXIES.split(',').map(s => s.trim()) : false,
 globalSessions: limit('DEMO_GLOBAL_SESSIONS_PER_MINUTE', 12),
 sessionLimit: limit('DEMO_SESSIONS_PER_MINUTE', 5),
 orderLimit: limit('DEMO_MAX_ORDERS', 50),
 locationLimit: limit('DEMO_LOCATIONS_PER_MINUTE', 120),
 supportLimit: limit('DEMO_SUPPORT_PER_MINUTE', 10),
 streamLimit: limit('DEMO_MAX_STREAMS', 6),
 streamRate: limit('DEMO_STREAMS_PER_MINUTE', 30),
 port: limit('PORT', 3000),
 databaseUrl: required('DATABASE_URL'),
 redisUrl: required('REDIS_URL'),
 jwtSecret: required('JWT_SECRET'),
 webhookSecret: required('WEBHOOK_SECRET'),
 // Local dual-mode testing requires explicitly opting out of public restrictions.
 publicDemo: env.ENABLE_DEMO === 'true' && env.PUBLIC_DEMO !== 'false',
 enableEval: env.ENABLE_EVAL === 'true',
 enableDemo: env.ENABLE_DEMO === 'true',
 runWorker: env.RUN_WORKER !== 'false',
 offerTtlSeconds: 30,
 reofferCooldownSeconds: 120,
 riderTtlSeconds: 60,
 radiusKm: Number(env.DISPATCH_RADIUS_KM ?? 5),
 surgeRadiusKm: Number(env.SURGE_RADIUS_KM ?? 8),
 surgeThreshold: 20,
 batching: env.BATCHING_ENABLED !== 'false',
 batchDropKm: 1.5,
 rateLimitMax: limit('RATE_LIMIT_MAX', 1200),
 anthropicKey: env.ANTHROPIC_API_KEY || null,
 llmModel: env.LLM_MODEL || 'claude-haiku-5-5',
};
