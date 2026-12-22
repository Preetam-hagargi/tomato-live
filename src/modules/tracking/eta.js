const SPEED_KMH = 20; // average city scooter speed
const ROAD_FACTOR = 1.3; // roads are longer than a straight line
const PREP_SECONDS = 15 * 60;
const ASSIGN_SECONDS = 3 * 60;
export function distanceKm(a, b) {
 const rad = (d) => (d * Math.PI) / 180;
 const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2
 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat))
 * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
 return 2 * 6371 * Math.asin(Math.sqrt(h));
}
const travel = (a, b) =>
 Math.round((distanceKm(a, b) * ROAD_FACTOR / SPEED_KMH) * 3600);
// Returns seconds until delivery, or null when we honestly cannot know.
export function estimateEta({ status, acceptedAt, pickup, drop, rider,
 assigned, now = Date.now() }) {
 if (status === 'DELIVERED' || status === 'CANCELLED') return null;
 if (status === 'PICKED_UP') return rider ? travel(rider, drop) : null;
 if (assigned && !rider) return null; // assigned rider is offline
 const prepLeft = status === 'READY' ? 0
 : acceptedAt
 ? Math.max(60, PREP_SECONDS - (now - new Date(acceptedAt)) / 1000)
 : PREP_SECONDS;
 const toPickup = rider ? travel(rider, pickup) : ASSIGN_SECONDS;
 return Math.round(Math.max(prepLeft, toPickup) + travel(pickup, drop));
}