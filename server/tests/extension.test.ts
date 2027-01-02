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
  await database.exec(await readFile(new URL('../migrations/006_account_security.sql', import.meta.url), 'utf8'));
  await database.exec(await readFile(new URL('../migrations/007_listing_identity.sql', import.meta.url), 'utf8'));
  const client = { query: (sql: string, values?: unknown[]) => database.query(sql, values), release() {} };
  const repository = createRepository({ ...client, connect: async () => client } as unknown as Pool);
  let otp = '';
  const server = createApp(repository, undefined, async mail => { otp = mail.text.match(/\d{6}/)![0]; }).listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  t.after(async () => { await new Promise<void>((resolve) => server.close(() => resolve())); await database.close(); });
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const api = `http://localhost:${address.port}`;
  await mkdir('.cache/qa', { recursive: true });
  const directory = await mkdtemp(path.resolve('.cache/qa/extension-'));
  const extensionPath = path.join(directory, 'extension');
  await cp(path.resolve('../extension'), extensionPath, { recursive: true });
  await writeFile(path.join(extensionPath, 'config.js'), `export const API_URL = ${JSON.stringify(api)};`);
  const manifest = JSON.parse(await readFile(path.join(extensionPath, 'manifest.json'), 'utf8'));
  // Keep the shipped LinkedIn permission. Only the test API port differs.
  assert.ok(manifest.host_permissions.includes('https://www.linkedin.com/*'));
  assert.ok(manifest.host_permissions.includes('https://in.indeed.com/*'));
  manifest.host_permissions[0] = `${api}/*`;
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
  assert.equal(await popup.locator('.source').textContent(), 'v' + manifest.version);
  await popup.locator('#email').fill('browser@example.com');
  await popup.locator('#password').fill('browser-test-password');
  await popup.getByRole('button', { name: 'Create account' }).click();
  await popup.locator('#signup-code').waitFor();
  const signupPassword = await popup.locator('#password').inputValue();
  await popup.reload();
  await popup.locator('#signup-code').fill(otp);
  await popup.locator('#password').fill(signupPassword);
  await popup.getByRole('button', { name: 'Verify and create account' }).click();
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
  assert.equal(await popup.evaluate(async () => (await (globalThis as any).chrome.storage.local.get('draft')).draft.captureReport.extensionVersion), manifest.version);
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
  await popup.reload();
  await popup.locator('#message.duplicate').waitFor();
  assert.match(await popup.locator('#message').innerText(), /Already in your tracker/);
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
  async function capturePage(url: string, html: string) {
    await jobPage.goto(url);
    await jobPage.setContent(html);
    await jobPage.bringToFront();
    const result = await popup.evaluate(() => (globalThis as any).chrome.runtime.sendMessage({ type: 'CAPTURE' }));
    return result;
  }
  const key = 'ab1234567890abcd';
  const link = 'https://in.indeed.com/viewjob?jk=' + key;
  const markup = `<main><aside>Other role ₹99,999</aside>
    <div id="jobsearch-ViewjobPaneWrapper" data-jk="${key}">
    <h1 data-testid="jobsearch-JobInfoHeader-title">API Engineer - job post</h1>
    <div data-testid="inlineHeader-companyName"><a>Orbit Labs</a> 4.5</div>
    <div data-testid="inlineHeader-companyLocation">Pune, India</div>
    <div id="salaryInfoAndJobType">₹55,000 a month<br>- Full-time</div>
    <div id="jobDetailsSection">Job details<br>Full-time<br>Day shift</div>
    <div id="jobDescriptionText">Full job description<br>Develop APIs.<br>Write tests.</div>
    <footer>Apply now</footer></div></main>`;
  const home = 'https://in.indeed.com/?vjk=9495519b08aad2d5';
  const feed = `<main><aside><h2>Jobs for you</h2><h3>Intern</h3>Cars24</aside>
    <article><header><h2>Fresher software developer</h2><div>Suavis Inc</div>
    <div>Pune, Maharashtra</div><button>Apply with Indeed</button></header>
    <section><h2>Job details</h2><div>Pay information not provided</div><div>Fresher</div></section>
    <section><h2>Full job description</h2><p>Develop Java applications.</p></section>
    <button>Report job</button></article></main>`;
  const panelJob = await capturePage(home, feed);
  assert.equal(panelJob.ok, true, panelJob.error);
  assert.equal(panelJob.data.title, 'Fresher software developer');
  assert.equal(panelJob.data.company, 'Suavis Inc');
  assert.equal(panelJob.data.location, 'Pune, Maharashtra');
  assert.equal(panelJob.data.details, 'Fresher');
  assert.equal(panelJob.data.description, 'Develop Java applications.');
  assert.equal((await capturePage(home, feed.replace('<article>', '<article data-jk="ab1234567890abcd">'))).ok, false);
  const selected = await capturePage(home, markup.replace(key, '9495519b08aad2d5')
    .replace('API Engineer', 'Fresher software developer').replace('Orbit Labs', 'Suavis Inc'));
  assert.equal(selected.ok, true, selected.error);
  assert.equal(selected.data.url, 'https://in.indeed.com/viewjob?jk=9495519b08aad2d5');
  assert.equal(selected.data.title, 'Fresher software developer');
  assert.equal(selected.data.company, 'Suavis Inc');
  assert.equal((await capturePage(home + '&vjk=' + key, markup)).ok, false);
  assert.equal((await capturePage('https://in.indeed.com/', markup)).ok, false);
  const result = await capturePage('https://in.indeed.com/jobs?q=api&vjk=' + key, markup);
  assert.equal(result.ok, true, result.error);
  const job = result.data;
  assert.equal(job.url, link);
  assert.equal(job.title, 'API Engineer');
  assert.equal(job.company, 'Orbit Labs');
  assert.equal(job.location, 'Pune, India');
  assert.equal(job.salaryText, '₹55,000 a month');
  assert.equal(job.details, 'Full-time · Day shift');
  assert.equal(job.description, 'Develop APIs.\nWrite tests.');
  await popup.reload();
  await popup.getByText('Indeed listing', {exact:true}).waitFor();
  assert.equal(await popup.locator('#job-link').getAttribute('href'), link);
  await popup.getByRole('button', { name: 'Save job' }).click();
  await popup.getByText('Saved to your tracker.', { exact: true }).waitFor();
  const savedIndeed = (await database.query<any>(`SELECT a.snapshot,j."sourceWebsite" FROM applications a
    JOIN "jobListings" j ON a."jobListingId"=j.id WHERE j.url=$1`, [link])).rows[0];
  assert.equal(savedIndeed.sourceWebsite, 'indeed');
  assert.equal(savedIndeed.snapshot.sourceWebsite, 'indeed');
  assert.equal(savedIndeed.snapshot.description, job.description);
  const direct = await capturePage(link, markup.replace('<br>- Full-time', ' - Full-time'));
  assert.equal(direct.data.salaryText, '₹55,000 a month');
  assert.equal(direct.data.details, 'Full-time · Day shift');
  const duplicate = await popup.evaluate(async data => (globalThis as any).chrome.runtime.sendMessage({type:'SAVE',job:data}), direct.data);
  assert.equal(duplicate.data.duplicate, true);
  assert.equal((await database.query('SELECT id FROM applications')).rows.length, 2);
  const sparse = await capturePage(link + '&from=search', '<main><h1>Designer</h1><div id="jobDescriptionText">Design mobile apps.</div><aside>Other Co ₹5000 Remote</aside></main>');
  assert.equal(sparse.data.title, 'Designer');
  for (const field of ['company','location','salaryText','details']) assert.equal(sparse.data[field], '');
  const metadata = await capturePage('https://www.indeed.com/viewjob?jk=' + key, `<script type="application/ld+json">
    {"@type":"JobPosting","title":"QA Analyst","description":"<p>Test software.</p><p>Report bugs.</p>",
    "hiringOrganization":{"name":"Example"},"jobLocationType":"TELECOMMUTE","employmentType":"FULL_TIME",
    "baseSalary":{"currency":"USD","value":{"value":80000,"unitText":"YEAR"}}}</script>`);
  assert.equal(metadata.data.company, 'Example');
  assert.equal(metadata.data.location, 'Remote');
  assert.equal(metadata.data.salaryText, 'USD 80000 YEAR');
  assert.equal(metadata.data.description, 'Test software.\nReport bugs.');
  assert.match((await capturePage('https://www.indeed.com/jobs?q=qa', markup)).error, /specific Indeed job/);
  assert.match((await capturePage(link, markup.replace(key,'ffffffffffffffff'))).error, /not visible/);
  const naukriUrl = 'https://www.naukri.com/job-listings-cloud-developer-orbit-pune-2-to-5-years-020127123456';
  const naukriHtml = `<main><div class="styles_jd-header__x">
    <h1 class="styles_jd-header-title__x">Cloud Developer</h1>
    <div class="styles_jd-header-comp-name__x"><a>Orbit</a> 4.4</div>
    <span class="styles_jhc__location__x">Pune</span><span class="styles_jhc__salary__x">₹12–18 Lacs PA</span>
    <span class="styles_jhc__exp__x">2-5 years</span></div>
    <div class="styles_JDC__dang-inner-html__x">Build cloud APIs.<br>Maintain services.</div>
    <div class="styles_other-details__x"><label>Employment Type:</label><span>Full Time</span></div>
    <aside>Similar jobs ₹98 Lacs PA</aside></main>`;
  const naukri = await capturePage(naukriUrl + '?src=search', naukriHtml);
  assert.equal(naukri.ok, true, naukri.error);
  assert.equal(naukri.data.url, naukriUrl);
  const state = () => popup.evaluate(() => (globalThis as any).chrome.runtime.sendMessage({ type: 'STATE' }));
  await jobPage.goto('https://www.naukri.com/job-listings-urgent-opening-for-python-fresher-mapmyindia-new-delhi-0-to-0-years-170726009852?src=simjobsjd_rt');
  assert.equal((await state()).data.draft, null);
  await jobPage.goto(naukriUrl);
  assert.equal((await state()).data.draft.externalId, '020127123456');
  assert.equal(naukri.data.title, 'Cloud Developer');
  assert.equal(naukri.data.company, 'Orbit');
  assert.equal(naukri.data.location, 'Pune');
  assert.equal(naukri.data.salaryText, '₹12–18 Lacs PA');
  assert.equal(naukri.data.details, 'Experience: 2-5 years · Employment Type: Full Time');
  assert.equal(naukri.data.description, 'Build cloud APIs.\nMaintain services.');
  await popup.reload();
  await popup.getByText('Naukri listing', { exact:true }).waitFor();
  await popup.getByRole('button', {name:'Save job'}).click();
  await popup.getByText('Saved to your tracker.', {exact:true}).waitFor();
  assert.equal((await database.query<any>('SELECT "sourceWebsite" FROM "jobListings" WHERE url=$1',[naukriUrl])).rows[0].sourceWebsite, 'naukri');
  const minimal = await capturePage(naukriUrl, '<main><h1>Tester</h1><div class="dang-inner-html">Test apps</div><aside>Other Co ₹10 Lacs</aside></main>');
  for (const field of ['salaryText','company','location','details']) assert.equal(minimal.data[field], '');
  assert.match((await capturePage('https://www.naukri.com/jobs', naukriHtml)).error, /own tab/);
  const wellfoundUrl = 'https://wellfound.com/jobs/7321987-platform-engineer';
  const skylent = await capturePage('https://wellfound.com/jobs/5376991-full-stack-product-engineer-founding-team',
    '<main><h1>Jobs</h1></main><div role="dialog"><h2 data-testid="job-title">Full-Stack Product Engineer - Founding Team</h2><div class="styles_description__abc">Build the platform.</div><p>Similar jobs</p></div>');
  assert.equal(skylent.ok, true, skylent.error);
  assert.equal(skylent.data.title, 'Full-Stack Product Engineer - Founding Team');
  assert.equal(skylent.data.description, 'Build the platform.');
  const wellfoundHtml = `<title>Platform Engineer at Delta Labs • Austin | Wellfound</title>
    <main><h1>Platform Engineer</h1><ul><li>$115k – $145k • 0.1% – 0.5%</li>
    <li>|3 years of exp</li><li>|Full Time</li></ul>
    <div>Job Location</div><div>Austin</div><dt>Remote Work Policy</dt><dd>Hybrid</dd>
    <h2>About the job</h2><h3>Your role</h3><p>Build a platform.</p><button>Apply Now</button>
    <h2>About the company</h2><p>Other jobs</p></main>`;
  const found = await capturePage(wellfoundUrl + '?ref=jobs', wellfoundHtml);
  assert.equal(found.ok, true, found.error);
  assert.equal(found.data.title, 'Platform Engineer');
  assert.equal(found.data.company, 'Delta Labs');
  assert.equal(found.data.location, 'Austin');
  assert.equal(found.data.salaryText, '$115k – $145k');
  assert.equal(found.data.details, '3 years of exp · Full Time · Remote Work Policy: Hybrid · Equity: 0.1% – 0.5%');
  assert.equal(found.data.description, 'Your role\nBuild a platform.');
  assert.equal(found.data.url, wellfoundUrl);
  await popup.reload();
  await popup.getByText('Wellfound listing', {exact:true}).waitFor();
  await popup.getByRole('button', {name:'Save job'}).click();
  await popup.getByText('Saved to your tracker.', {exact:true}).waitFor();
  assert.equal((await database.query<any>('SELECT "sourceWebsite" FROM "jobListings" WHERE url=$1',[wellfoundUrl])).rows[0].sourceWebsite,'wellfound');
  for (const data of [found.data, naukri.data]) {
    const updated = { ...data, url: data.url.replace('engineer','developer').replace('cloud-developer','cloud-role') };
    const savedAgain = await popup.evaluate(job => (globalThis as any).chrome.runtime.sendMessage({type:'SAVE',job}), updated);
    assert.equal(savedAgain.data.duplicate, true);
  }
  assert.equal((await database.query('SELECT id FROM applications')).rows.length, 4);
  const wellfoundMinimal = await capturePage(wellfoundUrl, '<main><h1>Analyst</h1><section><h2>About the job</h2><p>Study trends.</p></section><aside>$5000</aside></main>');
  for (const field of ['salaryText','company','location','details']) assert.equal(wellfoundMinimal.data[field], '');
  assert.match((await capturePage('https://wellfound.com/jobs', wellfoundHtml)).error, /individual Wellfound/);
  for (const link of [naukriUrl, wellfoundUrl]) {
    const structured = await capturePage(link, `<script type="application/ld+json">{"@graph":[{
      "@type":"JobPosting","title":"QA Engineer","hiringOrganization":{"name":"Acme"},
      "description":"<p>Write tests</p>","jobLocationType":"TELECOMMUTE","url":"${link}"}]}</script>`);
    assert.equal(structured.data.company, 'Acme');
    assert.equal(structured.data.location, 'Remote');
    assert.equal(structured.data.description, 'Write tests');
  }
  const greenhouseUrl = 'https://job-boards.greenhouse.io/orbit/jobs/1234567890';
  const searchUrl = 'https://my.greenhouse.io/jobs/search?query=full%20stack%20develoepr';
  const cards = '<main><a href="https://job-boards.greenhouse.io/other/jobs/123">Other job</a></main>';
  assert.match((await capturePage(searchUrl, cards)).error, /Select a job/);
  const coforge = '<main><aside>Senior Full Stack Developer OneSpan</aside><div><header>' +
    '<div>Full Stack Software Engineer</div><div>Coforge</div><button>Create job alert</button>' +
    '<a href="https://job-boards.greenhouse.io/coforge/jobs/98765?gh_src=test">Apply</a></header>' +
    '<span>Remote</span><span>Southeast, BR</span><div>Posted · 5 days ago</div>' +
    '<div>Your fit · Analyze my fit</div><p><b>Job Title:</b> Full Stack Software Engineer</p>' +
    '<p>Key Skills: React, JavaScript</p><p>Experience: 4 to 6 years</p><p>Location: Brazil.</p></div></main>';
  const selectedGh = await capturePage(searchUrl, coforge);
  assert.equal(selectedGh.ok, true, selectedGh.error);
  assert.equal(selectedGh.data.title, 'Full Stack Software Engineer');
  assert.equal(selectedGh.data.company, 'Coforge');
  assert.equal(selectedGh.data.location, 'Southeast, BR');
  assert.equal(selectedGh.data.details, 'Remote · Experience: 4 to 6 years');
  assert.equal(selectedGh.data.url, 'https://job-boards.greenhouse.io/coforge/jobs/98765');
  assert.match(selectedGh.data.description, /^Job Title:.*Location: Brazil\.$/s);
  assert.equal((await capturePage(searchUrl, coforge.replace('Title:</b> Full Stack', 'Title:</b> Different'))).ok, false);
  const dialog = `<div role="dialog"><h2>QA Engineer</h2><div data-testid="company-name">Orbit</div>
    <div data-testid="job-description">Test applications.</div><a href="${greenhouseUrl}?gh_src=search">Apply</a></div>`;
  const panel = await capturePage(searchUrl, cards + dialog);
  assert.equal(panel.data.url, greenhouseUrl);
  assert.equal(panel.data.description, 'Test applications.');
  const plain = await capturePage(searchUrl, cards + `<div><h3>Platform Engineer</h3>
    <a href="${greenhouseUrl}">Apply</a><h4>About the role</h4><div>Run cloud services.</div></div>`);
  assert.equal(plain.data.title, 'Platform Engineer');
  assert.equal(plain.data.description, 'Run cloud services.');
  assert.equal(plain.data.url, greenhouseUrl);
  assert.match((await capturePage(searchUrl, cards + dialog.replace(greenhouseUrl, '/apply'))).error, /matches=0/);
  assert.equal((await capturePage(searchUrl, dialog + dialog.replace('1234567890', '123'))).ok, false);
  const greenhouseHtml = `<title>Job Application for QA Engineer at Orbit</title>
    <div class="job__title"><h1>QA Engineer</h1></div>
    <div class="job__location">Mumbai</div><div class="job__department">Engineering</div>
    <div class="job__description">Write integration tests.<br>Maintain test suites.</div>
    <div class="pay-range">₹12–16 LPA</div>
    <form>First name<input value="Private applicant"><textarea>Private note</textarea></form>`;
  const gh = await capturePage(greenhouseUrl + '?gh_src=test', greenhouseHtml);
  assert.equal(gh.ok,true,gh.error);
  assert.equal(gh.data.title,'QA Engineer');
  assert.equal(gh.data.company,'Orbit');
  assert.equal(gh.data.location,'Mumbai');
  assert.equal(gh.data.details,'Engineering');
  assert.equal(gh.data.salaryText,'₹12–16 LPA');
  assert.equal(gh.data.description,'Write integration tests.\nMaintain test suites.');
  assert.equal(gh.data.url,greenhouseUrl);
  await popup.reload();
  await popup.getByText('Greenhouse listing', {exact:true}).waitFor();
  await popup.getByRole('button', {name:'Save job'}).click();
  await popup.getByText('Saved to your tracker.', {exact:true}).waitFor();
  const legacy = await capturePage(greenhouseUrl.replace('job-boards.', 'boards.'),
    '<h1 class="app-title">QA Engineer</h1><div id="content">Test code.</div><aside>$100,000</aside>');
  assert.equal(legacy.data.url,greenhouseUrl);
  for (const field of ['company','location','salaryText','details']) assert.equal(legacy.data[field],'');
  const repeat = await popup.evaluate(job => (globalThis as any).chrome.runtime.sendMessage({type:'SAVE',job}), legacy.data);
  assert.equal(repeat.data.duplicate,true);
  assert.match((await capturePage('https://job-boards.greenhouse.io/orbit',greenhouseHtml)).error,/individual Greenhouse/);
  assert.equal((await database.query('SELECT id FROM applications')).rows.length,5);
  {
    const result = await capturePage(greenhouseUrl,`<script type="application/ld+json">{"@type":"JobPosting","title":"Engineer","description":"<p>Write tests</p>","hiringOrganization":{"name":"Orbit"},"url":"${greenhouseUrl}"}</script>`);
    assert.equal(result.data.company,'Orbit');
    assert.equal(result.data.description,'Write tests');
  }
  await popup.getByRole('button', { name: 'Sign out' }).click();
  await popup.locator('#auth').waitFor({ state: 'visible' });
  assert.equal((await database.query('SELECT * FROM sessions')).rows.length, 0);
  assert.deepEqual(errors, []);
});
