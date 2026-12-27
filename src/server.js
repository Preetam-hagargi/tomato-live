import { onShutdown } from './lib/shutdown.js';
import { config } from './config.js';
import { migrate } from './lib/db.js';
import { buildApp } from './app.js';
await migrate();
const app = await buildApp();
await app.listen({ port: config.port, host: config.host });
const stop = config.runWorker ? (await import('./modules/dispatch/worker.js')).startWorker() : null;
onShutdown(stop, app);