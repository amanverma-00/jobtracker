import type { Pool } from 'pg';

export async function databaseReady(pool: Pool): Promise<boolean> {
  const result = await pool.query(`SELECT
    to_regclass('users') IS NOT NULL AND
    to_regclass('"jobListings"') IS NOT NULL AND
    to_regclass('applications') IS NOT NULL AND
    to_regclass('"applicationStatusHistory"') IS NOT NULL AND
    to_regclass('posting_site_id_idx') IS NOT NULL AND
    to_regclass('"distinctApplications"') IS NOT NULL AND
    to_regclass('"reminderAttempts"') IS NOT NULL AND
    to_regclass('"accountCodes"') IS NOT NULL AND
    to_regclass('"accountEvents"') IS NOT NULL AND
    to_regclass('sessions') IS NOT NULL AND
    EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=current_schema()
      AND table_name='applications' AND column_name='snapshot') AND
    EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=current_schema()
      AND table_name='applications' AND column_name='reminderVersion') AND
      (SELECT count(*) FROM information_schema.columns WHERE table_schema=current_schema()
        AND table_name='applications' AND column_name IN ('tags', 'priority')) = 2 AS ready`);
  return result.rows[0]?.ready === true;
}
