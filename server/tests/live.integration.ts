// Explicit opt-in: exercises an already-running local backend and removes its own fixtures.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { hashPassword } from '../src/security.js';
import dotenv from 'dotenv';
import pg from 'pg';
import { envSchema } from '../src/configuration.js';

test('running backend: auth through persisted job capture', { timeout: 120000 }, async (t) => {
  dotenv.config({ quiet: true });
  const config = envSchema.parse(process.env);
  const base = `http://localhost:${config.PORT}`;
  const email = `trackit-qa-${randomUUID()}@example.invalid`;
  const password = randomUUID();
  const externalId = `999${Date.now()}`;
  const url = `https://www.linkedin.com/jobs/view/${externalId}/`;
  const pool = new pg.Pool({ connectionString: config.DATABASE_URL, connectionTimeoutMillis: 10000 });
  let registered = false;
  let ownsListing = false;
  t.after(async () => {
    try {
      if (registered) await pool.query('DELETE FROM users WHERE email=$1', [email]);
      if (ownsListing) await pool.query('DELETE FROM "jobListings" j WHERE j.url=$1 AND NOT EXISTS (SELECT 1 FROM applications a WHERE a."jobListingId"=j.id)', [url]);
      if (registered) assert.equal((await pool.query('SELECT id FROM users WHERE email=$1', [email])).rowCount, 0);
      if (ownsListing) assert.equal((await pool.query('SELECT id FROM "jobListings" WHERE url=$1', [url])).rowCount, 0);
    } finally { await pool.end(); }
  });
  assert.equal((await pool.query('SELECT id FROM "jobListings" WHERE url=$1', [url])).rowCount, 0);
  ownsListing = true;
  async function request(route: string, body?: unknown, token?: string) {
    const response = await fetch(`${base}${route}`, {
      method: body === undefined ? 'GET' : 'POST', signal: AbortSignal.timeout(15000),
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, data: await response.json() as any };
  }
  let token = '';
  await t.test('compiled server reports database readiness', async () => {
    assert.equal((await request('/health')).status, 200);
  });
  await t.test('reject unverified registration and seed a temporary login fixture', async () => {
    const result = await request('/api/auth/register', { email, password });
    assert.equal(result.status, 400);
    await pool.query('INSERT INTO users (email,password,"verifiedAt") VALUES ($1,$2,NOW())', [email, await hashPassword(password)]);
    registered = true;
  });
  await t.test('log in with the new credentials', async () => {
    const result = await request('/api/auth/login', { email, password });
    assert.equal(result.status, 200); token = result.data.token;
  });
  const job = { externalId, url, title: 'Trackit automated QA fixture', company: 'QA only', description: 'Temporary test record, removed when this test finishes.', salaryText: '₹12–18 LPA', status: 'saved', capturedAt: new Date().toISOString(), extractionMethod: 'linkedin-dom' };
  await t.test('save and retrieve a job from the configured database', async () => {
    assert.equal((await request('/api/applications', job, token)).status, 201);
    const list = (await request('/api/applications', undefined, token)).data.applications;
    assert.equal(list.length, 1); assert.equal(list[0].snapshot.salaryText, job.salaryText);
    const stored = await pool.query('SELECT a.snapshot FROM applications a JOIN users u ON u.id=a."userId" WHERE u.email=$1', [email]);
    assert.equal(stored.rowCount, 1); assert.equal(stored.rows[0].snapshot.url, url);
  });
  await t.test('repeated save returns the existing application', async () => {
    const result = await request('/api/applications', job, token);
    assert.equal(result.status, 200); assert.equal(result.data.duplicate, true);
    assert.equal((await request('/api/applications', undefined, token)).data.applications.length, 1);
  });
  await t.test('logout makes the session unusable', async () => {
    assert.equal((await request('/api/auth/logout', {}, token)).status, 200);
    assert.equal((await request('/api/applications', undefined, token)).status, 401);
  });
});
