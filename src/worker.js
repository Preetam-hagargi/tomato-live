import { onShutdown } from './lib/shutdown.js';
import { migrate } from './lib/db.js';
import { startWorker } from './modules/dispatch/worker.js';
await migrate();
onShutdown(startWorker());
console.log('Dispatch worker running');