import { z } from "zod";

export const credentialsSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(12).max(128),
});
const optionalText = (max: number) => z.string().trim().max(max).default("");
export const isLinkedInHeading = (value: string) => /^(?:set alert for similar jobs|about the job|people you can reach out to|meet the hiring team|about the company|more jobs|see more jobs like this|job search faster with premium)$/i.test(value.trim());
export const captureSchema = z
  .object({
    externalId: z.string().regex(/^\d{1,30}$/),
    url: z.string().max(2000),
    title: z.string().trim().min(1).max(500).refine((value) => !isLinkedInHeading(value)),
    company: optionalText(500),
    location: optionalText(500),
    description: optionalText(100000),
    salaryText: optionalText(1000),
    details: optionalText(5000),
    capturedAt: z.string().datetime(),
    extractionMethod: z.enum(["linkedin-dom", "linkedin-dom+jsonld"]),
    warnings: z.array(z.string().max(500)).max(20).default([]),
    notes: z.string().max(10000).default(""),
    status: z.enum(["saved", "applied"]).default("saved"),
  })
  .refine(
    (data) =>
      data.url === `https://www.linkedin.com/jobs/view/${data.externalId}/`,
    {
      message: "The LinkedIn URL must match the captured job ID.",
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
export const applicationUpdateSchema = z
  .object({
    status: statusSchema.optional(),
    notes: z.string().max(10000).optional(),
  })
  .refine(
    (value) => value.status !== undefined || value.notes !== undefined,
    "Provide a status or notes.",
  );
export const reminderSchema = z.object({
  reminderAt: z.string().datetime({ offset: true }).nullable(),
}).strict();
export const dashboardQuerySchema = z.object({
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
