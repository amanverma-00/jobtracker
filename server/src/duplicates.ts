import type { Pool } from "pg";
import { z } from "zod";

const selection = z.object({
  id: z.number().int().positive().max(2147483647),
  revision: z.string().min(1).max(40),
}).strict();
export const decisionSchema = z.object({
  action: z.enum(["merge", "separate"]), primary: selection, other: selection,
}).strict().refine(value => value.primary.id !== value.other.id);

type Candidate = {
  id: number; title: string; company: string; tags: string[];
  revision: string; pending: boolean;
};
const normalize = (s: string) => s.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
function key(job: Candidate) {
  const title = normalize(job.title);
  const company = normalize(job.company);
  return title && company ? JSON.stringify([title, company]) : "";
}

export function duplicateRepository(pool: Pool) {
  return {
    async duplicates(userId: number) {
      const { rows } = await pool.query<Candidate>(
        `SELECT id, "updatedAt"::text AS revision, status, priority, tags,
          "createdAt" AT TIME ZONE 'UTC' AS "createdAt",
          snapshot->>'title' AS title, snapshot->>'company' AS company,
          snapshot->>'sourceWebsite' AS "sourceWebsite",
          snapshot->>'location' AS location, snapshot->>'externalId' AS "externalId",
          ("reminderAt" IS NOT NULL AND NOT "reminderSent") AS pending
         FROM applications WHERE "userId"=$1 AND status<>'archived'
           AND snapshot->>'title' IS NOT NULL AND snapshot->>'company' IS NOT NULL ORDER BY id`, [userId]);
      const ignored = await pool.query(
        'SELECT "firstId","secondId" FROM "distinctApplications" d JOIN applications a ON a.id=d."firstId" WHERE a."userId"=$1',
        [userId]);
      const skip = new Set(ignored.rows.map(pair => pair.firstId + ":" + pair.secondId));
      const groups = new Map<string, Candidate[]>();
      const pairs: Candidate[][] = [];
      for (const job of rows) {
        const match = key(job);
        if (!match) continue;
        const group = groups.get(match) ?? [];
        for (const earlier of group) {
          if (!skip.has(earlier.id + ":" + job.id)) pairs.push([earlier, job]);
          if (pairs.length === 25) return pairs;
        }
        group.push(job);
        groups.set(match, group);
      }
      return pairs;
    },
    async decideDuplicate(userId: number, decision: z.infer<typeof decisionSchema>) {
      const { primary, other, action } = decision;
      const ids = [primary.id, other.id].sort((a,b) => a-b);
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const { rows } = await client.query<Candidate & { notes: string | null }>(
          `SELECT id, "updatedAt"::text AS revision, notes, tags,
            COALESCE(snapshot->>'title','') AS title, COALESCE(snapshot->>'company','') AS company,
            ("reminderAt" IS NOT NULL AND NOT "reminderSent") AS pending
           FROM applications WHERE "userId"=$1 AND id=ANY($2::int[]) AND status<>'archived'
           ORDER BY id FOR UPDATE`, [userId, ids]);
        const keep = rows.find(row => row.id === primary.id && row.revision === primary.revision);
        const source = rows.find(row => row.id === other.id && row.revision === other.revision);
        const conflict = async (message: string) => {
          await client.query("ROLLBACK");
          return message;
        };
        if (!keep || !source || !key(keep) || key(keep) !== key(source))
          return await conflict("These jobs changed or are unavailable. Refresh and review again.");
        const ignored = await client.query('SELECT 1 FROM "distinctApplications" WHERE "firstId"=$1 AND "secondId"=$2', ids);
        if (ignored.rowCount) return await conflict("Already marked as separate. Refresh the list.");
        if (action === "separate") {
          await client.query('INSERT INTO "distinctApplications" ("firstId","secondId") VALUES ($1,$2)', ids);
        } else {
          if (source.pending) return await conflict("Keep the job with the reminder or cancel its reminder first.");
          const tags = [...keep.tags];
          for (const tag of source.tags)
            if (!tags.some(existing => normalize(existing) === normalize(tag))) tags.push(tag);
          const notes = [...new Set([keep.notes, source.notes].filter(Boolean))].join("\n\n");
          if (tags.length > 10 || notes.length > 10000)
            return await conflict("Shorten the combined notes to 10,000 characters and tags to 10 or fewer before merging.");
          await client.query('UPDATE applications SET notes=$3,tags=$4,"updatedAt"=NOW() WHERE "userId"=$1 AND id=$2',
            [userId, keep.id, notes, tags]);
          await client.query('UPDATE applications SET status=\'archived\',"updatedAt"=NOW() WHERE "userId"=$1 AND id=$2',
            [userId, source.id]);
          await client.query('INSERT INTO "applicationStatusHistory" ("applicationId",status) VALUES ($1,\'archived\')', [source.id]);
        }
        await client.query("COMMIT");
        return null;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally { client.release(); }
    },
  };
}
