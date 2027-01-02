import { z } from "zod";

export const credentialsSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(12).max(128),
});
const optionalText = (max: number) => z.string().trim().max(max).default("");
export const isLinkedInHeading = (value: string) => /^(?:set alert for similar jobs|about the job|people you can reach out to|meet the hiring team|about the company|more jobs|see more jobs like this|job search faster with premium)$/i.test(value.trim());
export function listingIdentity(job: { sourceWebsite: string; externalId: string; url: string }) {
  return job.sourceWebsite === "naukri" || job.sourceWebsite === "wellfound"
    ? job.sourceWebsite + ":" + job.externalId : job.url;
}

export function listingLink(raw: string) {
  try {
    const link = new URL(raw);
    if (link.protocol !== "https:" || link.username || link.password || link.port || raw.length > 2000) return null;
    const path = link.pathname.replace(/\/$/, "");
    if (/^(?:boards|job-boards)(?:\.eu)?\.greenhouse\.io$/.test(link.hostname)) {
      const match = path.match(/^\/[a-z0-9_-]+\/jobs\/(\d{1,20})$/i);
      const host = link.hostname.replace(/^boards\./, "job-boards.");
      return match ? { sourceWebsite: "greenhouse" as const, externalId: match[1]!, url: "https://" + host + path } : null;
    }
    if (["wellfound.com", "www.wellfound.com"].includes(link.hostname)) {
      const id = path.match(/^\/jobs\/(\d{1,15})(?:-[a-z0-9%._~-]+)?$/i)?.[1];
      return id ? { sourceWebsite: "wellfound" as const, externalId: id, url: "https://wellfound.com" + path } : null;
    }
    if (["www.naukri.com", "naukri.com"].includes(link.hostname)) {
      const id = path.match(/^\/job-listings-[a-z0-9%._~-]+-(\d{12})$/i)?.[1];
      return id ? { sourceWebsite: "naukri" as const, externalId: id, url: "https://www.naukri.com" + path } : null;
    }
    if (!["in.indeed.com", "www.indeed.com", "indeed.com"].includes(link.hostname)) return null;
    const direct = /^\/(m\/)?viewjob\/?$/.test(link.pathname);
    if (!direct && !/^\/(jobs|q-[^/]+)\/?$/.test(link.pathname)) return null;
    const values = link.searchParams.getAll(direct ? "jk" : "vjk");
    const id = values[0]?.toLowerCase();
    if (values.length !== 1 || !id || !/^[a-f0-9]{16}$/.test(id)) return null;
    const host = link.hostname === "in.indeed.com" ? link.hostname : "www.indeed.com";
    return { externalId: id, sourceWebsite: "indeed" as const, url: "https://" + host + "/viewjob?jk=" + id };
  } catch { return null; }
}

export const captureSchema = z
  .object({
    sourceWebsite: z.enum(["linkedin", "indeed", "naukri", "wellfound", "greenhouse"]).default("linkedin"),
    externalId: z.string().min(1).max(36),
    url: z.string().max(2000),
    title: z.string().trim().min(1).max(500).refine((value) => !isLinkedInHeading(value)),
    company: optionalText(500),
    location: optionalText(500),
    description: optionalText(100000),
    salaryText: optionalText(1000),
    details: optionalText(5000),
    capturedAt: z.string().datetime(),
    extractionMethod: z.enum(["linkedin-dom", "linkedin-dom+jsonld", "indeed-dom", "naukri-dom", "wellfound-dom", "greenhouse-dom"]),
    warnings: z.array(z.string().max(500)).max(20).default([]),
    notes: z.string().max(10000).default(""),
    status: z.enum(["saved", "applied"]).default("saved"),
  })
  .refine(
    (data) => {
      if (data.sourceWebsite !== "linkedin") {
        const link = listingLink(data.url);
        return data.extractionMethod === data.sourceWebsite + "-dom" &&
          link?.sourceWebsite === data.sourceWebsite && link.externalId === data.externalId &&
          link.url === data.url && !!data.description;
      }
      return data.extractionMethod.startsWith("linkedin-") && /^\d{1,30}$/.test(data.externalId) &&
        data.url === "https://www.linkedin.com/jobs/view/" + data.externalId + "/";
    },
    {
      message: "The source, extractor, listing URL and job ID must match.",
      path: ["url"],
    },
  );
export type Capture = z.infer<typeof captureSchema>;

export const statusSchema = z.enum([
  "saved",
  "applied",
  "interviewing",
  "offer",
  "rejected",
  "archived",
]);
export const bulkStatusSchema = z.object({
  status: statusSchema,
  applications: z.array(z.object({
    id: z.number().int().positive().max(2147483647),
    status: statusSchema,
  }).strict()).min(1).max(20).refine(rows => new Set(rows.map(row => row.id)).size === rows.length),
}).strict();
export type BulkStatus = z.infer<typeof bulkStatusSchema>;

export const applicationUpdateSchema = z
  .object({
    status: statusSchema.optional(),
    notes: z.string().max(10000).optional(),
    tags: z.array(z.string().trim().min(1).max(32).regex(/^[^,\x00-\x1f]+$/))
      .max(10).transform(tags => tags.filter((tag, i) =>
        tags.findIndex(other => other.toLowerCase() === tag.toLowerCase()) === i)).optional(),
    priority: z.enum(['none', 'low', 'medium', 'high']).optional(),
  })
  .refine(
    (value) => Object.values(value).some(field => field !== undefined),
    "Provide a status or notes.",
  );
export const snoozeSchema = z.object({
  version: z.number().int().min(0).max(2147483646),
  hours: z.union([z.literal(1), z.literal(24), z.literal(168)]),
}).strict();

export const reminderSchema = z.object({
  reminderAt: z.string().datetime({ offset: true }).nullable(),
}).strict();
export const dashboardQuerySchema = z.object({
  layout: z.enum(["list", "board"]).default("list"),
  q: z.string().trim().max(200).default(""),
  status: z
    .enum([
      "all",
      "saved",
      "applied",
      "interviewing",
      "offer",
      "rejected",
      "archived",
    ])
    .default("all"),
  page: z
    .string()
    .regex(/^[1-9]\d{0,5}$/)
    .default("1"),
  sort: z.enum(["newest", "oldest", "company"]).default("newest"),
});
