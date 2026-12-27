import { config } from '../../config.js';
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { tx, query } from '../../lib/db.js';
import { AppError, conflict } from '../../lib/errors.js';
import { latLng } from '../../lib/auth.js';
const derive = promisify(scrypt);
export async function hashPassword(password) {
 const salt = randomBytes(16).toString('hex');
 const hash = (await derive(password, salt, 64)).toString('hex');
 return `${salt}:${hash}`;
}
async function checkPassword(password, stored) {
 const [salt, hash] = stored.split(':');
 const actual = await derive(password, salt, 64);
 return timingSafeEqual(actual, Buffer.from(hash, 'hex'));
}
export default async function authRoutes(app) {
 const email = { type: 'string', format: 'email', maxLength: 200 };
 const password = { type: 'string', minLength: 8, maxLength: 100 };
 if (!config.publicDemo) app.post('/api/auth/register', {
 schema: {
 tags: ['auth'], security: [],
 body: {
 type: 'object', additionalProperties: false,
 required: ['role', 'name', 'email', 'password'],
 properties: {
 role: { enum: ['customer', 'restaurant', 'rider'] },
 name: { type: 'string', minLength: 1, maxLength: 100 },
 email, password, location: latLng,
 capacity: { type: 'integer', minimum: 1, maximum: 5 },
 },
 },
 },
 }, async (req, reply) => {
 const b = req.body;
 if (b.role === 'restaurant' && !b.location) {
 throw new AppError(400, 'VALIDATION_ERROR', 'Restaurants need a location');
 }
 const hash = await hashPassword(b.password);
 const user = await tx(async (db) => {
 const { rows } = await db.query(
 `INSERT INTO users (role, name, email, password_hash)
 VALUES ($1,$2,lower($3),$4) ON CONFLICT (email) DO NOTHING
 RETURNING id, role`, [b.role, b.name, b.email, hash]);
 if (!rows[0]) throw conflict('EMAIL_TAKEN', 'Email already registered');
 if (b.role === 'restaurant') {
 await db.query('INSERT INTO restaurants VALUES ($1,$2,$3)',
 [rows[0].id, b.location.lat, b.location.lng]);
 }
 if (b.role === 'rider') {
 await db.query('INSERT INTO riders (id, capacity) VALUES ($1,$2)',
 [rows[0].id, b.capacity ?? 2]);
 }
 return rows[0];
 });
 const token = app.jwt.sign({ sub: user.id, role: user.role });
 return reply.code(201).send({ id: user.id, role: user.role, token });
 });
 app.post('/api/auth/login', {
 config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
 schema: {
 tags: ['auth'], security: [],
 body: {
 type: 'object', additionalProperties: false,
 required: ['email', 'password'], properties: { email, password },
 },
 },
 }, async (req) => {
 const { rows } = await query(
 'SELECT id, role, password_hash FROM users WHERE email = lower($1) AND demo_session_id IS NULL',
 [req.body.email]);
 const user = rows[0];
 if (!user || !(await checkPassword(req.body.password, user.password_hash))) {
 throw new AppError(401, 'BAD_CREDENTIALS', 'Wrong email or password');
 }
 const token = app.jwt.sign({ sub: user.id, role: user.role });
 return { id: user.id, role: user.role, token };
 });
}

