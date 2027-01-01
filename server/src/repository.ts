import type { Pool } from "pg";
import type { Capture } from "./validation.js";
import { databaseReady } from "./readiness.js";
import { cleanLinkedInDescription } from "./description.js";

export function createRepository(pool: Pool) {
  return {
    isReady: () => databaseReady(pool),
    async registerUser(email: string, password: string, sessionHash: string) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const user = (
          await client.query(
            "INSERT INTO users (email, password) VALUES ($1, $2) ON CONFLICT (email) DO NOTHING RETURNING id, email",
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
    async createSession(userId: number, hash: string) {
      await pool.query(
        'INSERT INTO sessions ("tokenHash", "userId", "expiresAt") VALUES ($1, $2, NOW() + INTERVAL \'7 days\')',
        [hash, userId],
      );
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
      query: { q: string; status: string; page: string; sort: string },
    ) {
      const search = `%${query.q.replace(/[\\%_]/g, "\\$&")}%`;
      const status = query.status === "all" ? "" : query.status;
      const where = `"userId"=$1 AND snapshot IS NOT NULL
        AND ($2='%%' OR snapshot->>'title' ILIKE $2 OR snapshot->>'company' ILIKE $2 OR snapshot->>'location' ILIKE $2)
        AND ($3::text='' OR status::text=$3)`;
      const order =
        query.sort === "oldest"
          ? '"createdAt" ASC, id ASC'
          : query.sort === "company"
            ? `LOWER(snapshot->>'company') ASC, id DESC`
            : '"createdAt" DESC, id DESC';
      const rows = await pool.query(
        `SELECT id, status, snapshot, notes, "createdAt", "updatedAt", "appliedDate" FROM applications WHERE ${where} ORDER BY ${order} LIMIT 20 OFFSET $4`,
        [userId, search, status, (Number(query.page) - 1) * 20],
      );
      const total = (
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
        page: Number(query.page),
        pageSize: 20,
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
          'SELECT id, status, snapshot, notes, "createdAt", "updatedAt", "appliedDate", "reminderAt", "reminderSent" FROM applications WHERE "userId"=$1 AND id=$2',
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
    async updateApplication(
      userId: number,
      id: number,
      update: { status?: string | undefined; notes?: string | undefined },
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
          notes=CASE WHEN $4::text IS NULL THEN notes ELSE $4 END,
          "appliedDate"=CASE WHEN $3::"applicationStatus"='applied' THEN COALESCE("appliedDate",NOW()) ELSE "appliedDate" END,
          "updatedAt"=NOW() WHERE "userId"=$1 AND id=$2 RETURNING id, status, notes, snapshot, "createdAt", "updatedAt", "appliedDate"`,
          [userId, id, nextStatus, update.notes ?? null],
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
        const cleaned = cleanLinkedInDescription(original);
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
      capture = { ...capture, description: cleanLinkedInDescription(capture.description), details };
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        // Shared listing data is not overwritten by another user's edits.
        await client.query(
          `INSERT INTO "jobListings" (url, title, company, location, description, "sourceWebsite", "externalId")
          VALUES ($1,$2,$3,$4,$5,'linkedin',$6) ON CONFLICT (url) DO NOTHING`,
          [
            capture.url,
            capture.title,
            capture.company,
            capture.location,
            capture.description,
            capture.externalId,
          ],
        );
        const listing = (
          await client.query('SELECT id FROM "jobListings" WHERE url=$1', [
            capture.url,
          ])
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
