import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import type { Pool } from 'pg';
import { createRepository } from '../src/repository.js';
import { dispatchDueReminders, deliverReminder } from '../src/reminders.js';
import type { ReminderMessage, ReminderEmail } from '../src/reminders.js';
import { sendGmailEmail } from '../src/gmail.js';
import { sendResendEmail } from '../src/resend.js';

test('Gmail transport receives the reminder email fields', async () => {
  const sent: Record<string, unknown>[] = [];
  const email = { to: 'test@example.com', subject: 'Follow up', text: 'Job details' };
  await sendGmailEmail({ sendMail: async (message) => { sent.push(message as Record<string, unknown>); return { messageId: 'mail-123' }; } }, 'owner@gmail.com', email);
  assert.deepEqual(sent[0], { from: 'owner@gmail.com', to: 'test@example.com', subject: 'Follow up', text: 'Job details' });
});

test('Resend transport sends the reminder email through HTTPS', async () => {
  let request: { url: string; init?: RequestInit } | undefined;
  const fetchStub = (async (url, init) => {
    request = { url: String(url), init };
    return new Response(JSON.stringify({ id: 're_123' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  await sendResendEmail('re_test', 'onboarding@resend.dev', {
    to: 'test@example.com', subject: 'Follow up', text: 'Job details',
  }, fetchStub);
  assert.equal(request?.url, 'https://api.resend.com/emails');
  assert.equal(request?.init?.headers && (request.init.headers as Record<string, string>).Authorization, 'Bearer re_test');
  assert.deepEqual(JSON.parse(String(request?.init?.body)), {
    from: 'onboarding@resend.dev', to: ['test@example.com'], subject: 'Follow up', text: 'Job details',
  });
});

test('reminder dispatch and delivery: due, stale, retry and sent once', async () => {
  const db = new PGlite();
  try {
    await db.exec(await readFile(new URL('../migrations/001_linkedin_capture.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../migrations/002_email_reminders.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../migrations/004_reminder_attempts.sql', import.meta.url), 'utf8'));
    await db.query("INSERT INTO users (email,password) VALUES ('test@example.com','hash')");
    await db.query("INSERT INTO \"jobListings\" (url,title) VALUES ('https://www.linkedin.com/jobs/view/123/','Engineer')");
    await db.query(`INSERT INTO applications ("userId","jobListingId",snapshot,"reminderAt")
      VALUES (1,1,$1,NOW()-INTERVAL '1 minute')`, [JSON.stringify({title:'Engineer',company:'Example',url:'https://www.linkedin.com/jobs/view/123/'})]);
    const connection = { query: (sql: string, values?: unknown[]) => db.query(sql, values), release() {} };
    const pool = { ...connection, connect: async () => connection } as unknown as Pool;
    const messages: ReminderMessage[] = [];
    const cron = await readFile(new URL('../ops/supabase-reminders.sql', import.meta.url), 'utf8');
    const due = cron.split('$job$')[1]!.split('where exists')[1]!;
    const wake = async () => (await db.query('select 1 where exists ' + due)).rows.length;
    assert.equal(await wake(), 1);
    await assert.rejects(dispatchDueReminders(pool, async () => { throw new Error('RabbitMQ unavailable'); }));
    assert.equal((await db.query<{ reminderDispatchedAt: Date | null }>('SELECT "reminderDispatchedAt" FROM applications')).rows[0]?.reminderDispatchedAt, null);
    assert.equal(await dispatchDueReminders(pool, async (value) => { messages.push(value); }), 1);
    assert.equal(await dispatchDueReminders(pool, async (value) => { messages.push(value); }), 0);
    assert.equal(await wake(), 0);
    const emails: ReminderEmail[] = [];
    await assert.rejects(deliverReminder(pool, messages[0]!, async () => { throw new Error('SMTP unavailable'); }));
    const repo = createRepository(pool);
    assert.equal((await repo.reminders(1)).reminders[0].state, 'failed');
    assert.deepEqual((await repo.reminders(2)).history, []);
    assert.equal((await db.query<{ reminderSent: boolean }>('SELECT "reminderSent" FROM applications')).rows[0]?.reminderSent, false);
    assert.equal(await deliverReminder(pool, messages[0]!, async (email) => { emails.push(email); }), true);
    assert.equal(emails.length, 1);
    assert.equal(await wake(), 0);
    assert.equal(emails[0]?.to, 'test@example.com');
    const report = await repo.reminders(1);
    assert.equal(report.reminders[0].state, 'sent');
    assert.deepEqual(report.history.map(item => item.sent), [true, false]);
    assert.equal(await repo.snooze(1, 1, messages[0]!.version, 1), undefined);
    assert.match(emails[0]!.subject, /Engineer/);
    assert.match(emails[0]!.text, /https:\/\/www.linkedin.com\/jobs\/view\/123\//);
    assert.equal(await deliverReminder(pool, messages[0]!, async (email) => { emails.push(email); }), false);
    assert.equal(emails.length, 1);
    await db.query('UPDATE applications SET "reminderAt"=NOW()-INTERVAL \'1 minute\', "reminderSent"=FALSE, "reminderVersion"="reminderVersion"+1, "reminderDispatchedAt"=NULL');
    assert.equal(await deliverReminder(pool, messages[0]!, async (email) => { emails.push(email); }), false);
    assert.equal(await dispatchDueReminders(pool, async (value) => { messages.push(value); }), 1);
    const delayed = await repo.snooze(1, 1, messages[1]!.version, 1);
    assert.ok(new Date(delayed.reminderAt).getTime() > Date.now() + 3500000);
    assert.equal((await repo.reminders(1)).reminders[0].state, 'scheduled');
    assert.equal(await wake(), 0);
    assert.equal(await deliverReminder(pool, messages[1]!, async (email) => { emails.push(email); }), false);
    assert.equal(emails.length, 1);
  } finally { await db.close(); }
});
