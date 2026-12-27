import { budget } from '../../lib/budget.js';
import { config } from '../../config.js';
import { requireRole } from '../../lib/auth.js';
import { assertCanView, findOrder } from '../orders/service.js';
import { classifyDelay, templateAnswer } from './classify.js';
import { buildTools, gatherFacts } from './facts.js';
import { askLlm } from './llm.js';
export default async function supportRoutes(app) {
 app.post('/api/support/ask', {
 onRequest: requireRole('customer', 'admin', 'demo_admin'),
 config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
 schema: {
 tags: ['support'],
 body: {
 type: 'object', additionalProperties: false,
 required: ['order_id', 'question'],
 properties: {
 order_id: { type: 'string', format: 'uuid' },
 question: { type: 'string', minLength: 1, maxLength: 500 },
 },
 },
 },
 }, async (req) => {
 const { order_id, question } = req.body;
 // Permission check happens before any tool can read anything.
 assertCanView(await findOrder(order_id), req.user);
 await budget(req.user.demo_session_id, 'support', config.supportLimit);
 const tools = buildTools(order_id);
 const facts = await gatherFacts(tools);
 const reasons = classifyDelay(facts);
 const worded = await askLlm(question, tools, reasons);
 return {
 order_id,
 status: facts.order.status,
 eta_seconds: facts.eta_seconds,
 delay_reasons: reasons,
 answer: worded ?? templateAnswer(facts, reasons),
 mode: worded ? 'llm' : 'template',
 sources: Object.keys(tools),
 };
 });
}