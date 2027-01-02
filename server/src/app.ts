import { randomInt } from "node:crypto";
import type { AccountMail } from "./account-mail.js";
import { z } from "zod";
import { decisionSchema } from "./duplicates.js";
import express from "express";
import { exportCsv, readCsv } from "./csv.js";
import type { Request, Response, NextFunction } from "express";
import cors from "cors";
import {
  credentialsSchema,
  captureSchema,
  dashboardQuerySchema,
  applicationUpdateSchema,
  bulkStatusSchema,
  reminderSchema,
  snoozeSchema,
  isLinkedInHeading,
} from "./validation.js";
import {
  hashPassword,
  verifyPassword,
  newToken,
  tokenHash,
} from "./security.js";
import type { Repository } from "./repository.js";
import { cleanLinkedInDescription } from "./description.js";

export function createApp(
  repository: Repository,
  webOrigin = "http://localhost:3001",
  mail?: AccountMail,
) {
  const app = express();
  app.disable("x-powered-by");
  app.use(cors({
    origin: (origin, callback) => {
      // The dashboard has one configured HTTPS origin. MV3 extension requests
      // have a chrome-extension:// origin and must also reach the API.
      if (!origin || origin === webOrigin || origin.startsWith("chrome-extension://")) {
        callback(null, true);
        return;
      }
      callback(null, false);
    },
  }));
  app.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  app.use(express.json({ limit: "1mb" }));
  app.get("/health", async (_req, res) => {
    const ready = await repository.isReady().catch(() => false);
    res
      .status(ready ? 200 : 503)
      .json({ status: ready ? "ok" : "unavailable" });
  });
  // Per-process limits. Proxy clients can share an IP, so also partition by account.
  const attempts = new Map<string, { count: number; until: number }>();
  app.use("/api", (req, res, next) => {
    const path = req.path.replace(/\/$/, "").toLowerCase();
    const recovery = ["/auth/signup-code", "/auth/forgot", "/auth/reset", "/account/send-code", "/account/verify", "/account/delete"].includes(path);
    if (req.method !== "POST" || (!recovery && !["/auth/register", "/auth/login"].includes(path))) {
      next();
      return;
    }
    const now = Date.now();
    for (const [key, value] of attempts)
      if (value.until < now) attempts.delete(key);
    const target = path.startsWith("/account/")
      ? req.headers.authorization ?? ""
      : typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
    const group = recovery ? path : "auth";
    const limits = [
      { key: "network:" + group + (req.ip || "unknown"), max: 150 },
      { key: "target:" + group + tokenHash(target), max: recovery ? 10 : 30 },
    ];
    for (const { key, max } of limits) {
      const entry = attempts.get(key) || { count: 0, until: now + 15 * 60_000 };
      if (++entry.count > max) {
        res.setHeader("Retry-After", String(Math.max(1, Math.ceil((entry.until - now) / 1000))));
        res.status(429).json({ error: "Too many attempts. Try again in 15 minutes." });
        return;
      }
      attempts.set(key, entry);
    }
    next();
  });
  const dummyPassword = hashPassword(newToken());
  const codeSchema = z.string().trim().toLowerCase().regex(/^[a-f0-9]{24}$/);
  const secure = webOrigin.startsWith("https://");
  const cookieName = secure ? "__Host-trackit" : "trackit-local";
  const cookieOptions = { httpOnly: true, secure, sameSite: "strict" as const, path: "/" };
  async function issue(target: string | number, purpose: "verify" | "reset") {
    if (!mail) return false;
    const code = newToken().slice(0, 24);
    const to = await repository.issueCode(target, purpose, tokenHash(code));
    if (!to) return false;
    const subject = purpose === "reset" ? "Reset your Trackit password" : "Verify your Trackit email";
    await mail({ to, subject, text: subject + "\n\nYour one-time code is " + code +
      "\n\nEnter it in Trackit within 15 minutes. Never share this code. If you did not request it, ignore this email." });
    return true;
  }
  app.post("/api/auth/forgot", (req, res) => {
    const email = credentialsSchema.shape.email.safeParse(req.body?.email);
    if (!mail) { res.status(503).json({ error: "Account email is unavailable." }); return; }
    res.status(202).json({ ok: true });
    if (email.success) void issue(email.data, "reset").catch(() => console.error("Recovery email failed."));
  });
  app.post("/api/auth/reset", async (req, res) => {
    const input = credentialsSchema.extend({ code: codeSchema }).safeParse(req.body);
    if (!input.success || !await repository.redeem(input.data.email, tokenHash(input.data.code), input.data.password)) {
      res.status(400).json({ error: "Check your email, code and new password. Codes expire after 15 minutes." });
      return;
    }
    res.json({ ok: true });
  });
  // Pending challenges belong to this API instance. No user or session exists yet.
  const signups = new Map<string, { digest: string; issued: number; remaining: number }>();
  app.post("/api/auth/signup-code", async (req, res) => {
    const parsed = credentialsSchema.shape.email.safeParse(req.body?.email);
    if (!parsed.success) return void res.status(400).json({ error: "Enter a valid email address." });
    if (!mail) return void res.status(503).json({ error: "Signup email is unavailable." });
    const email = parsed.data;
    if (await repository.findUser(email)) return void res.status(409).json({ error: "Account already exists. Sign in instead." });
    const now = Date.now();
    for (const [key, value] of signups)
      if (now - value.issued >= 15 * 60_000) signups.delete(key);
    const previous = signups.get(email);
    if ((previous && now - previous.issued < 60_000) || signups.size >= 5000)
      return void res.status(429).json({ error: "Wait a minute before requesting another code." });
    const code = randomInt(1_000_000).toString().padStart(6, "0");
    const challenge = { digest: tokenHash(code), issued: now, remaining: 5 };
    signups.set(email, challenge);
    try {
      await mail({ to: email, subject: "Verify your Trackit signup",
        text: "Your Trackit signup code is " + code + ". It expires in 15 minutes. Never share it. If you didn't request this, ignore this email." });
      res.json({ sent: true });
    } catch {
      if (signups.get(email) === challenge) {
        if (previous) signups.set(email, previous);
        else signups.delete(email);
      }
      res.status(503).json({ error: "Could not send your signup code. Please try again." });
    }
  });
  for (const mode of ["register", "login"] as const) {
    app.post(`/api/auth/${mode}`, async (req, res) => {
      const parsed = credentialsSchema.safeParse(req.body);
      if (!parsed.success) {
        res
          .status(400)
          .json({
            error:
              "Enter a valid email and a password between 12 and 128 characters.",
          });
        return;
      }
      const { email, password } = parsed.data;
      if (mode === "register") {
        const challenge = signups.get(email);
        const code = req.body.code;
        if (!challenge || Date.now() - challenge.issued >= 15 * 60_000 || challenge.remaining <= 0 ||
            typeof code !== "string" || !/^\d{6}$/.test(code) || tokenHash(code) !== challenge.digest) {
          if (challenge && typeof code === "string" && /^\d{6}$/.test(code)) challenge.remaining--;
          res.status(400).json({ error: "Invalid or expired signup code. Request a new code if needed." });
          return;
        }
        signups.delete(email);
      }
      const token = newToken();
      // Web requests need both independent halves. Extension sessions use only the bearer.
      const cookie = req.get("X-Trackit-Web") === "1" ? newToken() : "";
      const hash = tokenHash(token + cookie);
      const user =
        mode === "register"
          ? await repository.registerUser(
              email,
              await hashPassword(password),
              hash,
            )
          : await repository.findUser(email);
      if (mode === "register" && !user) {
        res
          .status(409)
          .json({
            error: "An account already exists for this email. Sign in instead.",
          });
        return;
      }
      if (
        mode === "login" &&
        !(await verifyPassword(
          password,
          user?.password || (await dummyPassword),
        ))
      ) {
        res.status(401).json({ error: "Email or password is incorrect." });
        return;
      }
      if (!user) {
        res.status(401).json({ error: "Email or password is incorrect." });
        return;
      }
      if (mode === "login" && !await repository.createSession(user.id, hash, user.password)) {
        res.status(401).json({ error: "Sign in again." });
        return;
      }
      if (cookie) res.cookie(cookieName, cookie, { ...cookieOptions, maxAge: 7 * 86400000 });
      res
        .status(mode === "register" ? 201 : 200)
        .json({ token, email: user.email });
    });
  }
  app.use("/api", async (req, res, next) => {
    const token = req.headers.authorization?.match(
      /^Bearer ([a-f0-9]{64})$/,
    )?.[1];
    const cookie = req.get("X-Trackit-Web") === "1"
      ? req.headers.cookie?.split(/;\s*/).find(value => value.startsWith(cookieName + "="))?.slice(cookieName.length + 1)
      : "";
    const hash = token && cookie !== undefined ? tokenHash(token + cookie) : "";
    const user = hash ? await repository.sessionUser(hash) : null;
    if (!user) {
      res
        .status(401)
        .json({ error: "Your session has expired. Sign in again." });
      return;
    }
    res.locals.userId = user.id;
    res.locals.tokenHash = hash;
    next();
  });
  app.post("/api/auth/logout", async (req, res) => {
    await repository.deleteSession(res.locals.tokenHash);
    if (req.get("X-Trackit-Web") === "1") res.clearCookie(cookieName, cookieOptions);
    res.json({ ok: true });
  });
  app.get("/api/account", async (_req, res) => {
    res.json(await repository.account(res.locals.userId));
  });
  app.post("/api/account/send-code", async (_req, res) => {
    if (!mail) { res.status(503).json({ error: "Account email is unavailable." }); return; }
    try {
      if (!await issue(res.locals.userId, "verify")) {
        res.status(429).json({ error: "Check your inbox or wait one minute before resending." });
        return;
      }
      res.json({ ok: true });
    } catch { res.status(503).json({ error: "Could not send email. Try again in a minute." }); }
  });
  app.post("/api/account/verify", async (req, res) => {
    const code = codeSchema.safeParse(req.body?.code);
    if (!code.success || !await repository.redeem(res.locals.userId, tokenHash(code.data))) {
      res.status(400).json({ error: "Invalid or expired verification code." });
      return;
    }
    res.json({ ok: true });
  });
  app.post("/api/account/logout-all", async (_req, res) => {
    await repository.revokeAll(res.locals.userId);
    res.clearCookie(cookieName, cookieOptions);
    res.json({ ok: true });
  });
  app.get("/api/account/export", async (_req, res) => {
    res.json(await repository.accountExport(res.locals.userId));
  });
  app.post("/api/account/delete", async (req, res) => {
    const parsed = z.object({ password: credentialsSchema.shape.password, confirmation: z.literal("DELETE") }).safeParse(req.body);
    if (!parsed.success || !await repository.deleteAccount(res.locals.userId, parsed.data.password)) {
      res.status(400).json({ error: "Enter your current password and type DELETE." });
      return;
    }
    res.clearCookie(cookieName, cookieOptions);
    res.json({ ok: true });
  });
  app.post("/api/applications", async (req, res) => {
    if ((req.body?.sourceWebsite || "linkedin") === "linkedin" && typeof req.body?.title === "string" && isLinkedInHeading(req.body.title)) {
      res.status(400).json({ error: "LinkedIn returned a page heading instead of the job title. Reload Trackit in chrome://extensions and capture again." });
      return;
    }
    const parsed = captureSchema.safeParse(req.body);
    if (!parsed.success) {
      res
        .status(400)
        .json({
          error: "Check the job title, URL, and field lengths before saving.",
          fields: parsed.error.issues.map((issue) => issue.path.join(".")),
        });
      return;
    }
    const result = await repository.saveApplication(
      res.locals.userId,
      parsed.data,
    );
    res.status(result.duplicate ? 200 : 201).json(result);
  });
  app.post("/api/description/clean", (req, res) => {
    if (typeof req.body?.description !== "string" || req.body.description.length > 100000) {
      res.status(400).json({ error: "Provide a description up to 100,000 characters." });
      return;
    }
    res.json({ description: cleanLinkedInDescription(req.body.description) });
  });
  app.get("/api/applications", async (_req, res) => {
    res.json({
      applications: await repository.listApplications(res.locals.userId),
    });
  });
  app.get("/api/csv/export", async (req, res) => {
    res.json({ csv: exportCsv(req.query.template === "1" ? [] : await repository.exportRows(res.locals.userId)) });
  });
  app.post("/api/csv/:action", express.text({ type: "text/csv", limit: "10mb" }), async (req, res) => {
    const action = req.params.action;
    if (action !== "preview" && action !== "import") {
      res.status(404).json({ error: "Unknown CSV action." });
      return;
    }
    let file;
    try { file = readCsv(req.body); }
    catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : "Invalid CSV." });
      return;
    }
    const userId = res.locals.userId;
    const fresh = await repository.newRows(userId, file.rows);
    const total = file.rows.length + file.duplicates;
    if (action === "preview") {
      res.json({ ready: fresh.length, skipped: total - fresh.length, invalid: file.errors.length,
        errors: file.errors.slice(0, 10), ignored: file.ignored,
        sample: fresh.slice(0, 5).map(({ title, company }) => ({ title, company })) });
      return;
    }
    if (file.errors.length) {
      res.status(400).json({ error: "Fix invalid rows before importing." });
      return;
    }
    const imported = fresh.length ? await repository.importRows(userId, fresh) : 0;
    res.json({ imported, skipped: total - imported });
  });
  app.get("/api/duplicates", async (_req, res) => {
    res.json({ pairs: await repository.duplicates(res.locals.userId) });
  });
  app.post("/api/duplicates", async (req, res) => {
    const parsed = decisionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Choose two distinct applications and a decision." });
      return;
    }
    const conflict = await repository.decideDuplicate(res.locals.userId, parsed.data);
    if (conflict) { res.status(409).json({ error: conflict }); return; }
    res.json({ ok: true });
  });
  app.get("/api/dashboard", async (req, res) => {
    const query = dashboardQuerySchema.safeParse(req.query);
    if (!query.success) {
      res
        .status(400)
        .json({ error: "Invalid search, status, page, or sort option." });
      return;
    }
    res.json(await repository.dashboard(res.locals.userId, query.data));
  });
  app.get("/api/analytics", async (_req, res) => {
    res.json(await repository.analytics(res.locals.userId));
  });
  app.get("/api/applications/:id", async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1 || id > 2147483647) {
      res.status(400).json({ error: "Invalid application ID." });
      return;
    }
    const application = await repository.application(res.locals.userId, id);
    if (!application) {
      res.status(404).json({ error: "Application not found." });
      return;
    }
    res.json({ application });
  });
  app.post("/api/applications/:id/clean-description", async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1 || id > 2147483647) {
      res.status(400).json({ error: "Invalid application ID." });
      return;
    }
    const result = await repository.cleanApplicationDescription(res.locals.userId, id);
    if (!result) { res.status(404).json({ error: "Application not found." }); return; }
    res.json({ ...result, application: await repository.application(res.locals.userId, id) });
  });
  app.get("/api/reminders", async (_req, res) => {
    res.json(await repository.reminders(res.locals.userId));
  });
  app.post("/api/applications/:id/reminder/snooze", async (req, res) => {
    const id = Number(req.params.id);
    const parsed = snoozeSchema.safeParse(req.body);
    if (!parsed.success || !Number.isInteger(id) || id < 1 || id > 2147483647) {
      res.status(400).json({ error: "Choose a valid snooze duration." });
      return;
    }
    const result = await repository.snooze(res.locals.userId, id, parsed.data.version, parsed.data.hours);
    if (!result) {
      res.status(409).json({ error: "Reminder changed or exceeds one year. Refresh and check its schedule." });
      return;
    }
    res.json(result);
  });
  app.put("/api/applications/:id/reminder", async (req, res) => {
    const id = Number(req.params.id);
    const parsed = reminderSchema.safeParse(req.body);
    const when = parsed.success && parsed.data.reminderAt ? new Date(parsed.data.reminderAt) : null;
    if (!Number.isSafeInteger(id) || id < 1 || id > 2147483647 || !parsed.success ||
      (when !== null && (when.getTime() <= Date.now() + 60_000 || when.getTime() > Date.now() + 366 * 86_400_000))) {
      res.status(400).json({ error: "Choose a reminder time at least one minute from now and within one year." });
      return;
    }
    if (!await repository.setReminder(res.locals.userId, id, when)) {
      res.status(404).json({ error: "Application not found." });
      return;
    }
    res.json({ application: await repository.application(res.locals.userId, id) });
  });
  app.patch("/api/applications/bulk-status", async (req, res) => {
    const parsed = bulkStatusSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Choose a status and up to 20 distinct applications." });
      return;
    }
    const changed = await repository.bulkStatus(res.locals.userId, parsed.data);
    if (changed === null) {
      res.status(409).json({ error: "A selected job changed or is unavailable. Nothing was updated. Refresh and select again." });
      return;
    }
    res.json({ changed });
  });
  app.patch("/api/applications/:id", async (req, res) => {
    const id = Number(req.params.id);
    const update = applicationUpdateSchema.safeParse(req.body);
    if (
      !Number.isSafeInteger(id) ||
      id < 1 ||
      id > 2147483647 ||
      !update.success
    ) {
      res
        .status(400)
        .json({
          error:
            "Check status, priority and notes. Use up to 10 tags of 32 characters each.",
        });
      return;
    }
    const application = await repository.updateApplication(
      res.locals.userId,
      id,
      update.data,
    );
    if (!application) {
      res.status(404).json({ error: "Application not found." });
      return;
    }
    res.json({
      application: await repository.application(res.locals.userId, id),
    });
  });
  app.use((_req, res) => {
    res.status(404).json({ error: "Route not found." });
  });
  app.use(
    (
      error: { status?: number; type?: string },
      _req: Request,
      res: Response,
      _next: NextFunction,
    ) => {
      if (error.status === 413) {
        res
          .status(413)
          .json({
            error: _req.path.startsWith("/api/csv/") ? "Choose a CSV up to 10 MB." : "The captured job is too large. Shorten the description.",
          });
        return;
      }
      if (error.type === "entity.parse.failed") {
        res.status(400).json({ error: "Invalid JSON request." });
        return;
      }
      console.error(
        "Request failed:",
        error instanceof Error ? error.name : "Unknown error",
      );
      res
        .status(500)
        .json({
          error:
            "Could not save or load your data. Check the server and database, then try again.",
        });
    },
  );
  return app;
}
