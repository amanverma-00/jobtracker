import express from "express";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, mkdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { chromium } from "playwright-core";
import { createApp } from "../src/app.js";
import { createRepository } from "../src/repository.js";
import type { Pool } from "pg";

test("web dashboard with isolated accounts and real HTTP routes", async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(await readFile("migrations/001_linkedin_capture.sql", "utf8"));
  await db.exec(await readFile("migrations/002_email_reminders.sql", "utf8"));
  const client = {
    query: (sql: string, args?: unknown[]) => db.query(sql, args),
    release() {},
  };
  const repo = createRepository({
    ...client,
    connect: async () => client,
  } as unknown as Pool);
  const server = express()
    .use(express.static("../client/dist"))
    .use(createApp(repo))
    .listen(0, "127.0.0.1");
  t.after(() => {
    server.close();
  });
  await new Promise((resolve) => server.once("listening", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({
    executablePath:
      process.env.BROWSER_PATH ||
      "C:/Program Files/Google/Chrome/Application/chrome.exe",
  });
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport: { width: 1366, height: 860 },
  });
  page.setDefaultTimeout(8000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") console.log(msg.text());
  });
  const root = "../.impeccable/review/";
  await mkdir(root, { recursive: true });
  const shot = async (name: string) => {
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({
      path: root + name + ".png",
      animations: "disabled",
    });
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
  };
  await page.goto("http://127.0.0.1:" + address.port + "/");
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await page.locator("#email").waitFor();
  await shot("desktop");
  await page.setViewportSize({ width: 375, height: 812 });
  await shot("mobile");
  await page.setViewportSize({ width: 1366, height: 860 });
  await button("Create an account").click();
  await page.locator("#email").fill("mira@example.com");
  await page.locator("#password").fill("dashboard-test-password");
  await button("Create account").click();
  await page.locator(".empty-state").waitFor();
  await button("Set up the extension").click();
  await page.getByText("Download extension").waitFor();
  await page.keyboard.press("Escape");
  const companies = [
    "Dovetail",
    "Canva",
    "Linear",
    "Stripe",
    "Notion",
    "Figma",
  ];
  const roles = [
    "Platform Engineer",
    "Product Designer",
    "Frontend Developer",
    "Software Engineer",
    "Design Engineer",
    "Product Manager",
  ];
  for (let i = 0; i < 23; i++) {
    const id = String(500 + i);
    const result = await repo.saveApplication(1, {
      title: roles[i % 6]!,
      company: companies[i % 6]!,
      location: i % 2 ? "Remote" : "Bengaluru, India",
      description:
        "Work with product designers and engineers to build a collaborative workspace.",
      salaryText: "INR 24 LPA",
      details: "Full time",
      capturedAt: new Date().toISOString(),
      warnings: [],
      externalId: id,
      url: "https://www.linkedin.com/jobs/view/" + id + "/",
      extractionMethod: "linkedin-dom",
      status: i % 2 ? "saved" : "applied",
    });
    if (i % 5 === 0)
      await repo.updateApplication(1, result.application.id, {
        status: "interviewing",
      });
  }
  await button("Refresh").click();
  await page.locator(".job-row").first().waitFor();
  await shot("jobs");
  await button("Next page").click();
  await page.getByText("2 / 2").waitFor();
  await button("Previous page").click();
  await page.getByText("1 / 2").waitFor();
  await db.query(`UPDATE applications SET snapshot=jsonb_set(snapshot, '{description}', to_jsonb($1::text)) WHERE snapshot->>'company'='Notion'`, [
    'LinkedIn profile tips\nAbout the job\nBuild reliable services with product designers and engineers. Use TypeScript and PostgreSQL to ship dependable features.\nSet alert for similar jobs\nMore jobs',
  ]);
  await page.getByRole("searchbox").fill("Notion");
  await page.getByText(/of 4 applications/).waitFor();
  await page.locator(".job-row").first().click();
  await page.getByText("LinkedIn profile tips").waitFor();
  await button("Remove page clutter").click();
  await page.getByText("Page clutter removed from the description.").waitFor();
  assert.equal(await page.getByText("LinkedIn profile tips").count(), 0);
  assert.match(await page.locator(".description").textContent() || "", /Build reliable services/);
  await page.locator("#job-status").selectOption("offer");
  await page.locator("#job-notes").fill("Ask about the start date");
  await button("Save changes").click();
  await page.getByText("Changes saved.").waitFor();
  const reminderTime = new Date(Date.now() + 3_600_000);
  const localTime = new Date(reminderTime.getTime() - reminderTime.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  await page.locator('#job-reminder').fill(localTime);
  await button('Save changes').click();
  await page.getByText('Changes saved.').waitFor();
  assert.match(await page.locator('.reminder-current').textContent() || '', /Scheduled for/);
  await shot("details");
  await page.keyboard.press("Escape");
  await page.reload();
  await page.locator(".job-row").first().click();
  await page.locator("#job-notes").waitFor();
  assert.equal(
    await page.locator("#job-notes").inputValue(),
    "Ask about the start date",
  );
  assert.equal(await page.locator("#job-status").inputValue(), "offer");
  assert.equal(await page.locator('#job-reminder').inputValue(), localTime);
  await button('Cancel reminder').click();
  await button('Save changes').click();
  await page.getByText('Changes saved.').waitFor();
  assert.equal(await page.locator('.reminder-current').count(), 0);
  assert.equal(await page.locator(".history li").count(), 2);
  await page.keyboard.press("Escape");
  await button("Overview").click();
  await page.getByText("Momentum").waitFor();
  await page.getByText("Response rate").waitFor();
  await page.getByText("Applications added").waitFor();
  await page.locator(".distribution-row").nth(3).click();
  await page.locator(".job-row").first().waitFor();
  assert.equal(await page.locator(".job-row").count(), 1);
  await page.setViewportSize({ width: 375, height: 812 });
  await shot("jobs-mobile");
  await page.locator(".mobile-filter").selectOption("rejected");
  await page.locator(".empty-state").waitFor();
  await button("Show all applications").click();
  await page.locator(".job-row").first().waitFor();
  await button("Open navigation").click();
  await button("Sign out").click();
  await page.locator("#email").waitFor();
  assert.equal(await repo.application(2, 23), null);
  assert.equal(await repo.updateApplication(2, 23, { notes: "other" }), null);
  assert.deepEqual(errors, []);
});
