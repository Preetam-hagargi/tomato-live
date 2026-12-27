import { AppError, forbidden } from './errors.js';
import { query } from './db.js';
import { validateDemoSession } from '../modules/demo/session.js';
// Used as an onRequest hook, so strangers are rejected before validation.
export const requireRole = (...roles) => async (req) => {
 try {
 await req.jwtVerify();
 } catch {
 throw new AppError(401, 'UNAUTHORIZED', 'Missing or invalid token');
 }
 if (req.user.role === 'demo_admin' || Object.hasOwn(req.user, 'demo_session_id')) await validateDemoSession(req.user);
 if (roles.length && !roles.includes(req.user.role)) throw forbidden();
};
// Riders can only act for themselves. Read-only demo admins are explicitly
// admitted by the offers GET route, never by the mutation routes.
export async function assertSelf(req, id) {
 const user = req.user;
 if (user.role === 'rider' && user.sub === id) return;
 if (!['admin', 'demo_admin'].includes(user.role)) throw forbidden();
 const { rowCount } = await query(
  `SELECT 1 FROM riders r JOIN users u ON r.id=u.id
   WHERE r.id=$1 AND u.demo_session_id IS NOT DISTINCT FROM $2::uuid`,
  [id, user.demo_session_id ?? null]);
 if (!rowCount) throw forbidden();
}
export const uuidParams = (...names) => ({
 type: 'object',
 required: names,
 properties: Object.fromEntries(
 names.map((n) => [n, { type: 'string', format: 'uuid' }])),
});
export const latLng = {
 type: 'object',
 required: ['lat', 'lng'],
 additionalProperties: false,
 properties: {
 lat: { type: 'number', minimum: -85, maximum: 85 },
 lng: { type: 'number', minimum: -180, maximum: 180 },
 },
};
