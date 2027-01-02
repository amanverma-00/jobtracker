import type { Pool } from "pg";
import { hashPassword, verifyPassword } from "./security.js";

export function accountRepository(pool: Pool) {
  return {
    async account(id: number) {
      const { rows } = await pool.query(
        `SELECT email,"verifiedAt","createdAt",
          (SELECT count(*)::int FROM sessions WHERE "userId"=$1 AND "expiresAt">NOW()) AS sessions,
          (SELECT coalesce(json_agg(e),'[]') FROM
            (SELECT event,"createdAt" FROM "accountEvents" WHERE "userId"=$1 ORDER BY id DESC LIMIT 10) e) AS events
         FROM users WHERE id=$1`, [id]);
      return rows[0];
    },
    async issueCode(target: string | number, purpose: "reset" | "verify", digest: string) {
      const { rows } = await pool.query(
        `WITH issued AS (
          INSERT INTO "accountCodes" ("userId",purpose,digest)
          SELECT id,$2,$3 FROM users WHERE ${purpose === "reset" ? "email=$1" : 'id=$1 AND "verifiedAt" IS NULL'}
          ON CONFLICT ("userId",purpose) DO UPDATE SET digest=excluded.digest,issued=NOW()
          WHERE "accountCodes".issued < NOW()-INTERVAL '1 minute' RETURNING "userId"
        ) SELECT email FROM users JOIN issued ON users.id=issued."userId"`, [target, purpose, digest]);
      return rows[0]?.email as string | undefined;
    },
    async redeem(target: string | number, digest: string, password?: string) {
      const reset = password !== undefined;
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const user = (await client.query(
          `SELECT id FROM users WHERE ${reset ? "email" : "id"}=$1 FOR UPDATE`, [target])).rows[0];
        const valid = user && (await client.query(
          `DELETE FROM "accountCodes" WHERE "userId"=$1 AND purpose=$2 AND digest=$3
            AND issued>NOW()-INTERVAL '15 minutes' RETURNING "userId"`,
          [user.id, reset ? "reset" : "verify", digest])).rowCount;
        if (!valid) {
          await client.query("ROLLBACK");
          return false;
        }
        if (reset) {
          await client.query('UPDATE users SET password=$2 WHERE id=$1', [user.id, await hashPassword(password)]);
          await client.query('DELETE FROM sessions WHERE "userId"=$1', [user.id]);
          await client.query('DELETE FROM "accountCodes" WHERE "userId"=$1', [user.id]);
        } else {
          await client.query('UPDATE users SET "verifiedAt"=NOW() WHERE id=$1', [user.id]);
        }
        await client.query('INSERT INTO "accountEvents" ("userId",event) VALUES ($1,$2)',
          [user.id, reset ? "Password reset" : "Email verified"]);
        await client.query("COMMIT");
        return true;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally { client.release(); }
    },
    async revokeAll(id: number) {
      await pool.query(
        `WITH revoked AS (DELETE FROM sessions WHERE "userId"=$1)
         INSERT INTO "accountEvents" ("userId",event) VALUES ($1,'Signed out everywhere')`, [id]);
    },
    async deleteAccount(id: number, password: string) {
      const user = (await pool.query('SELECT password FROM users WHERE id=$1', [id])).rows[0];
      if (!user || !await verifyPassword(password, user.password)) return false;
      return (await pool.query('DELETE FROM users WHERE id=$1 AND password=$2', [id, user.password])).rowCount === 1;
    },
    async accountExport(id: number) {
      const { rows } = await pool.query(
        `SELECT email,name,"createdAt","verifiedAt",
          (SELECT coalesce(json_agg(a),'[]') FROM (
            SELECT id,snapshot,status,notes,tags,priority,"createdAt","updatedAt","appliedDate","reminderAt","reminderSent"
            FROM applications WHERE "userId"=$1 ORDER BY id) a) AS applications,
          (SELECT coalesce(json_agg(h),'[]') FROM "applicationStatusHistory" h JOIN applications a
            ON a.id=h."applicationId" WHERE a."userId"=$1) AS history,
          (SELECT coalesce(json_agg(r),'[]') FROM "reminderAttempts" r JOIN applications a
            ON a.id=r."applicationId" WHERE a."userId"=$1) AS reminders,
          (SELECT coalesce(json_agg(d),'[]') FROM "distinctApplications" d JOIN applications a
            ON a.id=d."firstId" WHERE a."userId"=$1) AS "keptSeparate",
          (SELECT coalesce(json_agg(e),'[]') FROM "accountEvents" e WHERE e."userId"=$1) AS events
         FROM users WHERE id=$1`, [id]);
      await pool.query(`INSERT INTO "accountEvents" ("userId",event) VALUES ($1,'Account exported')`, [id]);
      return rows[0];
    },
  };
}
