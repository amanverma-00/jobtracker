// Explicit opt-in: uses the configured PostgreSQL server, RabbitMQ and Resend test recipient.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import dotenv from 'dotenv';
import pg from 'pg';
import amqp from 'amqplib';

test('due reminder travels through RabbitMQ and Gmail SMTP', { timeout: 90000 }, async () => {
  dotenv.config({ quiet: true });
  assert.ok(process.env.DATABASE_URL && process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD);
  const schema = `trackit_reminder_test_${randomUUID().replaceAll('-', '')}`;
  const prefix = `trackit.reminder.test.${randomUUID().replaceAll('-', '')}`;
  const admin = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  let db: pg.Pool | undefined;
  let worker: ReturnType<typeof spawn> | undefined;
  let workerOutput = '';
  try {
    await admin.query(`CREATE SCHEMA "${schema}"`);
    db = new pg.Pool({ connectionString: process.env.DATABASE_URL, options: `-c search_path=${schema}` });
    await db.query(await readFile(new URL('../migrations/001_linkedin_capture.sql', import.meta.url), 'utf8'));
    await db.query(await readFile(new URL('../migrations/002_email_reminders.sql', import.meta.url), 'utf8'));
    await db.query(await readFile(new URL('../migrations/003_application_labels.sql', import.meta.url), 'utf8'));
    await db.query(await readFile(new URL('../migrations/004_reminder_attempts.sql', import.meta.url), 'utf8'));
    await db.query(await readFile(new URL('../migrations/005_duplicate_decisions.sql', import.meta.url), 'utf8'));
    await db.query(await readFile(new URL('../migrations/006_account_security.sql', import.meta.url), 'utf8'));
    await db.query(await readFile(new URL('../migrations/007_listing_identity.sql', import.meta.url), 'utf8'));
    await db.query('INSERT INTO users (email,password) VALUES ($1,\'test\')', [process.env.GMAIL_USER]);
    await db.query("INSERT INTO \"jobListings\" (url,title) VALUES ('https://www.linkedin.com/jobs/view/9876543210/','Reminder test')");
    await db.query(`INSERT INTO applications ("userId","jobListingId",snapshot,"reminderAt")
      VALUES (1,1,$1,NOW()-INTERVAL '1 minute')`,
      [JSON.stringify({ title: 'Reminder test', company: 'Trackit QA', url: 'https://www.linkedin.com/jobs/view/9876543210/' })]);
    worker = spawn(process.execPath, ['dist/reminder-worker.js'], {
      cwd: fileURLToPath(new URL('..', import.meta.url)),
      env: { ...process.env, PGOPTIONS: `-c search_path=${schema}`, REMINDER_QUEUE_PREFIX: prefix },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    worker.stdout?.on('data', (chunk) => { workerOutput += String(chunk); });
    worker.stderr?.on('data', (chunk) => { workerOutput += String(chunk); });
    let sent = false;
    for (let attempt = 0; attempt < 60; attempt++) {
      if (worker.exitCode !== null) throw new Error(`Worker stopped: ${workerOutput}`);
      sent = (await db.query<{ reminderSent: boolean }>('SELECT "reminderSent" FROM applications')).rows[0]?.reminderSent === true;
      if (sent) break;
      await delay(1000);
    }
    assert.ok(sent, `Reminder was not sent. Worker output: ${workerOutput}`);
  } finally {
    worker?.kill();
    await db?.end();
    await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin.end();
    const connection = await amqp.connect(process.env.RABBITMQ_URL || 'amqp://guest:guest@localhost:5672').catch(() => null);
    if (connection) {
      const channel = await connection.createChannel();
      for (const suffix of ['ready', 'retry', 'failed']) await channel.deleteQueue(`${prefix}.${suffix}`).catch(() => undefined);
      await channel.close();
      await connection.close();
    }
  }
});
