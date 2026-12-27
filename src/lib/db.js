import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { config } from '../config.js';
export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 20, connectionTimeoutMillis: 10000 });
pool.on('error', err => console.error('Idle PostgreSQL connection', err.code ?? err.name));
export const query = (text, params) => pool.query(text, params);
// Runs fn inside one transaction. Any thrown error rolls everything back.
export async function tx(fn) {
 const client = await pool.connect();
 let discard = false;
 try {
 await client.query('BEGIN');
 const result = await fn(client);
 await client.query('COMMIT');
 return result;
 } catch (error) {
 await client.query('ROLLBACK').catch(() => { discard = true; });
 throw error;
 } finally {
 client.release(discard);
 }
}
export async function migrate() {
 const sql = await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8');
 await tx(async (client) => {
 // Only one instance at a time may change the schema.
 await client.query('SELECT pg_advisory_xact_lock(727272)');
 await client.query(sql);
 });
}