import { config } from './config.js';
import { migrate } from './lib/db.js';
import { buildApp } from './app.js';
await migrate();
const app = await buildApp();
await app.listen({ port: config.port, host: '0.0.0.0' });
// if (config.runWorker) (await import('./modules/dispatch/worker.js')).startWorker();
for (const signal of ['SIGINT', 'SIGTERM']) {
 process.once(signal, async () => {
 await app.close();
 process.exit(0);
 });
}