import { accountMail } from './account-mail.js';
import { env } from './config/env.js';
import { connectDB, pool } from './config/db.js';
import { createApp } from './app.js';
import { createRepository } from './repository.js';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

let stopping = false;
let reminderWorker: ReturnType<typeof spawn> | undefined;
if (process.env.RUN_REMINDER_WORKER === 'true') {
  reminderWorker = spawn(process.execPath, [fileURLToPath(new URL('./reminder-worker.js', import.meta.url))], {
    stdio: 'inherit',
    env: process.env,
  });
  reminderWorker.on('exit', (code, signal) => {
    if (code !== 0 && !stopping) console.error(`Reminder worker exited (${code ?? signal}).`);
  });
}

try {
  await connectDB();
  const app = createApp(createRepository(pool), env.CORS_ORIGIN, accountMail(process.env));
  const server = app.listen(Number(env.PORT), () => {
    console.log(`Trackit API listening on port ${env.PORT}`);
  });
  server.on('error', async (error: NodeJS.ErrnoException) => {
    console.error(`Server failed to listen (${error.code || 'unknown error'}).`);
    await pool.end();
    process.exitCode = 1;
  });
  const shutdown = () => {
    if (stopping) return;
    stopping = true;
    reminderWorker?.kill('SIGTERM');
    server.close(() => { void pool.end(); });
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
} catch (error) {
  console.error(error instanceof Error && error.message.startsWith('Database schema is missing')
    ? error.message : 'Database startup check failed. Check DATABASE_URL and database availability.');
  await pool.end();
  process.exitCode = 1;
}
