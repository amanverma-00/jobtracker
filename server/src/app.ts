import express from "express";
import type { Request, Response, NextFunction } from "express";
import cors from "cors";
import {
  credentialsSchema,
  captureSchema,
  dashboardQuerySchema,
  applicationUpdateSchema,
  reminderSchema,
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
  // Local MVP guard. Use a shared rate limiter before deploying multiple instances.
  const attempts = new Map<string, { count: number; until: number }>();
  app.use("/api/auth", (req, res, next) => {
    if (
      req.method !== "POST" ||
      !["/register", "/login"].includes(
        req.path.replace(/\/$/, "").toLowerCase(),
      )
    ) {
      next();
      return;
    }
    const now = Date.now();
    for (const [key, value] of attempts)
      if (value.until < now) attempts.delete(key);
    const key = req.ip || "unknown";
    const entry = attempts.get(key) || { count: 0, until: now + 15 * 60_000 };
    if (++entry.count > 30) {
      res.setHeader(
        "Retry-After",
        String(Math.max(1, Math.ceil((entry.until - now) / 1000))),
      );
      res
        .status(429)
        .json({ error: "Too many attempts. Try again in 15 minutes." });
      return;
    }
    attempts.set(key, entry);
    next();
  });
  const dummyPassword = hashPassword(newToken());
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
      const token = newToken();
      const user =
        mode === "register"
          ? await repository.registerUser(
              email,
              await hashPassword(password),
              tokenHash(token),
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
      if (mode === "login")
        await repository.createSession(user.id, tokenHash(token));
      res
        .status(mode === "register" ? 201 : 200)
        .json({ token, email: user.email });
    });
  }
  app.use("/api", async (req, res, next) => {
    const token = req.headers.authorization?.match(
      /^Bearer ([a-f0-9]{64})$/,
    )?.[1];
    const user = token ? await repository.sessionUser(tokenHash(token)) : null;
    if (!user) {
      res
        .status(401)
        .json({ error: "Your session has expired. Sign in again." });
      return;
    }
    res.locals.userId = user.id;
    res.locals.tokenHash = tokenHash(token!);
    next();
  });
  app.post("/api/auth/logout", async (_req, res) => {
    await repository.deleteSession(res.locals.tokenHash);
    res.json({ ok: true });
  });
  app.post("/api/applications", async (req, res) => {
    if (typeof req.body?.title === "string" && isLinkedInHeading(req.body.title)) {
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
            "Provide a valid application ID, status, or notes up to 10,000 characters.",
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
            error: "The captured job is too large. Shorten the description.",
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
