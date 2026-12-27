import { budget } from '../../lib/budget.js';
import { config } from '../../config.js';
import { requireRole, uuidParams, latLng, assertSelf } from '../../lib/auth.js';
import { publish } from '../../lib/events.js';
import { profiles } from './profile.js';
import { notFound } from '../../lib/errors.js';
import { saveLocation } from './geo.js';
export default async function riderRoutes(app) {
 app.get('/api/riders/me', {
  onRequest: requireRole('rider'), schema: { tags: ['riders'] },
 }, async req => {
  const [profile] = await profiles(req.user.demo_session_id ?? null, req.user.sub);
  if (!profile) throw notFound('Rider');
  return profile;
 });
 app.post('/api/riders/:id/location', {
 onRequest: requireRole('rider', 'admin'),
 schema: { tags: ['riders'], params: uuidParams('id'), body: latLng },
 }, async (req) => {
 await assertSelf(req, req.params.id);
 await budget(req.user.demo_session_id, 'location', config.locationLimit);
 const { lat, lng } = req.body;
 const location = await saveLocation(req.params.id, lat, lng, req.user.demo_session_id);
 await publish(`rider:${req.params.id}`, 'location', location);
 return { ok: true };
 });
}