import { accountRepository } from "./accounts.js";
import { duplicateRepository } from "./duplicates.js";
import type { Pool } from "pg";
import type { ImportRow } from "./csv.js";
import { listingIdentity, type BulkStatus, type Capture } from "./validation.js";
import { databaseReady } from "./readiness.js";
import { cleanLinkedInDescription } from "./description.js";

export function createRepository(pool: Pool) {
  return {
    ...accountRepository(pool),
    ...duplicateRepository(pool),
    isReady: () => databaseReady(pool),
    async exportRows(userId: number) {
      return (await pool.query(
        `SELECT snapshot,status,priority,tags,notes,"createdAt" AT TIME ZONE 'UTC' AS "createdAt",
                "appliedDate" AT TIME ZONE 'UTC' AS "appliedDate"
         FROM applications WHERE "userId"=$1 AND snapshot IS NOT NULL ORDER BY id`, [userId])).rows;
    },
    async newRows(userId: number, rows: ImportRow[]) {
      const saved = await pool.query(
        `SELECT j.url,j."sourceWebsite",j."externalId" FROM applications a JOIN "jobListings" j ON j.id=a."jobListingId"
         WHERE a."userId"=$1 AND (j.url=ANY($2::text[]) OR
          (j."sourceWebsite" IN ('naukri','wellfound') AND j."externalId"=ANY($3::text[])))`,
        [userId, rows.map(row => row.url), rows.map(row => row.externalId)]);
      const existing = new Set(saved.rows.map(listingIdentity));
      return rows.filter(row => !existing.has(listingIdentity(row)));
    },
    async importRows(userId: number, rows: ImportRow[]) {
      const client = await pool.connect();
      const payload = JSON.stringify(rows);
      try {
        await client.query("BEGIN");
        await client.query(
          `INSERT INTO "jobListings" (url,title,company,location,description,"sourceWebsite","externalId")
           SELECT x->>'url',x->>'title',x->>'company',x->>'location',x->>'description',x->>'sourceWebsite',x->>'externalId'
           FROM jsonb_array_elements($1::jsonb) x ORDER BY x->>'sourceWebsite',x->>'externalId',x->>'url' ON CONFLICT DO NOTHING`, [payload]);
        const result = await client.query(
          `WITH added AS (
            INSERT INTO applications ("userId","jobListingId",status,notes,tags,priority,"createdAt","appliedDate",snapshot)
            SELECT $1,j.id,(x->>'status')::"applicationStatus",x->>'notes',
              ARRAY(SELECT jsonb_array_elements_text(x->'tags')),x->>'priority',
              (x->>'savedAt')::timestamptz AT TIME ZONE 'UTC',
              (x->>'appliedDate')::timestamptz AT TIME ZONE 'UTC',
              (x - ARRAY['notes','tags','priority','status','savedAt','appliedDate']) ||
                jsonb_build_object('capturedAt',x->>'savedAt','warnings','[]'::jsonb,'extractionMethod','csv')
            FROM jsonb_array_elements($2::jsonb) x JOIN "jobListings" j ON j.url=x->>'url'
              OR (j."sourceWebsite" IN ('naukri','wellfound') AND j."sourceWebsite"=x->>'sourceWebsite'
                AND j."externalId"=x->>'externalId')
            ORDER BY j.id ON CONFLICT ("userId","jobListingId") DO NOTHING RETURNING id,status
          ) INSERT INTO "applicationStatusHistory" ("applicationId",status) SELECT id,status FROM added`,
          [userId, payload]);
        await client.query("COMMIT");
        return result.rowCount ?? 0;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally { client.release(); }
    },
    async registerUser(email: string, password: string, sessionHash: string) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const user = (
          await client.query(
            'INSERT INTO users (email, password, "verifiedAt") VALUES ($1, $2, NOW()) ON CONFLICT (email) DO NOTHING RETURNING id, email',
            [email, password],
          )
        ).rows[0];
        if (user)
          await client.query(
            'INSERT INTO sessions ("tokenHash", "userId", "expiresAt") VALUES ($1, $2, NOW() + INTERVAL \'7 days\')',
            [sessionHash, user.id],
          );
        await client.query("COMMIT");
        return user;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },
    async findUser(email: string) {
      return (
        await pool.query(
          "SELECT id, email, password FROM users WHERE email=$1",
          [email],
        )
      ).rows[0];
    },
    async createSession(userId: number, hash: string, passwordHash: string) {
      const result = await pool.query(
        `WITH locked AS (SELECT id FROM users WHERE id=$2 AND password=$3 FOR UPDATE),
          created AS (INSERT INTO sessions ("tokenHash","userId","expiresAt")
          SELECT $1,id,NOW()+INTERVAL '7 days' FROM locked RETURNING "userId")
         INSERT INTO "accountEvents" ("userId",event) SELECT "userId",'Signed in' FROM created`,
        [hash, userId, passwordHash],
      );
      return result.rowCount === 1;
    },
    async sessionUser(hash: string) {
      return (
        await pool.query(
          'SELECT u.id, u.email FROM sessions s JOIN users u ON u.id=s."userId" WHERE s."tokenHash"=$1 AND s."expiresAt">NOW()',
          [hash],
        )
      ).rows[0];
    },
    async deleteSession(hash: string) {
      await pool.query('DELETE FROM sessions WHERE "tokenHash"=$1', [hash]);
    },
    async listApplications(userId: number) {
      return (
        await pool.query(
          'SELECT id, status, snapshot, "createdAt" FROM applications WHERE "userId"=$1 AND snapshot IS NOT NULL ORDER BY "createdAt" DESC, id DESC LIMIT 25',
          [userId],
        )
      ).rows;
    },
    async dashboard(
      userId: number,
      query: { q: string; status: string; page: string; sort: string; layout?: string },
    ) {
      const search = `%${query.q.replace(/[\\%_]/g, "\\$&")}%`;
      const status = query.status === "all" ? "" : query.status;
      const where = `"userId"=$1 AND snapshot IS NOT NULL
        AND ($2='%%' OR snapshot->>'title' ILIKE $2 OR snapshot->>'company' ILIKE $2 OR snapshot->>'location' ILIKE $2 OR array_to_string(tags, ', ') ILIKE $2 OR (priority <> 'none' AND priority || ' priority' ILIKE $2))
        AND ($3::text='' OR status::text=$3)`;
      const order =
        query.sort === "oldest"
          ? '"createdAt" ASC, id ASC'
          : query.sort === "company"
            ? `LOWER(snapshot->>'company') ASC, id DESC`
            : '"createdAt" DESC, id DESC';
      const board = query.layout === "board";
      const rows = board ? await pool.query(
        `SELECT id, status, tags, priority, jsonb_build_object(
          'title', snapshot->>'title', 'company', snapshot->>'company',
          'location', snapshot->>'location') AS snapshot
         FROM applications WHERE ${where} AND status <> 'archived' ORDER BY ${order}`,
        [userId, search, ""],
      ) : await pool.query(
        `SELECT id, status, snapshot, tags, priority, notes, "createdAt" AT TIME ZONE 'UTC' AS "createdAt",
          "updatedAt", "appliedDate" AT TIME ZONE 'UTC' AS "appliedDate" FROM applications WHERE ${where} ORDER BY ${order} LIMIT 20 OFFSET $4`,
        [userId, search, status, (Number(query.page) - 1) * 20],
      );
      const total = board ? rows.rows.length : (
        await pool.query(
          `SELECT count(*)::int AS total FROM applications WHERE ${where}`,
          [userId, search, status],
        )
      ).rows[0].total;
      const summary = (
        await pool.query(
          'SELECT status, count(*)::int AS count FROM applications WHERE "userId"=$1 AND snapshot IS NOT NULL GROUP BY status',
          [userId],
        )
      ).rows;
      return {
        applications: rows.rows,
        total,
        page: board ? 1 : Number(query.page),
        pageSize: board ? Math.max(total, 1) : 20,
        summary,
      };
    },
    async analytics(userId: number) {
      const funnel = (await pool.query(
        'SELECT status, count(*)::int AS count FROM applications WHERE "userId"=$1 AND snapshot IS NOT NULL GROUP BY status', [userId],
      )).rows;
      const activity = (await pool.query(
        `SELECT to_char(week, 'YYYY-MM-DD') AS "weekStart", count(a.id)::int AS count
         FROM generate_series(date_trunc('week', NOW()) - INTERVAL '7 weeks', date_trunc('week', NOW()), INTERVAL '1 week') AS week
         LEFT JOIN applications a ON a."userId"=$1 AND a.snapshot IS NOT NULL AND date_trunc('week', a."createdAt")=week
         GROUP BY week ORDER BY week`, [userId],
      )).rows;
      const metrics = (await pool.query(
        `SELECT count(*)::int AS total,
          count(*) FILTER (WHERE status='applied')::int AS applied,
          count(*) FILTER (WHERE status IN ('interviewing','offer'))::int AS interviews,
          count(*) FILTER (WHERE status='offer')::int AS offers,
          count(*) FILTER (WHERE status IN ('interviewing','offer','rejected'))::int AS responses,
          count(*) FILTER (WHERE "reminderAt" IS NOT NULL AND "reminderSent"=FALSE AND "reminderAt">NOW())::int AS "upcomingReminders",
          COALESCE(ROUND(AVG(EXTRACT(EPOCH FROM ("appliedDate"-"createdAt"))/86400)::numeric, 1), 0)::float AS "averageDaysToApply"
         FROM applications WHERE "userId"=$1 AND snapshot IS NOT NULL`, [userId],
      )).rows[0];
      const applied = Number(metrics.applied || 0);
      return { funnel, activity, metrics: {
        total: Number(metrics.total || 0), applied, interviews: Number(metrics.interviews || 0), offers: Number(metrics.offers || 0),
        responseRate: applied ? Math.round((Number(metrics.responses || 0) / applied) * 100) : 0,
        offerRate: applied ? Math.round((Number(metrics.offers || 0) / applied) * 100) : 0,
        upcomingReminders: Number(metrics.upcomingReminders || 0), averageDaysToApply: Number(metrics.averageDaysToApply || 0),
      } };
    },
    async application(userId: number, id: number) {
      const application = (
        await pool.query(
          `SELECT id, status, snapshot, tags, priority, notes, "createdAt" AT TIME ZONE 'UTC' AS "createdAt",
            "updatedAt", "appliedDate" AT TIME ZONE 'UTC' AS "appliedDate", "reminderAt", "reminderSent" FROM applications WHERE "userId"=$1 AND id=$2`,
          [userId, id],
        )
      ).rows[0];
      if (!application) return null;
      const history = (
        await pool.query(
          'SELECT id, status, "changedAt" FROM "applicationStatusHistory" WHERE "applicationId"=$1 ORDER BY "changedAt" DESC, id DESC',
          [id],
        )
      ).rows;
      return { ...application, history };
    },
    async bulkStatus(userId: number, { applications, status }: BulkStatus) {
      // Lock in a consistent order. Only write if every selected row still matches the preview.
      const result = await pool.query<{ matched: number; changed: number }>(
        `WITH locked AS (
          SELECT a.id, a.status FROM applications a
          JOIN jsonb_to_recordset($2::jsonb) AS expected(id int, status text)
            ON expected.id=a.id AND expected.status=a.status::text
          WHERE a."userId"=$1 ORDER BY a.id FOR UPDATE OF a
        ), changed AS (
          UPDATE applications a SET status=$3::"applicationStatus", "updatedAt"=NOW(),
            "appliedDate"=CASE WHEN $3::"applicationStatus"='applied'
              THEN COALESCE(a."appliedDate",NOW()) ELSE a."appliedDate" END
          FROM locked WHERE a.id=locked.id AND a."userId"=$1
            AND locked.status<>$3::"applicationStatus" AND (SELECT count(*) FROM locked)=$4
          RETURNING a.id,a.status
        ), history AS (
          INSERT INTO "applicationStatusHistory" ("applicationId",status)
          SELECT id,status FROM changed RETURNING id
        )
        SELECT (SELECT count(*)::int FROM locked) AS matched, count(*)::int AS changed FROM history`,
        [userId, JSON.stringify(applications), status, applications.length],
      );
      const counts = result.rows[0]!;
      return counts.matched === applications.length ? counts.changed : null;
    },
    async updateApplication(
      userId: number,
      id: number,
      update: { tags?: string[] | undefined; priority?: string | undefined; status?: string | undefined; notes?: string | undefined },
    ) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const existing = (
          await client.query(
            'SELECT status FROM applications WHERE "userId"=$1 AND id=$2 FOR UPDATE',
            [userId, id],
          )
        ).rows[0];
        if (!existing) {
          await client.query("ROLLBACK");
          return null;
        }
        const nextStatus = update.status ?? existing.status;
        const result = await client.query(
          `UPDATE applications SET status=$3::"applicationStatus",
          tags=COALESCE($5::text[], tags), priority=COALESCE($6::text, priority),
          notes=CASE WHEN $4::text IS NULL THEN notes ELSE $4 END,
          "appliedDate"=CASE WHEN $3::"applicationStatus"='applied' THEN COALESCE("appliedDate",NOW()) ELSE "appliedDate" END,
          "updatedAt"=NOW() WHERE "userId"=$1 AND id=$2 RETURNING id, status, notes, snapshot, "createdAt", "updatedAt", "appliedDate"`,
          [userId, id, nextStatus, update.notes ?? null, update.tags ?? null, update.priority ?? null],
        );
        if (nextStatus !== existing.status)
          await client.query(
            'INSERT INTO "applicationStatusHistory" ("applicationId", status) VALUES ($1,$2)',
            [id, nextStatus],
          );
        await client.query("COMMIT");
        return result.rows[0];
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },
    async reminders(userId: number) {
      const current = await pool.query(
        `SELECT a.id, a.snapshot->>'title' AS title, a.snapshot->>'company' AS company,
          a."reminderAt", a."reminderVersion" AS version,
          CASE WHEN a."reminderSent" THEN 'sent'
            WHEN a."reminderAt" > NOW() THEN 'scheduled'
            WHEN EXISTS (SELECT 1 FROM "reminderAttempts" r WHERE r."applicationId"=a.id
              AND r.version=a."reminderVersion" AND NOT r.sent) THEN 'failed'
            WHEN a."reminderDispatchedAt" IS NOT NULL THEN 'queued'
            ELSE 'due' END AS state
         FROM applications a WHERE a."userId"=$1 AND a."reminderAt" IS NOT NULL
         ORDER BY a."reminderSent", a."reminderAt", a.id`, [userId]);
      const history = await pool.query(
        `SELECT r.id, r."applicationId", r."attemptedAt", r."scheduledAt", r.sent,
          a.snapshot->>'title' AS title, a.snapshot->>'company' AS company
         FROM "reminderAttempts" r JOIN applications a ON a.id=r."applicationId"
         WHERE a."userId"=$1 ORDER BY r.id DESC LIMIT 50`, [userId]);
      return { reminders: current.rows, history: history.rows };
    },
    async snooze(userId: number, id: number, version: number, hours: number) {
      const result = await pool.query(
        `UPDATE applications SET "reminderAt"=GREATEST("reminderAt", NOW()) + $4::int * INTERVAL '1 hour',
          "reminderVersion"="reminderVersion"+1, "reminderDispatchedAt"=NULL, "updatedAt"=NOW()
         WHERE "userId"=$1 AND id=$2 AND "reminderVersion"=$3 AND "reminderSent"=FALSE
           AND "reminderAt" IS NOT NULL
           AND "reminderAt" + $4::int * INTERVAL '1 hour' <= NOW() + INTERVAL '366 days'
         RETURNING "reminderAt"`, [userId, id, version, hours]);
      return result.rows[0];
    },
    async setReminder(userId: number, id: number, reminderAt: Date | null) {
      const result = await pool.query(
        `UPDATE applications SET "reminderAt"=$3, "reminderSent"=FALSE,
          "reminderVersion"="reminderVersion"+1, "reminderDispatchedAt"=NULL,
          "updatedAt"=NOW() WHERE "userId"=$1 AND id=$2 RETURNING id`,
        [userId, id, reminderAt],
      );
      return result.rowCount === 1;
    },
    async cleanApplicationDescription(userId: number, id: number) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const existing = (await client.query(
          'SELECT snapshot, "jobListingId" FROM applications WHERE "userId"=$1 AND id=$2 FOR UPDATE',
          [userId, id],
        )).rows[0];
        if (!existing) { await client.query("ROLLBACK"); return null; }
        const original = String(existing.snapshot?.description || "");
        const cleaned = (existing.snapshot?.sourceWebsite || "linkedin") === "linkedin" ? cleanLinkedInDescription(original) : original;
        if (cleaned !== original) {
          await client.query(
            `UPDATE applications SET snapshot=jsonb_set(snapshot, '{description}', to_jsonb($3::text)), "updatedAt"=NOW() WHERE "userId"=$1 AND id=$2`,
            [userId, id, cleaned],
          );
          await client.query(
            'UPDATE "jobListings" SET description=$2 WHERE id=$1 AND description=$3',
            [existing.jobListingId, cleaned, original],
          );
        }
        await client.query("COMMIT");
        return { changed: cleaned !== original };
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally { client.release(); }
    },
    async saveApplication(userId: number, capture: Capture) {
      const details = [...new Set(capture.details.split(/\s*[•·]\s*|\n/).map((value) => value.trim()).filter(Boolean))].join(" · ");
      if ((capture.sourceWebsite || "linkedin") === "linkedin")
        capture = { ...capture, description: cleanLinkedInDescription(capture.description), details };
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        // Shared listing data is not overwritten by another user's edits.
        await client.query(
          `INSERT INTO "jobListings" (url, title, company, location, description, "sourceWebsite", "externalId")
          VALUES ($1,$2,$3,$4,$5,$7,$6) ON CONFLICT DO NOTHING`,
          [
            capture.url,
            capture.title,
            capture.company,
            capture.location,
            capture.description,
            capture.externalId,
            capture.sourceWebsite || "linkedin",
          ],
        );
        const listing = (
          await client.query(`SELECT id FROM "jobListings" WHERE url=$1 OR
            ("sourceWebsite" IN ('naukri','wellfound') AND "sourceWebsite"=$2 AND "externalId"=$3)`,
            [capture.url, capture.sourceWebsite || "linkedin", capture.externalId])
        ).rows[0];
        const inserted = await client.query(
          `INSERT INTO applications ("userId", "jobListingId", status, "appliedDate", notes, snapshot)
          VALUES ($1,$2,$3::"applicationStatus",CASE WHEN $3::"applicationStatus"='applied' THEN NOW() ELSE NULL END,$4,$5::jsonb)
          ON CONFLICT ("userId", "jobListingId") DO NOTHING RETURNING id, status`,
          [userId, listing.id, capture.status, capture.notes, JSON.stringify(capture)],
        );
        const application =
          inserted.rows[0] ||
          (
            await client.query(
              'SELECT id, status FROM applications WHERE "userId"=$1 AND "jobListingId"=$2',
              [userId, listing.id],
            )
          ).rows[0];
        if (inserted.rows.length)
          await client.query(
            'INSERT INTO "applicationStatusHistory" ("applicationId", status) VALUES ($1,$2)',
            [application.id, application.status],
          );
        await client.query("COMMIT");
        return { application, duplicate: !inserted.rows.length };
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },
  };
}
export type Repository = ReturnType<typeof createRepository>;
