import type { Pool } from 'pg';

export type ReminderMessage = { applicationId: number; version: number };
export type ReminderEmail = { to: string; subject: string; text: string };

// A short lease lets another polling pass recover a claim if the process dies before publish.
export async function dispatchDueReminders(
  pool: Pool,
  publish: (message: ReminderMessage) => Promise<void>,
  now = new Date(),
) {
  const claimed = await pool.query<{ id: number; reminderVersion: number }>(
    `UPDATE applications SET "reminderDispatchedAt"=$1
     WHERE id IN (
       SELECT id FROM applications
       WHERE "reminderAt" <= $1 AND "reminderSent" = FALSE
         AND ("reminderDispatchedAt" IS NULL OR "reminderDispatchedAt" < $1::timestamptz - INTERVAL '15 minutes')
       ORDER BY "reminderAt" LIMIT 50 FOR UPDATE SKIP LOCKED
     ) RETURNING id, "reminderVersion"`,
    [now],
  );
  for (let index = 0; index < claimed.rows.length; index++) {
    const row = claimed.rows[index]!;
    try {
      await publish({ applicationId: row.id, version: row.reminderVersion });
    } catch (error) {
      await pool.query(
        `UPDATE applications SET "reminderDispatchedAt"=NULL
         WHERE id=ANY($1::int[]) AND "reminderDispatchedAt"=$2`,
        [claimed.rows.slice(index).map((item) => item.id), now],
      );
      throw error;
    }
  }
  return claimed.rows.length;
}

export async function deliverReminder(
  pool: Pool,
  message: ReminderMessage,
  send: (email: ReminderEmail) => Promise<void>,
) {
  const client = await pool.connect();
  let committed = false;
  try {
    await client.query('BEGIN');
    const row = (await client.query<{
      email: string; snapshot: { title?: string; company?: string; url?: string };
      reminderAt: Date; status: string;
    }>(
      `SELECT u.email, a.snapshot, a."reminderAt", a.status FROM applications a
       JOIN users u ON u.id=a."userId"
       WHERE a.id=$1 AND a."reminderVersion"=$2 AND a."reminderSent"=FALSE
         AND a."reminderAt" <= NOW() FOR UPDATE OF a`,
      [message.applicationId, message.version],
    )).rows[0];
    if (!row) {
      await client.query('COMMIT');
      return false;
    }
    const title = row.snapshot?.title || 'Saved job';
    const company = row.snapshot?.company || 'the company';
    const url = row.snapshot?.url || '';
    const record = (sent: boolean) => client.query(
      'INSERT INTO "reminderAttempts" ("applicationId",version,"scheduledAt",sent) VALUES ($1,$2,$3,$4)',
      [message.applicationId, message.version, row.reminderAt, sent],
    );
    const email = {
      to: row.email,
      subject: `Trackit reminder: ${title.replace(/[\r\n]/g, ' ').slice(0, 180)}`,
      text: `Your follow-up reminder for ${title} at ${company}.\n\nApplication status: ${row.status}\n${url ? `Job listing: ${url}\n` : ''}\nOpen Trackit to update your application.`,
    };
    try {
      await send(email);
    } catch (error) {
      // Keep the failed attempt when the worker retries. Never store provider responses.
      await record(false);
      await client.query('COMMIT');
      committed = true;
      throw error;
    }
    await record(true);
    await client.query(
      'UPDATE applications SET "reminderSent"=TRUE, "updatedAt"=NOW() WHERE id=$1 AND "reminderVersion"=$2',
      [message.applicationId, message.version],
    );
    await client.query('COMMIT');
    return true;
  } catch (error) {
    if (!committed) await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
