import { config } from '../../config.js';
import { query, tx } from '../../lib/db.js';
import { AppError } from '../../lib/errors.js';

// Call only after JWT verification. Ordinary accounts have no session claim.
export async function validateDemoSession({ sub, role, demo_session_id }) {
 const invalid = new AppError(401, 'INVALID_DEMO_SESSION', 'Invalid or expired demo session');
 if (!config.enableDemo || !sub || !demo_session_id) throw invalid;
 if (role === 'demo_admin') {
  const result = await query(
   'SELECT 1 FROM demo_sessions WHERE id=$1 AND demo_admin_id=$2 AND expires_at>clock_timestamp()',
   [demo_session_id, sub]);
  if (!result.rowCount) throw invalid;
  return;
 }
 if (!['customer', 'restaurant', 'rider'].includes(role)) throw invalid;
 const result = await query(
  `SELECT 1 FROM users u JOIN demo_sessions s ON s.id = u.demo_session_id
   WHERE u.id = $1 AND u.role = $2 AND s.id = $3 AND s.expires_at > clock_timestamp()`,
  [sub, role, demo_session_id]);
 if (!result.rowCount) throw invalid;
}

export function createDemoSession(jwt) {
 return tx(async (db) => {
  const { rows: [session] } = await db.query(
   'INSERT INTO demo_sessions DEFAULT VALUES RETURNING id, created_at, expires_at, demo_admin_id');
  // Anchor both JWT times to the database clock, rounding expiration down.
  const iat = Math.floor(session.created_at.getTime() / 1000);
  const lifetime = Math.floor(session.expires_at.getTime() / 1000) - iat;
  function identity(id, role) {
   const token = jwt.sign({ sub: id, role, demo_session_id: session.id, iat },
    { expiresIn: lifetime + 's' });
   return { id, token };
  }
  async function actor(role, name) {
   const { rows: [{ id }] } = await db.query(
    'INSERT INTO users (role, name, demo_session_id) VALUES ($1,$2,$3) RETURNING id',
    [role, name, session.id]);
   return identity(id, role);
  }
  const demo_admin = identity(session.demo_admin_id, 'demo_admin');
  const customer = await actor('customer', 'Demo Customer');
  const restaurant = await actor('restaurant', 'Demo Kitchen');
  const riders = [await actor('rider', 'Demo Rider 1'), await actor('rider', 'Demo Rider 2')];
  await db.query('INSERT INTO restaurants (id, lat, lng) VALUES ($1, 12.9716, 77.5946)',
   [restaurant.id]);
  await db.query('INSERT INTO riders (id, capacity) VALUES ($1, 2), ($2, 2)',
   [riders[0].id, riders[1].id]);
  return { session_id: session.id, expires_at: session.expires_at, customer, restaurant, riders, demo_admin };
 });
}
