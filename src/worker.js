import { migrate } from './lib/db.js';
import { startWorker } from './modules/dispatch/worker.js';
await migrate();
startWorker();
console.log('Dispatch worker running');