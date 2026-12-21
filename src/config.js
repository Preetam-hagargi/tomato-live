const env = process.env;
function required(name) {
 if (!env[name]) throw new Error(`Missing environment variable ${name}`);
 return env[name];
}
export const config = {
 port: Number(env.PORT ?? 3000),
 databaseUrl: required('DATABASE_URL'),
 redisUrl: required('REDIS_URL'),
 jwtSecret: required('JWT_SECRET'),
 webhookSecret: required('WEBHOOK_SECRET'),
 enableEval: env.ENABLE_EVAL === 'true',
 runWorker: env.RUN_WORKER !== 'false',
 offerTtlSeconds: 30,
 reofferCooldownSeconds: 120,
 riderTtlSeconds: 60,
 radiusKm: Number(env.DISPATCH_RADIUS_KM ?? 5),
 surgeRadiusKm: Number(env.SURGE_RADIUS_KM ?? 8),
 surgeThreshold: 20,
 batching: env.BATCHING_ENABLED !== 'false',
 batchDropKm: 1.5,
 rateLimitMax: Number(env.RATE_LIMIT_MAX ?? 1200),
 anthropicKey: env.ANTHROPIC_API_KEY || null,
 llmModel: env.LLM_MODEL || 'claude-haiku-5-5',
};