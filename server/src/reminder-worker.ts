import dotenv from 'dotenv';
import { createServer } from 'node:http';
import amqp from 'amqplib';
import { z } from 'zod';
import { connectDB, pool } from './config/db.js';
import { dispatchDueReminders, deliverReminder } from './reminders.js';
import type { ReminderMessage } from './reminders.js';
import { createGmailTransport, sendGmailEmail } from './gmail.js';
import { sendResendEmail } from './resend.js';
import { gmailSender } from './gmail-api.js';

dotenv.config({ quiet: true });
const sendViaApi = gmailSender(process.env);
const config = z.object({
  RABBITMQ_URL: z.string().url().default('amqp://guest:guest@localhost:5672'),
  GMAIL_USER: z.string().email().optional(),
  GMAIL_APP_PASSWORD: z.string().min(1).optional(),
  GMAIL_FROM: z.string().email().optional(),
  RESEND_API_KEY: z.string().min(1).optional(),
  RESEND_FROM: z.string().email().optional(),
  WORKER_HEALTH_PORT: z.coerce.number().int().min(1).max(65535).default(3003),
  REMINDER_QUEUE_PREFIX: z.string().regex(/^[a-zA-Z0-9_.-]{1,80}$/).default('trackit.reminders'),
}).superRefine((value, context) => {
  const gmailReady = Boolean(value.GMAIL_USER && value.GMAIL_APP_PASSWORD);
  const resendReady = Boolean(value.RESEND_API_KEY && value.RESEND_FROM);
  if (!sendViaApi && !gmailReady && !resendReady) {
    context.addIssue({ code: 'custom', message: 'Configure Resend (RESEND_API_KEY and RESEND_FROM) or Gmail SMTP credentials.' });
  }
}).parse(process.env);
await connectDB();
const gmail = sendViaApi || config.RESEND_API_KEY || !config.GMAIL_USER || !config.GMAIL_APP_PASSWORD
  ? null
  : createGmailTransport(config.GMAIL_USER, config.GMAIL_APP_PASSWORD);
const from = config.RESEND_FROM || config.GMAIL_FROM || config.GMAIL_USER!;
const connection = await amqp.connect(config.RABBITMQ_URL);
const channel = await connection.createConfirmChannel();
const readyQueue = `${config.REMINDER_QUEUE_PREFIX}.ready`;
const retryQueue = `${config.REMINDER_QUEUE_PREFIX}.retry`;
const failedQueue = `${config.REMINDER_QUEUE_PREFIX}.failed`;
await channel.assertQueue(readyQueue, { durable: true });
await channel.assertQueue(retryQueue, { durable: true, messageTtl: 60_000, deadLetterExchange: '', deadLetterRoutingKey: readyQueue });
await channel.assertQueue(failedQueue, { durable: true });
await channel.prefetch(1);

async function publish(queue: string, message: ReminderMessage, attempts = 0) {
  channel.sendToQueue(queue, Buffer.from(JSON.stringify(message)), {
    persistent: true, contentType: 'application/json', headers: { attempts },
  });
  await channel.waitForConfirms();
}
let polling = false;
let lastPollAt = 0;
let workerReady = false;
let rabbitConnected = true;
async function poll() {
  if (polling) return;
  polling = true;
  try {
    await dispatchDueReminders(pool, (message) => publish(readyQueue, message));
    lastPollAt = Date.now();
  } catch (error) {
    console.error('Reminder dispatch failed:', error);
  } finally {
    polling = false;
  }
}
await channel.consume(readyQueue, async (raw) => {
  if (!raw) return;
  try {
    const message = JSON.parse(raw.content.toString()) as ReminderMessage;
    if (!Number.isSafeInteger(message.applicationId) || !Number.isSafeInteger(message.version))
      throw new Error('Invalid reminder message');
    await deliverReminder(pool, message, async ({ to, subject, text }) => {
      if (sendViaApi) {
        await sendViaApi({ to, subject, text });
        console.log('Gmail API accepted reminder.');
      } else if (config.RESEND_API_KEY) {
        await sendResendEmail(config.RESEND_API_KEY, from, { to, subject, text });
      } else {
        await sendGmailEmail(gmail!, from, { to, subject, text });
      }
    });
    channel.ack(raw);
  } catch (error) {
    console.error('Reminder delivery failed:', error);
    const attempts = Number(raw.properties.headers?.attempts || 0) + 1;
    try {
      channel.sendToQueue(attempts < 10 ? retryQueue : failedQueue, raw.content, {
        persistent: true, contentType: 'application/json', headers: { attempts },
      });
      await channel.waitForConfirms();
      channel.ack(raw);
    } catch (queueError) {
      console.error('Reminder retry publish failed:', queueError);
      channel.nack(raw, false, true);
    }
  }
}, { noAck: false });
workerReady = true;
const healthServer = createServer((request, response) => {
  if (request.url !== '/health') {
    response.writeHead(404).end();
    return;
  }
  const healthy = workerReady && rabbitConnected && Date.now() - lastPollAt < 90_000;
  response.writeHead(healthy ? 200 : 503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify({ status: healthy ? 'ok' : 'unavailable', lastPollAt: lastPollAt ? new Date(lastPollAt).toISOString() : null }));
});
healthServer.listen(config.WORKER_HEALTH_PORT, '0.0.0.0');
const timer = setInterval(() => { void poll(); }, 30_000);
void poll();
console.log('Trackit reminder worker running.');
let stopping = false;
connection.on('error', (error) => { rabbitConnected = false; console.error('RabbitMQ connection error:', error); });
connection.on('close', () => { rabbitConnected = false; if (!stopping) process.exit(1); });
async function shutdown() {
  if (stopping) return;
  stopping = true;
  clearInterval(timer);
  healthServer.close();
  await channel.close().catch(() => undefined);
  await connection.close().catch(() => undefined);
  await pool.end();
}
process.once('SIGINT', () => { void shutdown(); });
process.once('SIGTERM', () => { void shutdown(); });
