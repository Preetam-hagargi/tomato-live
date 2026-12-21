// Usage: node --env-file=.env scripts/create-admin.js you@example.com yourPassword
import { query, pool } from '../src/lib/db.js';
import { hashPassword } from '../src/modules/auth/routes.js';
const [email, password] = process.argv.slice(2);
if (!email || !password || password.length < 8) {
 console.error('Give an email and a password of at least 8 characters');
 process.exit(1);
}
await query(
 `INSERT INTO users (role, name, email, password_hash)
 VALUES ('admin','Admin',lower($1),$2) ON CONFLICT (email) DO NOTHING`,
 [email, await hashPassword(password)]);
await pool.end();
console.log('Done');
process.exit(0);
