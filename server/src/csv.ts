import { parse } from "csv-parse/sync";
import { stringify } from "csv-stringify/sync";
import { z } from "zod";
import { applicationUpdateSchema, statusSchema, listingLink, listingIdentity, type Capture } from "./validation.js";

const columns = ["url", "title", "company", "location", "status", "priority", "tags",
  "notes", "salary", "details", "description", "savedAt", "appliedDate"];
const aliases: Record<string, string> = {
  joburl: "url", link: "url", linkedinurl: "url", joblink: "url", jobtitle: "title",
  role: "title", position: "title", companyname: "company", applicationstatus: "status",
  salarytext: "salary", jobdetails: "details", jobdescription: "description",
  createdat: "savedAt", dateapplied: "appliedDate",
};
// Prefix spreadsheet formulas and escape literal leading apostrophes for round trips.
const risky = /^(?:'|[\t\r\n]|\s*[=+@\-＝＋＠－])/u;
const protect = (s: string) => risky.test(s) ? "'" + s : s;
const restore = (s: string) => s.startsWith("'") && risky.test(s.slice(1)) ? s.slice(1) : s;

type ExportRow = {
  snapshot: Record<string, string>; status: string; priority: string; tags: string[];
  notes: string | null; createdAt: Date; appliedDate: Date | null;
};
export function exportCsv(rows: ExportRow[]) {
  return stringify(rows.map(row => {
    const fields: Record<string, string> = {
      ...row.snapshot, status: row.status, priority: row.priority, tags: row.tags.join(", "),
      notes: row.notes ?? "", salary: row.snapshot.salaryText ?? "",
      savedAt: row.createdAt.toISOString(), appliedDate: row.appliedDate?.toISOString() ?? "",
    };
    return columns.map(key => protect(fields[key] ?? ""));
  }), { columns, header: true, bom: true, quoted: true, record_delimiter: "windows" });
}

const date = z.union([z.string().date(), z.string().datetime({ offset: true })])
  .refine(value => Number.isFinite(Date.parse(value)) && !value.startsWith("0000"))
  .transform(value => new Date(value).toISOString());
const rowSchema = z.object({
  title: z.string().trim().min(1).max(500),
  company: z.string().max(500), location: z.string().max(500),
  salaryText: z.string().max(1000), details: z.string().max(5000),
  description: z.string().max(100000), savedAt: date, appliedDate: date.nullable(),
  status: statusSchema,
});
export type ImportRow = z.infer<typeof rowSchema> & {
  sourceWebsite: Capture["sourceWebsite"];
  url: string; externalId: string; tags: string[]; priority: string; notes: string;
};

export function readCsv(text: string) {
  if (typeof text !== "string" || /[\0\ufffd]/.test(text)) throw new Error("Choose a UTF-8 CSV file.");
  let records: string[][];
  try {
    records = parse(text, { bom: true, skip_empty_lines: true, max_record_size: 600000, to: 5002 });
  } catch {
    throw new Error("Check CSV quotes and make sure every row has the same number of columns.");
  }
  const header = (records.shift() ?? []).map(field => {
    const key = field.toLowerCase().replace(/[\s_-]/g, "");
    return columns.find(name => name.toLowerCase() === key) ?? (Object.hasOwn(aliases, key) ? aliases[key]! : "");
  });
  if (!header.includes("url") || !header.includes("title")) throw new Error("Include title and url columns.");
  const known = header.filter(Boolean);
  if (new Set(known).size !== known.length) throw new Error("Remove repeated column names.");
  if (!records.length || records.length > 5000) throw new Error("Include between 1 and 5,000 jobs per file.");
  const rows: ImportRow[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();
  let duplicates = 0;
  const now = new Date().toISOString();
  records.forEach((record, index) => {
    const fields = new Map(header.map((key, i) => [key, restore(record[i]!)]));
    const get = (key: string) => fields.get(key) ?? "";
    const id = get("url").trim().match(/^(?:https?:\/\/)?(?:[a-z]{2,3}\.)?linkedin\.com\/jobs\/view\/(?:[^/?#]*-)?(\d{1,30})\/?(?:[?#].*)?$/i)?.[1];
    const listing = id ? { externalId: id, sourceWebsite: "linkedin" as const,
      url: "https://www.linkedin.com/jobs/view/" + id + "/" } : listingLink(get("url").trim());
    const status = get("status").trim().toLowerCase() || "saved";
    const savedAt = get("savedAt").trim() || now;
    const parsed = rowSchema.safeParse({
      title: get("title"), company: get("company"), location: get("location"),
      salaryText: get("salary"), details: get("details"), description: get("description"),
      savedAt, status, appliedDate: get("appliedDate").trim() || (!fields.has("appliedDate") && status === "applied" ? savedAt : null),
    });
    const update = applicationUpdateSchema.safeParse({
      priority: get("priority").trim().toLowerCase() || "none", notes: get("notes"),
      tags: get("tags").split(",").map(tag => tag.trim()).filter(Boolean),
    });
    if (!listing || !parsed.success || !update.success) {
      const issue = !listing ? "job listing URL" : (!parsed.success ? parsed.error : update.error)?.issues[0]?.path[0];
      errors.push("Row " + (index + 2) + " — invalid " + String(issue));
      return;
    }
    const identity = listingIdentity(listing);
    if (seen.has(identity)) { duplicates++; return; }
    seen.add(identity);
    rows.push({ ...parsed.data, ...listing,
      tags: update.data.tags!, priority: update.data.priority!, notes: update.data.notes! });
  });
  return { rows, errors, duplicates, ignored: header.length - known.length };
}
