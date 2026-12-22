import { requireRole, uuidParams, latLng, assertSelf } from '../../lib/auth.js';
import { publish } from '../../lib/events.js';
import { saveLocation } from './geo.js';
export default async function riderRoutes(app) {
 // Hot path: no database queries at all.
 app.post('/api/riders/:id/location', {
 onRequest: requireRole('rider', 'admin'),
 schema: { tags: ['riders'], params: uuidParams('id'), body: latLng },
 }, async (req) => {
 assertSelf(req, req.params.id);
 const { lat, lng } = req.body;
 const location = await saveLocation(req.params.id, lat, lng);
 await publish(`rider:${req.params.id}`, 'location', location);
 return { ok: true };
 });
}