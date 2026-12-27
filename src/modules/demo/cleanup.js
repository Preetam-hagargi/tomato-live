import { tx } from '../../lib/db.js';
import { clearDemoLocations } from '../riders/geo.js';

// One expired session and at most 50 orders per sweep. Lock the session before
// orders, as in creation/dispatch. Never cascade into historical mixed scopes.
export async function cleanupExpired() {
 const result = await tx(async db => {
  const { rows: [session] } = await db.query(`
   SELECT s.id FROM demo_sessions s WHERE s.expires_at <= clock_timestamp()
   AND NOT EXISTS (
    SELECT FROM orders o
    JOIN users c ON c.id=o.customer_id JOIN users k ON k.id=o.restaurant_id
    LEFT JOIN users r ON r.id=o.rider_id
    WHERE s.id IN (c.demo_session_id,k.demo_session_id,r.demo_session_id)
    AND (c.demo_session_id IS DISTINCT FROM k.demo_session_id
     OR (o.rider_id IS NOT NULL AND r.demo_session_id IS DISTINCT FROM c.demo_session_id))
   )
   AND NOT EXISTS (
    SELECT FROM offers f JOIN orders o ON o.id=f.order_id
    JOIN users c ON c.id=o.customer_id JOIN users r ON r.id=f.rider_id
    WHERE s.id IN (c.demo_session_id,r.demo_session_id)
    AND c.demo_session_id IS DISTINCT FROM r.demo_session_id
   )
   ORDER BY s.expires_at LIMIT 1 FOR UPDATE OF s SKIP LOCKED`);
  if (!session) return;
  const { id } = session;
  const { rows } = await db.query(
   `SELECT o.id FROM orders o JOIN users u ON u.id=o.customer_id
    WHERE u.demo_session_id=$1 ORDER BY o.id LIMIT 50 FOR UPDATE OF o`, [id]);
  const ids = rows.map(row => row.id);
  // All assignments and reservations belong to expired actors. No live rider
  // counters need adjusting. Delayed jobs recheck scoped_orders before acting.
  await db.query('DELETE FROM offers WHERE order_id=ANY($1::uuid[])', [ids]);
  await db.query(`DELETE FROM webhook_events w USING order_events e
   WHERE e.order_id=ANY($1::uuid[]) AND e.type='PAYMENT_RECEIVED'
   AND e.data->>'simulated'='true' AND w.id=e.data->>'event_id'`, [ids]);
  await db.query('DELETE FROM order_events WHERE order_id=ANY($1::uuid[])', [ids]);
  await db.query(`DELETE FROM idempotency_keys i USING users u
   WHERE i.customer_id=u.id AND u.demo_session_id=$1 AND i.order_id=ANY($2::uuid[])`, [id, ids]);
  await db.query('DELETE FROM orders WHERE id=ANY($1::uuid[])', [ids]);
  if (ids.length === 50) return;
  const riders = await db.query(`DELETE FROM riders r USING users u
   WHERE r.id=u.id AND u.demo_session_id=$1 RETURNING r.id`, [id]);
  await db.query(`DELETE FROM restaurants r USING users u
   WHERE r.id=u.id AND u.demo_session_id=$1`, [id]);
  await db.query('DELETE FROM users WHERE demo_session_id=$1', [id]);
  await db.query('DELETE FROM demo_sessions WHERE id=$1 AND expires_at<=clock_timestamp()', [id]);
  return { id, riders: riders.rows.map(row => row.id) };
 });
 // Redis also has bounded TTLs if cleanup crashes after the SQL commit.
 if (result) await clearDemoLocations(result.id, result.riders);
}
