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

test('Greenhouse accepts hosted jobs only and binds the job ID and extractor', () => {
  const job = { ...capture, sourceWebsite:'greenhouse', extractionMethod:'greenhouse-dom',
    url:'https://job-boards.eu.greenhouse.io/orbit/jobs/1234567890' };
  assert.ok(captureSchema.safeParse(job).success);
  for (const patch of [{sourceWebsite:'linkedin'}, {extractionMethod:'linkedin-dom'}, {externalId:'42'},
    {url:job.url.replace('.io/','.io.invalid/')}, {url:job.url+'/apply'}])
    assert.equal(captureSchema.safeParse({...job,...patch}).success,false);
});

test('Wellfound IDs and sources cannot be swapped with other listings', () => {
  const job = { ...capture, sourceWebsite:'wellfound', extractionMethod:'wellfound-dom',
    url:'https://wellfound.com/jobs/1234567890-backend-engineer' };
  assert.ok(captureSchema.safeParse(job).success);
  for (const patch of [{sourceWebsite:'linkedin'}, {extractionMethod:'naukri-dom'}, {url:capture.url},
    {externalId:'1111111'}, {url:job.url.replace('wellfound.com','wellfound.com.invalid')}])
    assert.equal(captureSchema.safeParse({...job,...patch}).success,false);
});

test('Naukri accepts only matched listing IDs, domains and extractors', () => {
  const job = { ...capture, sourceWebsite:'naukri', extractionMethod:'naukri-dom',
    url:'https://www.naukri.com/job-listings-backend-engineer-020127123456', externalId:'020127123456' };
  assert.ok(captureSchema.safeParse(job).success);
  for (const patch of [{sourceWebsite:'indeed'}, {extractionMethod:'linkedin-dom'}, {url:job.url.replace('.com','.com.invalid')},
    {externalId:'020127123457'}, {url:job.url+'?from=search'}]) assert.equal(captureSchema.safeParse({...job,...patch}).success,false);
});

