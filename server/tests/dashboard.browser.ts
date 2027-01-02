import express from "express";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, mkdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { chromium } from "playwright-core";
import { createApp } from "../src/app.js";
import { createRepository } from "../src/repository.js";
import { deliverReminder } from "../src/reminders.js";
import type { Pool } from "pg";

test("web dashboard with isolated accounts and real HTTP routes", async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(await readFile("migrations/001_linkedin_capture.sql", "utf8"));
  await db.exec(await readFile("migrations/002_email_reminders.sql", "utf8"));
  await db.exec(await readFile("migrations/003_application_labels.sql", "utf8"));
  await db.exec(await readFile("migrations/004_reminder_attempts.sql", "utf8"));
  await db.exec(await readFile("migrations/005_duplicate_decisions.sql", "utf8"));
  await db.exec(await readFile("migrations/006_account_security.sql", "utf8"));
  await db.exec(await readFile("migrations/007_listing_identity.sql", "utf8"));
  const client = {
    query: (sql: string, args?: unknown[]) => db.query(sql, args),
    release() {},
  };
  const pool = {
    ...client,
    connect: async () => client,
  } as unknown as Pool;
  const repo = createRepository(pool);
  const codes: string[] = [];
  const server = express()
    .use(express.static("../client/dist"))
    .use(createApp(repo, 'http://localhost:3001', async mail => { codes.push(mail.text.match(/[a-f0-9]{24}|\d{6}/)![0]); }))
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
  await button("Send signup code").click();
  await page.locator("#signup-code").waitFor();
  await page.locator("#signup-code").fill(codes[0]!);
  await button("Verify and create account").click();
  await page.locator(".empty-state").waitFor();
  assert.ok((await page.context().cookies()).some(cookie => cookie.httpOnly && cookie.sameSite === 'Strict'));
  await button("Account settings").click();
  await page.getByText("Email verified", { exact: true }).waitFor();
  await shot("account-settings");
  const backup = page.waitForEvent("download");
  await button("Download account data").click();
  assert.equal((await backup).suggestedFilename(), "trackit-account.json");
  await button("Delete account").click();
  await button("Cancel").click();
  await button("Close dialog").click();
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
  await page.locator('#job-tags').fill('Remote, Frontend, remote');
  await page.locator('#job-priority').selectOption('high');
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
  await button("Board").click();
  const offer = page.locator('[data-stage="offer"] .board-card');
  await offer.waitFor();
  assert.equal(await page.locator(".board-card").count(), 4);
  await offer.locator("button").dragTo(page.locator('[data-stage="rejected"] header'));
  const moved = page.locator('[data-stage="rejected"] .board-card');
  await moved.waitFor();
  assert.equal(await page.locator(".summary-strip strong").last().innerText(), "0");
  await moved.locator("button").click();
  await page.locator("#job-status").waitFor();
  assert.equal(await page.locator("#job-status").inputValue(), "rejected");
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 375, height: 812 });
  await moved.locator("select").selectOption("offer");
  await offer.waitFor();
  assert.equal(await page.locator(".summary-strip strong").last().innerText(), "1");
  await shot("board-mobile");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("searchbox").fill("");
  await page.locator(".board-card").nth(22).waitFor();
  assert.equal(await page.locator(".board-card").count(), 23);
  await shot("board");
  await page.reload();
  await page.locator(".job-row").first().click();
  await page.locator("#job-notes").waitFor();
  assert.equal(await page.locator('#job-tags').inputValue(), 'Remote, Frontend');
  assert.equal(await page.locator('#job-priority').inputValue(), 'high');
  assert.equal(
    await page.locator("#job-notes").inputValue(),
    "Ask about the start date",
  );
  assert.equal(await page.locator("#job-status").inputValue(), "offer");
  assert.equal(await page.locator('#job-reminder').inputValue(), localTime);
  await page.keyboard.press("Escape");
  await button("Reminders").click();
  await page.getByText("Scheduled", { exact: true }).waitFor();
  await shot("reminders");
  await page.setViewportSize({ width: 375, height: 812 });
  await page.locator(".follow-row select").selectOption("1");
  await page.getByText(/snoozed until/).waitFor();
  const delayedTime = new Date(new Date(localTime).getTime() + 3600000);
  await page.locator(`time[datetime="${delayedTime.toISOString()}"]`).waitFor();
  await shot("reminders-mobile");
  await page.locator(".follow-role").first().click();
  await page.locator("#job-reminder").waitFor();
  assert.equal(new Date(await page.locator("#job-reminder").inputValue()).getTime(), delayedTime.getTime());
  await page.setViewportSize({ width: 1440, height: 900 });
  await button('Cancel reminder').click();
  await button('Save changes').click();
  await page.getByText('Changes saved.').waitFor();
  assert.equal(await page.locator('.reminder-current').count(), 0);
  assert.equal(await page.locator(".history li").count(), 4);
  await page.keyboard.press("Escape");
  await page.getByText(/No upcoming reminders/).waitFor();
  await repo.setReminder(1, 1, new Date(Date.now() - 60000));
  const [due] = (await repo.reminders(1)).reminders;
  const message = { applicationId: due.id, version: due.version };
  await assert.rejects(deliverReminder(pool, message, async () => { throw new Error("Test failure"); }));
  await button("Refresh").click();
  await page.getByText("Last attempt failed").waitFor();
  await page.getByText("Failed", { exact: true }).waitFor();
  await deliverReminder(pool, message, async () => {});
  await button("Refresh").click();
  await page.getByText("Sent", { exact: true }).waitFor();
  assert.equal(await page.locator(".history-row").count(), 2);
  assert.equal(await page.locator(".follow-row select").count(), 0);
  await shot("reminder-history");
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
  await button("Import / export").click();
  const downloaded = page.waitForEvent("download");
  await button("Download CSV").click();
  const csv = await downloaded;
  assert.equal(csv.suggestedFilename(), "trackit-applications.csv");
  const picker = page.getByLabel("Choose CSV");
  await picker.setInputFiles(await csv.path());
  await page.getByText(/0 new · 23 duplicates/).waitFor();
  await picker.setInputFiles({ name: "jobs.csv", mimeType: "text/csv",
    buffer: Buffer.from("title,url,company\nCloud Engineer,https://in.indeed.com/viewjob?jk=1234567890abcdef&from=search,Orbit") });
  await button("Import 1 job").waitFor();
  await shot("csv-mobile");
  await button("Import 1 job").click();
  await page.getByText(/Imported 1/).waitFor();
  await button("Close dialog").click();
  await page.getByText("Cloud Engineer", { exact: true }).waitFor();
  await page.getByText("Cloud Engineer", { exact: true }).click();
  const listing = page.getByRole("link", { name: "View Indeed listing" });
  await listing.waitFor();
  assert.equal(await listing.getAttribute("href"), "https://in.indeed.com/viewjob?jk=1234567890abcdef");
  assert.equal(await button("Remove page clutter").count(), 0);
  await page.keyboard.press("Escape");
  const checks = page.locator('.selectable-job input');
  await page.getByLabel('Select this page').check();
  assert.equal(await page.locator('.selectable-job input:checked').count(), 20);
  await button('Next page').click();
  await page.getByText('2 / 2').waitFor();
  assert.equal(await page.locator('.selectable-job input:checked').count(), 0);
  await button('Previous page').click();
  await page.getByText('1 / 2').waitFor();
  await checks.nth(0).check();
  await checks.nth(1).check();
  await page.getByLabel('New status').selectOption('archived');
  await shot('bulk-mobile');
  await button('Review').click();
  await page.getByText('Move 2 jobs to Archived?').waitFor();
  await button('Cancel').click();
  assert.equal((await repo.listApplications(1)).filter(job => job.status === 'archived').length, 0);
  await button('Review').click();
  await button('Confirm changes').click();
  await page.getByText('Moved 2 jobs to Archived.').waitFor();
  await page.locator('.job-row').first().waitFor();
  const archived = (await repo.listApplications(1)).filter(job => job.status === 'archived');
  assert.equal(archived.length, 2);
  for (const job of archived) {
    const detail = await repo.application(1, job.id);
    assert.equal(detail.history[0].status, 'archived');
  }
  await page.setViewportSize({width:1440,height:900});
  await page.locator('.nav-item').filter({hasText:'Archived'}).click();
  await page.getByText('Archived applications').waitFor();
  await page.getByLabel('Select this page').check();
  await page.getByLabel('New status').selectOption('applied');
  await button('Review').click();
  await shot('bulk-review');
  await button('Confirm changes').click();
  await page.getByText('Moved 2 jobs to Applied.').waitFor();
  await page.locator('.empty-state').waitFor();
  await button("Duplicates").click();
  const firstPair = page.locator(".pair").first();
  await firstPair.waitFor();
  const firstId = await firstPair.locator("article").first().innerText();
  const otherId = await firstPair.locator("article").last().innerText();
  await firstPair.getByText("Keep both").click();
  await page.getByText(/Kept both jobs/).waitFor();
  await firstPair.waitFor();
  assert.ok(await firstPair.locator("article").first().innerText() !== firstId ||
    await firstPair.locator("article").last().innerText() !== otherId);
  await shot("duplicates");
  await firstPair.getByText("View details").first().click();
  await page.locator("#job-status").waitFor();
  await page.keyboard.press("Escape");
  await firstPair.getByText("Merge into this job").last().click();
  await button("Cancel").click();
  assert.equal((await repo.listApplications(1)).filter(job => job.status === "archived").length, 0);
  await page.setViewportSize({ width: 375, height: 812 });
  await shot("duplicates-mobile");
  await firstPair.getByText("Merge into this job").last().click();
  await shot("merge-mobile");
  await button("Confirm merge").click();
  await page.getByText(/Merged into LinkedIn/).waitFor();
  assert.equal((await repo.listApplications(1)).filter(job => job.status === "archived").length, 1);
  await button("Open navigation").click();
  await page.getByRole("button", { name: /^Applications/ }).click();
  await button("Import / export").click();
  const hosted = [
    ["Greenhouse", "https://job-boards.greenhouse.io/orbit/jobs/1234567890"],
  ] as const;
  await picker.setInputFiles({name:"hosted.csv", mimeType:"text/csv",
    buffer:Buffer.from("title,url,company\n" + hosted.map(([name,url]) => name + " tester," + url + ",Orbit").join("\n"))});
  await button("Import 1 job").click();
  await page.getByText(/Imported 1/).waitFor();
  await button("Close dialog").click();
  for (const [name,url] of hosted) {
    await page.getByText(name + " tester", {exact:true}).click();
    const link = page.getByRole("link",{ name:"View " + name + " listing" });
    await link.waitFor();
    assert.equal(await link.getAttribute("href"),url);
    await page.keyboard.press("Escape");
  }
  await button("Open navigation").click();
  await button("Sign out").click();
  await page.locator("#email").waitFor();
  assert.equal(await repo.application(2, 23), null);
  assert.equal(await repo.updateApplication(2, 23, { notes: "other" }), null);
  await button("Forgot password?").click();
  await page.locator("#email").fill("mira@example.com");
  await button("Send reset code").click();
  await page.locator("#reset-code").waitFor();
  await shot("reset-mobile");
  await page.locator("#reset-code").fill(codes[1]!);
  await page.locator("#password").fill("new-test-password");
  await button("Update password").click();
  await page.getByText(/Password updated/).waitFor();
  const enterSettings = async () => {
    await page.locator("#email").fill("mira@example.com");
    await page.locator("#password").fill("new-test-password");
    await button("Sign in").click();
    await button("Open navigation").click();
    await button("Account settings").click();
    await page.getByText("Email verified", { exact: true }).waitFor();
  };
  await enterSettings();
  await shot("account-mobile");
  await button("Sign out everywhere").click();
  await button("Confirm sign out").click();
  await page.getByText("Signed out on all devices.").waitFor();
  await enterSettings();
  await button("Delete account").click();
  assert.equal(await button("Delete permanently").isDisabled(), true);
  await page.getByLabel("Current password").fill("new-test-password");
  await page.getByLabel("Type DELETE to confirm").fill("DELETE");
  await button("Delete permanently").click();
  await page.getByText("Your Trackit account has been deleted.").waitFor();
  assert.equal(await repo.findUser("mira@example.com"), undefined);
  for (const table of ['applications','sessions','accountEvents','accountCodes','reminderAttempts','applicationStatusHistory','distinctApplications'])
    assert.equal((await db.query('SELECT 1 FROM "' + table + '" LIMIT 1')).rows.length, 0);
  assert.deepEqual(errors, []);
});
