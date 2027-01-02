// Explicit opt-in: uses .env's database, but creates and removes only its own random schema.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import dotenv from 'dotenv';
import pg from 'pg';
import { createApp } from '../src/app.js';
import { createRepository } from '../src/repository.js';
import { tokenHash } from '../src/security.js';
import { captureSchema } from '../src/validation.js';

test('real PostgreSQL integration in an isolated schema', { timeout: 180000 }, async (t) => {
  dotenv.config({ quiet: true });
  assert.ok(process.env.DATABASE_URL, 'DATABASE_URL is required.');
  const schema = `trackit_test_${randomUUID().replaceAll('-', '')}`;
  assert.match(schema, /^trackit_test_[a-f0-9]{32}$/);
  const admin = new pg.Pool({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 10000 });
  let created = false;
  let pool: pg.Pool | undefined;
  t.after(async () => {
    await pool?.end();
    try { if (created) await admin.query(`DROP SCHEMA "${schema}" CASCADE`); }
    finally { await admin.end(); }
  });
  await admin.query(`CREATE SCHEMA "${schema}"`);
  created = true;
  pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, options: `-c search_path=${schema}`, max: 6, connectionTimeoutMillis: 10000 });
  const db = pool;
  assert.equal((await db.query('SELECT current_schema() AS name')).rows[0].name, schema);
  const repository = createRepository(db);
  await t.test('missing tables are detected before migration', async () => {
    assert.equal(await repository.isReady(), false);
  });
  const migration = await readFile(new URL('../migrations/001_linkedin_capture.sql', import.meta.url), 'utf8');
  const reminderMigration = await readFile(new URL('../migrations/002_email_reminders.sql', import.meta.url), 'utf8');
  await t.test('migration applies and can be repeated', async () => {
    const client = await db.connect();
    try {
      await client.query('BEGIN'); await client.query(migration); await client.query(reminderMigration); await client.query(await readFile('migrations/003_application_labels.sql', 'utf8')); await client.query(await readFile('migrations/004_reminder_attempts.sql', 'utf8')); await client.query(await readFile('migrations/005_duplicate_decisions.sql', 'utf8')); await client.query(await readFile('migrations/006_account_security.sql', 'utf8')); await client.query(await readFile('migrations/007_listing_identity.sql', 'utf8')); await client.query('COMMIT');
      await client.query('BEGIN'); await client.query(migration); await client.query(reminderMigration); await client.query(await readFile('migrations/003_application_labels.sql', 'utf8')); await client.query(await readFile('migrations/004_reminder_attempts.sql', 'utf8')); await client.query(await readFile('migrations/005_duplicate_decisions.sql', 'utf8')); await client.query(await readFile('migrations/006_account_security.sql', 'utf8')); await client.query(await readFile('migrations/007_listing_identity.sql', 'utf8')); await client.query('COMMIT');
    } finally { client.release(); }
    assert.equal(await repository.isReady(), true);
  });
  let code = '';
  const server = createApp(repository, undefined, async mail => { code = mail.text.match(/\d{6}/)![0]; }).listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`;
  async function request(route: string, body?: unknown, token?: string) {
    const response = await fetch(`${base}${route}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, data: await response.json() as any };
  }
  let token = '';
  await t.test('concurrent registration creates one account and one session', async () => {
    await request('/api/auth/signup-code', { email: 'race@example.com' });
    const results = await Promise.all(Array.from({ length: 3 }, () => request('/api/auth/register', { email: 'race@example.com', password: 'concurrent-test-password', code })));
    assert.deepEqual(results.map((result) => result.status).sort(), [201, 400, 400]);
    token = results.find((result) => result.status === 201)!.data.token;
    assert.equal((await db.query('SELECT * FROM users')).rowCount, 1);
    const sessions = (await db.query('SELECT * FROM sessions')).rows;
    assert.equal(sessions.length, 1); assert.equal(sessions[0].tokenHash, tokenHash(token));
    assert.notEqual(sessions[0].tokenHash, token);
  });
  const capture = captureSchema.parse({ externalId: '7654321', url: 'https://www.linkedin.com/jobs/view/7654321/', title: 'Test backend engineer', salaryText: 'INR 1200000 per year', capturedAt: new Date().toISOString(), extractionMethod: 'linkedin-dom', status: 'applied' });
  await t.test('concurrent saves create one application, listing and history entry', async () => {
    const results = await Promise.all(Array.from({ length: 5 }, () => request('/api/applications', capture, token)));
    assert.deepEqual(results.map((result) => result.status).sort(), [200, 200, 200, 200, 201]);
    assert.equal(results.filter((result) => !result.data.duplicate).length, 1);
    assert.equal((await db.query('SELECT * FROM applications')).rowCount, 1);
    assert.equal((await db.query('SELECT * FROM "jobListings"')).rowCount, 1);
    assert.equal((await db.query('SELECT * FROM "applicationStatusHistory"')).rowCount, 1);
  });
  await t.test('independent account snapshots survive concurrent captures', async () => {
    await request('/api/auth/signup-code', { email: 'other@example.com' });
    const other = await request('/api/auth/register', { email: 'other@example.com', password: 'another-test-password', code });
    assert.equal(other.status, 201);
    assert.equal((await request('/api/applications', undefined, other.data.token)).data.applications.length, 0);
    const results = await Promise.all([
      request('/api/applications', { ...capture, title: 'Overwrite attempt' }, token),
      request('/api/applications', { ...capture, title: 'Private second snapshot', status: 'saved' }, other.data.token),
    ]);
    assert.deepEqual(results.map((result) => result.status), [200, 201]);
    assert.equal((await request('/api/applications', undefined, token)).data.applications[0].snapshot.title, capture.title);
    assert.equal((await request('/api/applications', undefined, other.data.token)).data.applications[0].snapshot.title, 'Private second snapshot');
  });
  await t.test('failed save rolls back the listing and leaves pool reusable', async () => {
    await assert.rejects(repository.saveApplication(2147483647, { ...capture, externalId: '999', url: 'https://www.linkedin.com/jobs/view/999/' }));
    assert.equal((await db.query('SELECT * FROM "jobListings" WHERE "externalId"=$1', ['999'])).rowCount, 0);
    assert.equal((await request('/health')).status, 200);
  });
  await t.test('SQL-looking input is stored literally without affecting tables', async () => {
    const title = "Job'); DROP TABLE users; --";
    assert.equal((await request('/api/applications', { ...capture, externalId: '888', url: 'https://www.linkedin.com/jobs/view/888/', title }, token)).status, 201);
    assert.equal((await request('/api/applications', undefined, token)).data.applications[0].snapshot.title, title);
    assert.equal((await db.query('SELECT * FROM users')).rowCount, 2);
  });
  await t.test('session expiration and logout reject subsequent requests', async () => {
    const login = await request('/api/auth/login', { email: 'race@example.com', password: 'concurrent-test-password' });
    assert.equal(login.status, 200);
    await db.query('UPDATE sessions SET "expiresAt"=NOW() - INTERVAL \'1 second\' WHERE "tokenHash"=$1', [tokenHash(login.data.token)]);
    assert.equal((await request('/api/applications', undefined, login.data.token)).status, 401);
    assert.equal((await request('/api/auth/logout', {}, token)).status, 200);
    assert.equal((await request('/api/applications', undefined, token)).status, 401);
  });
});
