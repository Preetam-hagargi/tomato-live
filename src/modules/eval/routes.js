import { config } from '../../config.js';
import { tx } from '../../lib/db.js';
import { latLng } from '../../lib/auth.js';
const count = { type: 'integer', minimum: 0, maximum: 1000 };
const jitter = (v) => v + (Math.random() - 0.5) * 0.01;
export default async function evalRoutes(app) {
 if (config.publicDemo || !config.enableEval) return; // the route does not exist unless enabled
 app.post('/api/eval/actors', {
 config: { rateLimit: false },
 schema: {
 tags: ['eval'], security: [],
 body: {
 type: 'object', additionalProperties: false,
 required: ['riders', 'restaurants', 'customers', 'near'],
 properties: {
 riders: count, restaurants: count, customers: count, near: latLng,
 rider_capacity: { type: 'integer', minimum: 1, maximum: 10 },
 },
 },
 },
 }, async (req) => {
 const b = req.body;
 const capacity = b.rider_capacity ?? 2;
 return tx(async (db) => {
 const make = async (role, n) => {
 const { rows } = await db.query(
 `INSERT INTO users (role, name)
 SELECT $1::text, $1::text || '-' || i FROM generate_series(1, $2::int) i
 RETURNING id`, [role, n]);
 return rows.map(({ id }) => ({
 id, token: app.jwt.sign({ sub: id, role }),
 }));
 };
 const riders = await make('rider', b.riders);
 const restaurants = await make('restaurant', b.restaurants);
 const customers = await make('customer', b.customers);
 for (const r of riders) {
 await db.query('INSERT INTO riders (id, capacity) VALUES ($1,$2)',
 [r.id, capacity]);
 }
 for (const r of restaurants) {
 await db.query('INSERT INTO restaurants VALUES ($1,$2,$3)',
 [r.id, jitter(b.near.lat), jitter(b.near.lng)]);
 }
 return {
 riders: riders.map((r) => ({ ...r, capacity })),
 restaurants, customers,
 };
 });
 });
}