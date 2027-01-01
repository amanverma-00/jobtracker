import { readFile } from 'node:fs/promises';
import type { PoolClient } from 'pg';
import { pool } from './config/db.js';

let client: PoolClient | undefined;
try {
  client = await pool.connect();
  await client.query('BEGIN');
  await client.query(await readFile(new URL('../migrations/001_linkedin_capture.sql', import.meta.url), 'utf8'));
  await client.query(await readFile(new URL('../migrations/002_email_reminders.sql', import.meta.url), 'utf8'));
  await client.query('COMMIT');
  console.log('Trackit database migrations applied.');
} catch (error) {
  if (client) await client.query('ROLLBACK').catch(() => undefined);
  const code = (error as { code?: string }).code;
  console.error(`Migration failed (${code || 'unknown error'}). No changes committed.`);
  process.exitCode = 1;
} finally {
  client?.release();
  await pool.end();
}
