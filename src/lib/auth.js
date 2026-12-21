import { AppError, forbidden } from './errors.js';
// Used as an onRequest hook, so strangers are rejected before validation.
export const requireRole = (...roles) => async (req) => {
 try {
 await req.jwtVerify();
 } catch {
 throw new AppError(401, 'UNAUTHORIZED', 'Missing or invalid token');
 }
 if (roles.length && !roles.includes(req.user.role)) throw forbidden();
};
// A rider may only act as themselves. An admin may act for anyone.
export function assertSelf(req, id) {
 if (req.user.role !== 'admin' && req.user.sub !== id) throw forbidden();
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