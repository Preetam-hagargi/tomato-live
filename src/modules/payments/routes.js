import { config } from '../../config.js';
import { processPayment } from './service.js';

export default async function paymentRoutes(app) {
 // Keep the exact signed bytes. Only this plugin uses the raw JSON parser.
 app.removeAllContentTypeParsers();
 app.addContentTypeParser('application/json', { parseAs: 'buffer' },
  (req, body, done) => done(null, body));
 app.post('/api/payments/webhook', {
  config: { rateLimit: config.publicDemo ? { max: 60, timeWindow: 60000 } : false },
  schema: { tags: ['payments'], security: [] },
 }, async req => processPayment(req.body, req.headers['x-signature']));
}
