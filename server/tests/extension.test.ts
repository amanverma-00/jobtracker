import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, cp, mkdir, mkdtemp } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { PGlite } from '@electric-sql/pglite';
import type { Pool } from 'pg';
import { createApp } from '../src/app.js';
import { createRepository } from '../src/repository.js';

test('installed extension: register, capture, retain draft, save, duplicate and logout', async (t) => {
  const database = new PGlite();
  await database.exec(await readFile(new URL('../migrations/001_linkedin_capture.sql', import.meta.url), 'utf8'));
  const client = { query: (sql: string, values?: unknown[]) => database.query(sql, values), release() {} };
  const repository = createRepository({ ...client, connect: async () => client } as unknown as Pool);
  const server = createApp(repository).listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  t.after(async () => { await new Promise<void>((resolve) => server.close(() => resolve())); await database.close(); });
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const api = `http://localhost:${address.port}`;
  await mkdir('.cache/qa', { recursive: true });
  const directory = await mkdtemp(path.resolve('.cache/qa/extension-'));
  const extensionPath = path.join(directory, 'extension');
  await cp(path.resolve('../extension'), extensionPath, { recursive: true });
  const background = await readFile(path.join(extensionPath, 'background.js'), 'utf8');
  await writeFile(path.join(extensionPath, 'background.js'), background);
  const extensionConfig = await readFile(path.join(extensionPath, 'config.js'), 'utf8');
  await writeFile(path.join(extensionPath, 'config.js'), extensionConfig.replace('http://localhost:8080', api));
  const manifest = JSON.parse(await readFile(path.join(extensionPath, 'manifest.json'), 'utf8'));
  // Keep the shipped LinkedIn permission. Only the test API port differs.
  manifest.host_permissions = manifest.host_permissions.map((host: string) => host === 'http://localhost:8080/*' ? `${api}/*` : host);
  assert.ok(manifest.host_permissions.includes('https://www.linkedin.com/*'));
  await writeFile(path.join(extensionPath, 'manifest.json'), JSON.stringify(manifest));
  const context = await chromium.launchPersistentContext(path.join(directory, 'profile'), {
    executablePath: process.env.EXTENSION_BROWSER_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    headless: true, viewport: { width: 420, height: 900 },
    args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`],
  });
  t.after(() => context.close());
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const extensionId = new URL(worker.url()).host;
  let popup = await context.newPage();
  const errors: string[] = [];
  popup.on('pageerror', (error) => errors.push(error.message));
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  assert.equal(await popup.locator('.source').textContent(), 'LinkedIn · v0.1.3');
  await popup.locator('#email').fill('browser@example.com');
  await popup.locator('#password').fill('browser-test-password');
  await popup.getByRole('button', { name: 'Create account' }).click();
  await popup.locator('#workspace').waitFor({ state: 'visible' });
  await popup.locator('#capture:enabled').waitFor();
  const jobPage = await context.newPage();
  await jobPage.route('**/*', (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `
    <main class="job-view-layout"><h1 class="job-details-jobs-unified-top-card__job-title"><a href="https://www.linkedin.com/jobs/view/123/">Senior backend engineer</a></h1>
    <div class="job-details-jobs-unified-top-card__company-name">Example company</div>
    <div class="salary-main-rail__compensation-value">₹12–18 LPA</div>
    <div id="job-details">LinkedIn profile tips<br>About the job<br>Build services that make job searching easier. Work with a small team to design reliable APIs, test changes, and maintain a great experience for applicants. Experience with TypeScript and PostgreSQL is helpful.<br>Set alert for similar jobs<br>More jobs</div></main>` }));
  await jobPage.goto('https://www.linkedin.com/jobs/view/123/');
  await jobPage.bringToFront();
  await popup.evaluate(() => (document.querySelector('#capture') as HTMLButtonElement).click());
  await popup.locator('#job-form').waitFor({ state: 'visible' });
  assert.equal(await popup.locator('#job-link').textContent(), 'linkedin.com/jobs/view/123/');
  assert.equal(await popup.evaluate(async () => (await (globalThis as any).chrome.storage.local.get('draft')).draft.captureReport.extensionVersion), '0.1.3');
  assert.equal(await popup.locator('[name="title"], [name="company"], [name="description"], [name="salaryText"]').count(), 0);
  await popup.locator('[name="notes"]').fill('Ask about the team');
  await popup.locator('[name="status"]').selectOption('applied');
  await popup.screenshot({ path: '.cache/qa/capture-popup.png', fullPage: true });
  // Drain queued draft writes before closing the popup tab.
  await popup.evaluate(() => (globalThis as any).chrome.runtime.sendMessage({ type: 'STATE' }));
  await popup.close();
  popup = await context.newPage();
  popup.on('pageerror', (error) => errors.push(error.message));
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  await popup.locator('#job-form').waitFor({ state: 'visible' });
  assert.equal(await popup.locator('[name="notes"]').inputValue(), 'Ask about the team');
  assert.equal(await popup.locator('[name="status"]').inputValue(), 'applied');
  await popup.getByRole('button', { name: 'Save job' }).click();
  await popup.getByText('Saved to your tracker.', { exact: true }).waitFor();
  const saved = (await database.query<any>('SELECT status, notes, snapshot FROM applications')).rows[0];
  assert.equal(saved.snapshot.title, 'Senior backend engineer');
  assert.equal(saved.snapshot.salaryText, '₹12–18 LPA');
  assert.equal(saved.status, 'applied');
  assert.equal(saved.notes, 'Ask about the team');
  assert.match(saved.snapshot.description, /^Build services that make job searching easier/);
  assert.doesNotMatch(saved.snapshot.description, /profile tips|More jobs/);
  await popup.screenshot({ path: '.cache/qa/saved-popup.png', fullPage: true });
  await popup.locator('#capture:enabled').waitFor();
  await jobPage.bringToFront();
  await popup.evaluate(() => (document.querySelector('#capture') as HTMLButtonElement).click());
  await popup.locator('#job-form').waitFor({ state: 'visible' });
  await popup.getByRole('button', { name: 'Save job' }).click();
  await popup.getByText('Already in your tracker. The original saved details were kept.', { exact: true }).waitFor();
  assert.equal((await database.query('SELECT * FROM applications')).rows.length, 1);
  await jobPage.goto('https://www.linkedin.com/jobs/view/124/');
  await jobPage.setContent('<title>QA role | LinkedIn</title><p>The listing has a layout the extractor does not recognize.</p>');
  await jobPage.bringToFront();
  await popup.evaluate(() => (document.querySelector('#capture') as HTMLButtonElement).click());
  await popup.locator('#message[data-error="true"]').waitFor();
  assert.match(await popup.locator('#message').innerText(), /Job details are not visible/);
  assert.equal(await popup.locator('#job-form').isVisible(), false);
  assert.equal((await database.query('SELECT * FROM applications')).rows.length, 1);
  await jobPage.goto('https://www.linkedin.com/jobs/view/125/');
  await jobPage.setContent('<main><h1 class="job-details-jobs-unified-top-card__job-title">Backend engineer</h1><div id="job-details">Build dependable APIs with TypeScript and PostgreSQL. Work with engineers to maintain reliable services for job seekers.</div></main>');
  await jobPage.bringToFront();
  await popup.evaluate(() => (document.querySelector('#capture') as HTMLButtonElement).click());
  await popup.locator('#message[data-error="true"]').waitFor();
  assert.match(await popup.locator('#message').innerText(), /company.*could not be captured/);
  assert.equal(await popup.locator('#job-form').isVisible(), false);
  await popup.getByRole('button', { name: 'Sign out' }).click();
  await popup.locator('#auth').waitFor({ state: 'visible' });
  assert.equal((await database.query('SELECT * FROM sessions')).rows.length, 0);
  assert.deepEqual(errors, []);
});
