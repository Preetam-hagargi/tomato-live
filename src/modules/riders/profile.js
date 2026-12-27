import { query } from '../../lib/db.js';
import { getLocation } from './geo.js';

export async function profiles(session, riderId = null) {
 const { rows } = await query(
  `SELECT r.id, r.capacity, r.active_orders,
    (SELECT count(*)::int FROM scoped_offers f WHERE f.rider_id=r.id
     AND f.status='PENDING' AND f.expires_at>clock_timestamp()) AS pending_offers
   FROM riders r JOIN users u ON u.id=r.id
   WHERE u.demo_session_id IS NOT DISTINCT FROM $1::uuid
   AND ($2::uuid IS NULL OR r.id=$2) ORDER BY r.id`, [session, riderId]);
 return Promise.all(rows.map(async rider => {
  const location = await getLocation(rider.id, session);
  return {
   ...rider,
   available_capacity: Math.max(0, rider.capacity - rider.active_orders - rider.pending_offers),
   location, online: location !== null,
  };
 }));
}
