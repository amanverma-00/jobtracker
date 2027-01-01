import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import type { Pool } from 'pg';
import { createApp } from '../src/app.js';
import { createRepository } from '../src/repository.js';
import { captureSchema } from '../src/validation.js';

const capture = {
  externalId: '1234567890', url: 'https://www.linkedin.com/jobs/view/1234567890/',
  title: 'Backend engineer', company: 'Example company', location: 'Bengaluru',
  description: 'Build reliable services.', salaryText: '₹12–18 LPA', details: 'Full-time', notes: 'Follow up next week',
  capturedAt: '2026-12-31T10:00:00.000Z', extractionMethod: 'linkedin-dom', warnings: [], status: 'applied',
};

test('capture validation rejects mismatched identities, unsafe URLs and invalid fields', () => {
  assert.equal(captureSchema.safeParse(capture).success, true);
  for (const patch of [{ url: 'https://evil.example/' }, { externalId: '123' }, { title: ' ' }, { title: 'Set alert for similar jobs' }, { status: 'offer' }, { description: 'x'.repeat(100001) }, { notes: 'x'.repeat(10001) }]) {
    assert.equal(captureSchema.safeParse({ ...capture, ...patch }).success, false);
  }
});

test('API with isolated PostgreSQL: auth, save, duplicates, isolation and rollback', async (t) => {
  const database = new PGlite();
  const migration = await readFile(new URL('../migrations/001_linkedin_capture.sql', import.meta.url), 'utf8');
  await database.exec(migration);
  const reminderMigration = await readFile(new URL('../migrations/002_email_reminders.sql', import.meta.url), 'utf8');
  await database.exec(reminderMigration);
  // Reapplying must preserve existing tables and succeed.
  await database.exec(migration);
  await database.exec(reminderMigration);
  const connection = { query: (sql: string, values?: unknown[]) => database.query(sql, values), release() {} };
  const pool = { ...connection, connect: async () => connection } as unknown as Pool;
  const repository = createRepository(pool);
  const server = createApp(repository).listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`;
  t.after(async () => { await new Promise<void>((resolve) => server.close(() => resolve())); await database.close(); });
  async function request(path: string, body?: unknown, token?: string, method?: string) {
    const response = await fetch(`${base}${path}`, {
      method: method || (body === undefined ? 'GET' : 'POST'),
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, data: await response.json() as any };
  }
  let token = '';
  await t.test('health checks database schema instead of only process availability', async () => {
    assert.equal((await request('/health')).status, 200);
    await database.exec('ALTER TABLE applications RENAME COLUMN snapshot TO missing_snapshot');
    try { assert.equal((await request('/health')).status, 503); }
    finally { await database.exec('ALTER TABLE applications RENAME COLUMN missing_snapshot TO snapshot'); }
    assert.equal((await request('/health')).status, 200);
  });
  await t.test('registration validates credentials and stores a password hash', async () => {
    assert.equal((await request('/api/auth/register', { email: 'bad', password: 'short' })).status, 400);
    const result = await request('/api/auth/register', { email: ' FIRST@example.com ', password: 'a-test-password-123' });
    assert.equal(result.status, 201); token = result.data.token;
    assert.equal(result.data.email, 'first@example.com');
    const user = await repository.findUser('first@example.com');
    assert.match(user.password, /^scrypt-v1:/);
    assert.notEqual(user.password, 'a-test-password-123');
    assert.equal((await request('/api/auth/register', { email: 'first@example.com', password: 'a-test-password-123' })).status, 409);
  });
  await t.test('login rejects incorrect passwords and accepts the correct one', async () => {
    assert.equal((await request('/api/auth/login', { email: 'first@example.com', password: 'wrong-password-123' })).status, 401);
    const result = await request('/api/auth/login', { email: 'first@example.com', password: 'a-test-password-123' });
    assert.equal(result.status, 200); token = result.data.token;
  });
  await t.test('job APIs require an authenticated session', async () => {
    assert.equal((await request('/api/applications')).status, 401);
    assert.equal((await request('/api/applications', capture)).status, 401);
  });
  await t.test('saving preserves salary and snapshot and writes initial status history', async () => {
    const result = await request('/api/applications', capture, token);
    assert.equal(result.status, 201); assert.equal(result.data.duplicate, false);
    const rows = (await request('/api/applications', undefined, token)).data.applications;
    assert.equal(rows.length, 1); assert.equal(rows[0].snapshot.salaryText, '₹12–18 LPA');
    assert.equal(rows[0].status, 'applied');
    assert.equal((await request(`/api/applications/${rows[0].id}`, undefined, token)).data.application.notes, 'Follow up next week');
    assert.equal((await database.query('SELECT * FROM "applicationStatusHistory"')).rows.length, 1);
    assert.ok((await database.query<any>('SELECT "appliedDate" FROM applications')).rows[0].appliedDate);
  });
  await t.test('duplicate captures preserve the original snapshot and status', async () => {
    const result = await request('/api/applications', { ...capture, title: 'Changed', status: 'saved' }, token);
    assert.equal(result.status, 200); assert.equal(result.data.duplicate, true);
    const rows = (await request('/api/applications', undefined, token)).data.applications;
    assert.equal(rows.length, 1); assert.equal(rows[0].snapshot.title, capture.title); assert.equal(rows[0].status, 'applied');
    assert.equal((await database.query('SELECT * FROM "applicationStatusHistory"')).rows.length, 1);
  });
  await t.test('another account cannot see or overwrite the first account snapshot', async () => {
    const second = await request('/api/auth/register', { email: 'second@example.com', password: 'a-test-password-456' });
    const secondToken = second.data.token;
    assert.equal((await request('/api/applications', undefined, secondToken)).data.applications.length, 0);
    assert.equal((await request('/api/applications', { ...capture, title: 'My private edit', salaryText: '', status: 'saved' }, secondToken)).status, 201);
    assert.equal((await request('/api/applications', undefined, token)).data.applications[0].snapshot.title, capture.title);
    assert.equal((await request('/api/applications', undefined, secondToken)).data.applications[0].snapshot.title, 'My private edit');
    assert.equal((await database.query('SELECT * FROM "jobListings"')).rows.length, 1);
  });
  await t.test('reminders validate time and stay private to the application owner', async () => {
    const id = (await request('/api/applications', undefined, token)).data.applications[0].id;
    const path = `/api/applications/${id}/reminder`;
    const future = new Date(Date.now() + 3_600_000).toISOString();
    assert.equal((await request(path, { reminderAt: future }, undefined, 'PUT')).status, 401);
    assert.equal((await request(path, { reminderAt: 'invalid' }, token, 'PUT')).status, 400);
    assert.equal((await request(path, { reminderAt: new Date(Date.now() - 1000).toISOString() }, token, 'PUT')).status, 400);
    assert.equal((await request(path, { reminderAt: new Date(Date.now() + 400 * 86_400_000).toISOString() }, token, 'PUT')).status, 400);
    assert.equal((await request(path, { reminderAt: future, extra: true }, token, 'PUT')).status, 400);
    const other = await request('/api/auth/login', { email: 'second@example.com', password: 'a-test-password-456' });
    assert.equal((await request(path, { reminderAt: future }, other.data.token, 'PUT')).status, 404);
    const set = await request(path, { reminderAt: future }, token, 'PUT');
    assert.equal(set.status, 200);
    assert.equal(new Date(set.data.application.reminderAt).toISOString(), future);
    assert.equal(set.data.application.reminderSent, false);
    assert.equal((await request(path, { reminderAt: null }, token, 'PUT')).status, 200);
    assert.equal((await request(`/api/applications/${id}`, undefined, token)).data.application.reminderAt, null);
  });
  await t.test('analytics are authenticated and account-scoped', async () => {
    assert.equal((await request('/api/analytics')).status, 401);
    const result = await request('/api/analytics', undefined, token);
    assert.equal(result.status, 200);
    assert.equal(result.data.metrics.total, 1);
    assert.equal(result.data.metrics.applied, 1);
    assert.equal(result.data.metrics.responseRate, 0);
    assert.equal(result.data.activity.length, 8);
    const second = await request('/api/auth/login', { email: 'second@example.com', password: 'a-test-password-456' });
    const other = await request('/api/analytics', undefined, second.data.token);
    assert.equal(other.data.metrics.total, 1);
  });
  await t.test('invalid capture and oversized payload leave stored data unchanged', async () => {
    assert.equal((await request('/api/applications', { ...capture, url: 'javascript:alert(1)' }, token)).status, 400);
    const heading = await request('/api/applications', { ...capture, title: 'Set alert for similar jobs' }, token);
    assert.equal(heading.status, 400);
    assert.match(heading.data.error, /Reload Trackit/);
    assert.equal((await request('/api/applications', { ...capture, description: 'x'.repeat(1100000) }, token)).status, 413);
    assert.equal((await database.query('SELECT * FROM applications')).rows.length, 2);
  });
  await t.test('failed transaction rolls back the newly inserted listing', async () => {
    const next = captureSchema.parse({ ...capture, externalId: '999', url: 'https://www.linkedin.com/jobs/view/999/' });
    await assert.rejects(repository.saveApplication(999999, next));
    assert.equal((await database.query('SELECT * FROM "jobListings" WHERE "externalId"=$1', ['999'])).rows.length, 0);
  });
  await t.test('registration rolls back the account when session creation fails', async () => {
    await database.exec(`CREATE FUNCTION reject_test_session() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF EXISTS (SELECT 1 FROM users WHERE id=NEW."userId" AND email='atomic@example.com') THEN
          RAISE EXCEPTION 'Simulated session storage failure';
        END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER reject_test_session BEFORE INSERT ON sessions FOR EACH ROW EXECUTE FUNCTION reject_test_session();`);
    try {
      assert.equal((await request('/api/auth/register', { email: 'atomic@example.com', password: 'a-test-password-123' })).status, 500);
      assert.equal(await repository.findUser('atomic@example.com'), undefined);
    } finally {
      await database.exec('DROP TRIGGER reject_test_session ON sessions; DROP FUNCTION reject_test_session();');
    }
  });
  await t.test('valid maximum-length Unicode descriptions can be saved', async () => {
    const result = await request('/api/applications', { ...capture, externalId: '777', url: 'https://www.linkedin.com/jobs/view/777/', description: '界'.repeat(100000) }, token);
    assert.equal(result.status, 201);
  });
  await t.test('cleans captured descriptions and lets the owner repair an earlier save', async () => {
    const noisy = `LinkedIn profile tips\nAbout the job\nBuild backend APIs and maintain databases. Work with the engineering team on reliable services.\nSet alert for similar jobs\nMore jobs`;
    assert.equal((await request('/api/description/clean', { description: noisy })).status, 401);
    const preview = await request('/api/description/clean', { description: noisy }, token);
    assert.equal(preview.data.description, 'Build backend APIs and maintain databases. Work with the engineering team on reliable services.');
    const saved = await request('/api/applications', { ...capture, externalId: '888', url: 'https://www.linkedin.com/jobs/view/888/', description: noisy, details: 'Remote\nFull-time · Remote · Full-time' }, token);
    assert.equal(saved.status, 201);
    const rows = (await request('/api/applications', undefined, token)).data.applications;
    assert.equal(rows.find((row: any) => row.snapshot.externalId === '888').snapshot.description, preview.data.description);
    assert.equal(rows.find((row: any) => row.snapshot.externalId === '888').snapshot.details, 'Remote · Full-time');
    const old = rows.find((row: any) => row.snapshot.externalId === capture.externalId);
    await database.query(`UPDATE applications SET snapshot=jsonb_set(snapshot, '{description}', to_jsonb($2::text)) WHERE id=$1`, [old.id, noisy]);
    await database.query('UPDATE "jobListings" SET description=$2 WHERE url=$1', [capture.url, noisy]);
    const second = await request('/api/auth/login', { email: 'second@example.com', password: 'a-test-password-456' });
    assert.equal((await request(`/api/applications/${old.id}/clean-description`, {}, second.data.token)).status, 404);
    const cleaned = await request(`/api/applications/${old.id}/clean-description`, {}, token);
    assert.equal(cleaned.status, 200);
    assert.equal(cleaned.data.changed, true);
    assert.equal(cleaned.data.application.snapshot.description, preview.data.description);
    assert.equal((await database.query<any>('SELECT description FROM "jobListings" WHERE url=$1', [capture.url])).rows[0].description, preview.data.description);
    assert.equal((await request(`/api/applications/${old.id}/clean-description`, {}, token)).data.changed, false);
  });
  await t.test('unknown users, malformed JSON, unknown routes and fake sessions fail safely', async () => {
    assert.equal((await request('/api/auth/login', { email: 'missing@example.com', password: 'a-test-password-123' })).status, 401);
    assert.equal((await request('/api/applications', undefined, 'a'.repeat(64))).status, 401);
    const malformed = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{bad json' });
    assert.equal(malformed.status, 400);
    const missing = await request('/api/not-a-route', undefined, token);
    assert.equal(missing.status, 404); assert.equal(typeof missing.data.error, 'string');
  });
  await t.test('expired sessions are rejected while another session remains valid', async () => {
    const result = await request('/api/auth/login', { email: 'first@example.com', password: 'a-test-password-123' });
    const { tokenHash } = await import('../src/security.js');
    await database.query('UPDATE sessions SET "expiresAt"=NOW() - INTERVAL \'1 second\' WHERE "tokenHash"=$1', [tokenHash(result.data.token)]);
    assert.equal((await request('/api/applications', undefined, result.data.token)).status, 401);
    assert.equal((await request('/api/applications', undefined, token)).status, 200);
  });
  await t.test('auth rate limiting never prevents an authenticated user from signing out', async () => {
    for (let attempt = 0; attempt < 30; attempt++) await request('/api/auth/login', { email: 'invalid', password: '' });
    const limited = await request('/api/auth/login', { email: 'invalid', password: '' });
    assert.equal(limited.status, 429);
    assert.equal((await request('/api/auth/logout', {}, token)).status, 200);
  });
  await t.test('logout revokes the current session', async () => {
    assert.equal((await request('/api/applications', undefined, token)).status, 401);
  });
});