test('Indeed requires matching source, method, canonical link and job key', () => {
  const externalId = '1234567890abcdef';
  const job = { ...capture, externalId, sourceWebsite:'indeed', extractionMethod:'indeed-dom',
    url:'https://in.indeed.com/viewjob?jk=' + externalId };
  assert.ok(captureSchema.safeParse(job).success);
  for (const change of [{sourceWebsite:'linkedin'}, {extractionMethod:'linkedin-dom'}, {url:capture.url},
    {externalId:'1111111111111111'}, {url:job.url.replace('.com', '.com.invalid')},
    {url:job.url+'&jk='+externalId}, {description:''}]) {
    assert.equal(captureSchema.safeParse({ ...job, ...change }).success, false);
  }
  assert.equal(captureSchema.safeParse({ ...capture, sourceWebsite:'indeed' }).success, false);
});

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
  await database.exec(await readFile(new URL('../migrations/003_application_labels.sql', import.meta.url), 'utf8'));
  await database.exec(await readFile(new URL('../migrations/004_reminder_attempts.sql', import.meta.url), 'utf8'));
  await database.exec(await readFile(new URL('../migrations/005_duplicate_decisions.sql', import.meta.url), 'utf8'));
  await database.exec(await readFile(new URL('../migrations/006_account_security.sql', import.meta.url), 'utf8'));
  await database.exec(await readFile(new URL('../migrations/007_listing_identity.sql', import.meta.url), 'utf8'));
  // Reapplying must preserve existing tables and succeed.
  await database.exec(migration);
  await database.exec(reminderMigration);
  await database.exec(await readFile(new URL('../migrations/003_application_labels.sql', import.meta.url), 'utf8'));
  await database.exec(await readFile(new URL('../migrations/004_reminder_attempts.sql', import.meta.url), 'utf8'));
  await database.exec(await readFile(new URL('../migrations/005_duplicate_decisions.sql', import.meta.url), 'utf8'));
  await database.exec(await readFile(new URL('../migrations/006_account_security.sql', import.meta.url), 'utf8'));
  await database.exec(await readFile(new URL('../migrations/007_listing_identity.sql', import.meta.url), 'utf8'));
  const connection = { query: (sql: string, values?: unknown[]) => database.query(sql, values), release() {} };
  const pool = { ...connection, connect: async () => connection } as unknown as Pool;
  const repository = createRepository(pool);
  const mailbox: { to: string; text: string }[] = [];
  const server = createApp(repository, "https://dashboard.example", async mail => {
    if (mail.to === 'offline@example.com') throw new Error('delivery failed');
    mailbox.push(mail);
  }).listen(0, '127.0.0.1');
  async function register(credentials: {email:string; password:string}) {
    const sent = await request('/api/auth/signup-code', {email:credentials.email});
    assert.equal(sent.status, 200);
    const code = mailbox.at(-1)!.text.match(/\d{6}/)![0];
    return request('/api/auth/register', {...credentials, code});
  }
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
    const credentials = { email: ' FIRST@example.com ', password: 'a-test-password-123' };
    assert.equal((await request('/api/auth/signup-code', {email:'offline@example.com'})).status, 503);
    assert.equal((await request('/api/auth/register', credentials)).status, 400);
    assert.equal((await request('/api/auth/signup-code', credentials)).status, 200);
    assert.equal((await request('/api/auth/signup-code', credentials)).status, 429);
    const code = mailbox.at(-1)!.text.match(/\d{6}/)![0];
    assert.equal((await request('/api/auth/register', {...credentials, code, email:'another@example.com'})).status, 400);
    assert.equal((await request('/api/auth/register', {...credentials, code: code === '000000' ? '111111' : '000000'})).status, 400);
    assert.equal(await repository.findUser('first@example.com'), undefined);
    const result = await request('/api/auth/register', {...credentials, code});
    assert.equal((await request('/api/auth/register', {...credentials, code})).status, 400);
    assert.equal(result.status, 201); token = result.data.token;
    assert.equal(result.data.email, 'first@example.com');
    const user = await repository.findUser('first@example.com');
    assert.match(user.password, /^scrypt-v1:/);
    assert.notEqual(user.password, 'a-test-password-123');
    assert.ok((await request('/api/account', undefined, token)).data.verifiedAt);
    assert.equal((await request('/api/auth/signup-code', credentials)).status, 409);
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
    const second = await register({ email: 'second@example.com', password: 'a-test-password-456' });
    const secondToken = second.data.token;
    const id = (await request('/api/applications', undefined, token)).data.applications[0].id;
    const route = '/api/applications/' + id;
    const labels = { tags: [' Frontend ', 'frontend', 'Remote'], priority: 'high' };
    assert.equal((await request(route, labels, secondToken, 'PATCH')).status, 404);
    const saved = await request(route, labels, token, 'PATCH');
    assert.deepEqual(saved.data.application.tags, ['Frontend', 'Remote']);
    assert.equal(saved.data.application.priority, 'high');
    for (const q of ['frontend', 'high%20priority']) {
      assert.equal((await request('/api/dashboard?q=' + q, undefined, token)).data.total, 1);
      assert.equal((await request('/api/dashboard?q=' + q, undefined, secondToken)).data.total, 0);
    }
    for (const invalid of [{priority:'urgent'}, {tags:[' ']}, {tags:['a'.repeat(33)]}, {tags:Array(11).fill('A')}])
      assert.equal((await request(route, invalid, token, 'PATCH')).status, 400);
    assert.deepEqual((await request(route, {tags:[],priority:'none'}, token, 'PATCH')).data.application.tags, []);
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
    assert.equal((await request('/api/reminders')).status, 401);
    assert.deepEqual((await request('/api/reminders', undefined, other.data.token)).data.reminders, []);
    const [entry] = (await request('/api/reminders', undefined, token)).data.reminders;
    assert.equal(entry.state, 'scheduled');
    const snooze = { version: entry.version, hours: 24 };
    assert.equal((await request(path + '/snooze', snooze, other.data.token, 'POST')).status, 409);
    assert.equal((await request(path + '/snooze', { ...snooze, hours: -1 }, token, 'POST')).status, 400);
    const delayed = await request(path + '/snooze', snooze, token, 'POST');
    assert.equal(Date.parse(delayed.data.reminderAt), Date.parse(future) + 86400000);
    assert.equal((await request(path + '/snooze', snooze, token, 'POST')).status, 409);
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
      assert.equal((await register({ email: 'atomic@example.com', password: 'a-test-password-123' })).status, 500);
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
  await t.test('CSV preview, atomic validation, private fields and duplicate-safe round trips', async () => {
    const file = 'Job Title,Company,URL,Status,Notes,Tags,Priority,Applied Date\r\n' +
      '"Engineer, Backend",Acme,https://www.linkedin.com/jobs/view/98765/?ref=abc,Offer,"=SUM(1)\nHe said ""yes""","Remote, API",High,2026-12-10\r\n' +
      'Other,Acme,linkedin.com/jobs/view/98765,saved,,,,';
    const post = async (action: string, content: string, auth = token) => {
      const response = await fetch(base + '/api/csv/' + action, { method: 'POST',
        headers: { 'Content-Type': 'text/csv', Authorization: 'Bearer ' + auth }, body: content });
      return { status: response.status, data: await response.json() as any };
    };
    assert.equal((await request('/api/csv/export')).status, 401);
    assert.equal((await post('import', file, 'bad')).status, 401);
    const invalid = file + '\r\nBad,Acme,https://other.com/jobs/view/1,offer,,,,';
    assert.equal((await post('preview', invalid)).data.invalid, 1);
    assert.equal((await post('import', invalid)).status, 400);
    assert.equal((await post('preview', 'url,title\n"broken')).status, 400);
    const preview = await post('preview', file);
    assert.equal(preview.data.ready, 1);
    assert.equal(preview.data.skipped, 1);
    assert.deepEqual((await post('import', file)).data, { imported: 1, skipped: 1 });
    const indeed = 'title,url,company\nCloud developer,https://in.indeed.com/jobs?q=dev&vjk=1234567890abcdef,Northwind';
    assert.deepEqual((await post('import', indeed)).data, { imported: 1, skipped: 0 });
    assert.deepEqual((await post('import', indeed.replace('jobs?q=dev&vjk=', 'viewjob?jk='))).data,
      { imported: 0, skipped: 1 });
    const multi = 'title,url,company\n' +
      'QA,https://www.naukri.com/job-listings-test-role-020127123456?src=mail,Example QA\n' +
      'QA,https://www.naukri.com/job-listings-new-title-020127123456,Example QA\n' +
      'QA,https://wellfound.com/jobs/020127123456-tester,Example QA';
    assert.deepEqual((await post('import', multi)).data, { imported: 2, skipped: 1 });
    assert.deepEqual((await post('import', multi.replace('test-role', 'other-title').replace('-tester',''))).data,
      { imported: 0, skipped: 3 });
    const hosted = 'title,url,company\n' +
      'Dev,https://boards.greenhouse.io/atlas/jobs/1234567890?gh_src=mail,Atlas\n' +
      'Dev,https://job-boards.greenhouse.io/atlas/jobs/1234567890,Atlas\n' +
      'Dev,https://job-boards.eu.greenhouse.io/atlas/jobs/87654321,Atlas';
    assert.deepEqual((await post('import', hosted)).data, { imported: 2, skipped: 1 });
    const exported = (await request('/api/csv/export', undefined, token)).data.csv;
    assert.ok(exported.includes("'=SUM(1)"));
    assert.equal((await post('import', exported)).data.imported, 0);
    const other = (await register({ email: 'csv@example.com', password: 'a-test-password-789' })).data.token;
    assert.ok(!(await request('/api/csv/export', undefined, other)).data.csv.includes('SUM'));
    const copied = await post('import', exported, other);
    assert.ok(copied.data.imported > 0);
    const imported = (await request('/api/dashboard?q=Northwind', undefined, other)).data.applications[0];
    const hostedJobs = (await request('/api/dashboard?q=Atlas', undefined, other)).data.applications;
    assert.deepEqual(hostedJobs.map((job: any) => job.snapshot.sourceWebsite).sort(), ['greenhouse','greenhouse']);
    const sources = (await request('/api/dashboard?q=Example%20QA', undefined, other)).data.applications;
    assert.deepEqual(sources.map((job: any) => job.snapshot.sourceWebsite).sort(), ['naukri','wellfound']);
    assert.equal(imported.snapshot.sourceWebsite, 'indeed');
    assert.equal(imported.snapshot.url, 'https://in.indeed.com/viewjob?jk=1234567890abcdef');
    const job = (await request('/api/dashboard?q=Acme', undefined, other)).data.applications[0];
    assert.equal(job.notes, '=SUM(1)\nHe said "yes"');
    assert.equal(job.status, 'offer');
    assert.equal(job.priority, 'high');
    assert.deepEqual(job.tags, ['Remote', 'API']);
    assert.equal(job.snapshot.title, 'Engineer, Backend');
    assert.equal(job.appliedDate, '2026-12-10T00:00:00.000Z');
    assert.equal((await request('/api/applications/' + job.id, undefined, other)).data.application.history.length, 1);
  });
  await t.test('bulk status checks ownership and stale selections before writing jobs and history', async () => {
    const path = '/api/applications/bulk-status';
    const jobs = (await repository.dashboard(1, { q: '', status: 'all', page: '1', sort: 'oldest' })).applications;
    const [a,b] = jobs;
    const other = await repository.findUser('second@example.com');
    const foreign = (await repository.listApplications(other.id))[0];
    const row = ({ id, status }: any) => ({ id, status });
    const patch = (applications: unknown[], status = 'archived') => request(path, { applications, status }, token, 'PATCH');
    const picked = [row(a), row(b)];
    assert.equal((await request(path, {}, undefined, 'PATCH')).status, 401);
    for (const batch of [[], [row(a),row(a)], Array.from({length:21}, (_,i) => ({ id:i+1,status:'saved' }))])
      assert.equal((await patch(batch)).status, 400);
    assert.equal((await patch(picked, 'unknown')).status, 400);
    assert.equal((await patch([row(a),row(foreign)])).status, 409);
    assert.equal((await patch([row(a),{id:b.id,status:'archived'}])).status, 409);
    await repository.setReminder(1, a.id, new Date(Date.now() + 3600000));
    await repository.updateApplication(1, a.id, { tags: ['Remote'], priority: 'high' });
    const before = await repository.application(1, a.id);
    assert.equal(before.status, a.status);
    assert.deepEqual((await patch(picked)).data, { changed: 2 });
    assert.equal((await patch(picked)).status, 409);
    const archived = picked.map(item => ({ ...item, status: 'archived' }));
    assert.deepEqual((await patch(archived)).data, { changed: 0 });
    const after = await repository.application(1, a.id);
    assert.equal(after.history.length, before.history.length + 1);
    assert.equal(after.history[0].status, 'archived');
    assert.equal((await repository.application(1, b.id)).status, 'archived');
    assert.equal((await repository.application(other.id, foreign.id)).status, foreign.status);
    assert.deepEqual((await patch(archived, 'applied')).data, { changed: 2 });
    const restored = await repository.application(1, a.id);
    assert.deepEqual(restored.appliedDate, before.appliedDate);
    assert.equal(restored.notes, before.notes);
    assert.deepEqual(restored.tags, ['Remote']);
    assert.equal(restored.priority, 'high');
    assert.deepEqual(restored.reminderAt, before.reminderAt);
    assert.equal(restored.history.length, before.history.length + 2);
  });
  await t.test('duplicate decisions are private, reviewed, stale-safe and preserve the archived job', async () => {
    const path = '/api/duplicates';
    assert.equal((await request(path)).status, 401);
    const account = (await register({ email: 'pairs@example.com', password: 'a-pair-password-123' })).data.token;
    const add = async (id: number, title: string, company = 'Acme') => {
      const created = await request('/api/applications', { ...capture, externalId: String(id),
        url: 'https://www.linkedin.com/jobs/view/' + id + '/', title, company, notes: 'Note ' + id }, account);
      assert.equal(created.status, 201);
      return created.data.application.id;
    };
    const pairs = async () => (await request(path, undefined, account)).data.pairs;
    const a = await add(8001, 'Cloud Engineer');
    const b = await add(8002, 'CLOUD   engineer', 'acme');
    await add(8003, 'Cloud Engineer', 'Different');
    await add(8004, 'Cloud Engineer', '');
    await add(8005, 'Cloud Engineer', '');
    const ref = ({ id, revision }: any) => ({ id, revision });
    const decision = async () => {
      const found = await pairs();
      assert.equal(found.length, 1);
      return { action: 'merge', primary: ref(found[0][0]), other: ref(found[0][1]) };
    };
    const original = await decision();
    assert.equal((await request(path, original, token)).status, 409);
    assert.equal((await request(path, { ...original, other:original.primary }, account)).status, 400);
    await request('/api/applications/' + a, { tags:['API'], priority:'high' }, account, 'PATCH');
    await request('/api/applications/' + b, { tags:['api','Remote'] }, account, 'PATCH');
    assert.equal((await request(path, original, account)).status, 409);
    const reminder = '/api/applications/' + b + '/reminder';
    await request(reminder, { reminderAt: new Date(Date.now()+3600000).toISOString() }, account, 'PUT');
    assert.equal((await request(path, await decision(), account)).status, 409);
    await request(reminder, { reminderAt: null }, account, 'PUT');
    const merge = await decision();
    assert.equal((await request(path, merge, account)).status, 200);
    assert.equal((await request(path, merge, account)).status, 409);
    const detail = async (id: number) => (await request('/api/applications/' + id, undefined, account)).data.application;
    const primary = await detail(a);
    assert.equal(primary.notes, 'Note 8001\n\nNote 8002');
    assert.equal(primary.priority, 'high');
    assert.deepEqual(primary.tags, ['API', 'Remote']);
    assert.equal((await detail(b)).history[0].status, 'archived');
    assert.equal((await detail(b)).notes, 'Note 8002');
    assert.deepEqual(await pairs(), []);
    await add(8006, 'Cloud Engineer');
    const separate = await decision();
    assert.equal((await request(path, { ...separate, action: 'separate' }, account)).status, 200);
    assert.deepEqual(await pairs(), []);
    assert.equal((await request(path, separate, account)).status, 409);
  });
  await t.test('account verification, private export, recovery, cookie binding, revocation and deletion', async () => {
    const email = 'security@example.com';
    const credentials = { email, password: 'my-unique-password' };
    const account = (await register(credentials)).data.token;
    await database.query('UPDATE users SET "verifiedAt"=NULL WHERE email=$1', [email]);
    const login = await fetch(base + '/api/auth/login', { method: 'POST', body: JSON.stringify(credentials),
      headers: { 'Content-Type': 'application/json', 'X-Trackit-Web': '1' } });
    const cookie = login.headers.get('set-cookie')!;
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /Secure/);
    assert.match(cookie, /SameSite=Strict/);
    const web = (await login.json() as any).token;
    assert.equal((await request('/api/account', undefined, web)).status, 401);
    const dashboard = () => fetch(base + '/api/account', { headers: { Authorization: 'Bearer ' + web,
      'X-Trackit-Web':'1', Cookie: cookie.split(';')[0]! } });
    assert.equal((await dashboard()).status, 200);
    const code = () => mailbox.at(-1)!.text.match(/[a-f0-9]{24}/)![0];
    assert.equal((await request('/api/account/send-code', {}, account)).status, 200);
    assert.equal(mailbox.at(-1)?.to, email);
    assert.equal((await request('/api/account/send-code', {}, account)).status, 429);
    const verify = { code: code() };
    assert.equal((await request('/api/account/verify', verify, token)).status, 400);
    assert.equal((await request('/api/account/verify', verify, account)).status, 200);
    assert.equal((await request('/api/account/verify', verify, account)).status, 400);
    assert.ok((await request('/api/account', undefined, account)).data.verifiedAt);
    await request('/api/applications', { ...capture, notes:'private account note' }, account);
    const backup = (await request('/api/account/export', undefined, account)).data;
    assert.equal(backup.applications.length, 1);
    assert.equal(backup.applications[0].notes, 'private account note');
    assert.equal(backup.history.length, 1);
    assert.doesNotMatch(JSON.stringify(backup), /password|tokenHash|scrypt-v1|digest|first@example/);
    const forgot = () => request('/api/auth/forgot', { email });
    assert.deepEqual(await forgot(), await request('/api/auth/forgot', { email:'missing@example.com' }));
    await database.query('SELECT 1');
    const reset = () => request('/api/auth/reset', { email, code:code(), password:'a-new-password-123' });
    await database.query(`UPDATE "accountCodes" SET issued=NOW()-INTERVAL '16 minutes' WHERE purpose='reset'`);
    assert.equal((await reset()).status, 400);
    await forgot();
    await database.query('SELECT 1');
    assert.equal((await reset()).status, 200);
    assert.equal((await reset()).status, 400);
    assert.equal((await dashboard()).status, 401);
    assert.equal((await request('/api/account', undefined, account)).status, 401);
    assert.equal((await request('/api/auth/login', credentials)).status, 401);
    const password = 'a-new-password-123';
    const signIn = async () => (await request('/api/auth/login', { email, password })).data.token;
    const first = await signIn(), second = await signIn();
    assert.equal((await request('/api/account/logout-all', {}, first)).status, 200);
    assert.equal((await request('/api/account', undefined, second)).status, 401);
    const active = await signIn();
    assert.equal((await request('/api/account/delete', { password }, active)).status, 400);
    assert.equal((await request('/api/account/delete', { password:credentials.password, confirmation:'DELETE' }, active)).status, 400);
    assert.equal((await request('/api/account/delete', { password, confirmation:'DELETE' }, active)).status, 200);
    assert.equal(await repository.findUser(email), undefined);
    assert.equal((await request('/api/account', undefined, active)).status, 401);
    assert.equal((await database.query("SELECT id FROM applications WHERE notes='private account note'")).rows.length, 0);
    assert.equal((await request('/api/account', undefined, token)).status, 200);
    for (let i=0; i<10; i++)
      assert.equal((await request('/api/auth/forgot', { email:'absent@example.com' })).status, 202);
    assert.equal((await request('/api/auth/forgot', { email:'ABSENT@example.com' })).status, 429);
    assert.equal((await request('/api/auth/forgot', { email:'different@example.com' })).status, 202);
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
