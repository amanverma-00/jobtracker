import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';
import { chromium } from 'playwright-core';

test('LinkedIn extractor in a real browser with controlled page fixtures', async (t) => {
  const candidates = [process.env.BROWSER_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/chromium', '/usr/bin/google-chrome'].filter(Boolean) as string[];
  let executablePath;
  for (const path of candidates) { try { await access(path); executablePath = path; break; } catch {} }
  assert.ok(executablePath, 'Set BROWSER_PATH to a Chrome or Edge executable for browser tests.');
  const browser = await chromium.launch({ executablePath, headless: true });
  t.after(() => browser.close());
  const source = (await readFile(new URL('../../extension/linkedin.js', import.meta.url), 'utf8')).replace('export async function', 'async function');
  const description = 'Build dependable services for job seekers. Work with a small engineering team to design, test, and maintain applications. This role requires experience with TypeScript and databases.';
  function fixture({ id = '123', title = 'Backend engineer', salary = '', hidden = '', extra = '' } = {}) {
    return `<main class="job-view-layout"><h1 class="job-details-jobs-unified-top-card__job-title"><a href="https://www.linkedin.com/jobs/view/${id}/">${title}</a></h1><div class="job-details-jobs-unified-top-card__company-name">Example company</div><div class="job-details-jobs-unified-top-card__primary-description-container"><span class="tvm__text--low-emphasis">Bengaluru, India</span></div><div class="salary-main-rail__compensation-value">${salary}</div>${hidden}<div id="job-details">${description}</div>${extra}</main>`;
  }
  async function capture(html: string, url = 'https://www.linkedin.com/jobs/view/123/', setup?: string) {
    const page = await browser.newPage();
    try {
      await page.route('**/*', (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: html }));
      await page.goto(url);
      await page.addScriptTag({ content: `${source}\nwindow.captureJob = extractLinkedInJob;` });
      if (setup) await page.evaluate(setup);
      return await page.evaluate(async () => {
        try {
          const job = await (window as any).captureJob();
          return job.captureError ? { error: job.captureError } : { job };
        }
        catch (error) { return { error: (error as Error).message }; }
      });
    } finally { await page.close(); }
  }
  await t.test('captures title, company, description and literal salary', async () => {
    const result = await capture(fixture({ salary: '₹12–18 LPA' }));
    assert.equal(result.job.title, 'Backend engineer'); assert.equal(result.job.company, 'Example company');
    assert.equal(result.job.salaryText, '₹12–18 LPA'); assert.equal(result.job.description, description);
    assert.equal(result.job.externalId, '123');
  });
  await t.test('missing salary stays blank and hidden duplicate text is ignored', async () => {
    const result = await capture(fixture({ hidden: '<div id="job-details" style="display:none">Wrong hidden description</div>' }));
    assert.equal(result.job.salaryText, ''); assert.equal(result.job.description, description);
    assert.ok(result.job.warnings.some((text: string) => text.includes('Salary')));
  });
  await t.test('search selection uses currentJobId and canonicalizes the URL', async () => {
    const result = await capture(fixture(), 'https://www.linkedin.com/jobs/search/?currentJobId=123&trackingId=abc');
    assert.equal(result.job.url, 'https://www.linkedin.com/jobs/view/123/');
  });
  await t.test('stale detail panel is rejected', async () => {
    const result = await capture(fixture({ id: '456' }), 'https://www.linkedin.com/jobs/search/?currentJobId=123');
    assert.match(result.error, /different job/);
  });
  await t.test('unverifiable search panel is rejected', async () => {
    const html = fixture().replace('<a href="https://www.linkedin.com/jobs/view/123/">Backend engineer</a>', 'Backend engineer');
    const result = await capture(html, 'https://www.linkedin.com/jobs/search/?currentJobId=123');
    assert.match(result.error, /Cannot verify/);
  });
  await t.test('switching jobs during capture is rejected', async () => {
    const result = await capture(fixture(), undefined, "setTimeout(() => history.replaceState({}, '', '/jobs/view/456/'), 100)");
    assert.match(result.error, /changed/);
  });
  await t.test('only matching structured data can replace a truncated description', async () => {
    const json = [{ '@type': 'JobPosting', url: 'https://www.linkedin.com/jobs/view/456/', description: 'Wrong job'.repeat(100) }, { '@type': 'JobPosting', url: 'https://www.linkedin.com/jobs/view/123/', description: '<p>Full description</p><p>Responsibilities and requirements.</p>' }];
    const html = fixture({ extra: `<script type="application/ld+json">${JSON.stringify(json)}</script>` }).replace(description, 'Short');
    const result = await capture(html);
    assert.match(result.job.description, /Full description/); assert.doesNotMatch(result.job.description, /Wrong job/);
    assert.equal(result.job.extractionMethod, 'linkedin-dom+jsonld');
  });
  await t.test('malformed metadata and collapsed text produce a usable draft with warnings', async () => {
    const result = await capture(fixture({ extra: '<script type="application/ld+json">invalid</script><button>Show more</button>' }));
    assert.equal(result.job.title, 'Backend engineer');
    assert.ok(result.job.warnings.some((text: string) => text.includes('collapsed')));
  });
  await t.test('captures a standalone listing after LinkedIn changes its CSS classes', async () => {
    const html = `<main><header><h1>Senior TypeScript Engineer</h1><a href="https://www.linkedin.com/company/example-labs/">Example Labs</a></header><section aria-label="About the job"><h2>About the job</h2><div>Build software for job seekers. Work with designers and engineers to ship reliable products. Write tests, review code, and improve the application experience. This role requires TypeScript and PostgreSQL.</div></section></main>`;
    const result = await capture(html);
    assert.equal(result.job.title, 'Senior TypeScript Engineer');
    assert.equal(result.job.company, 'Example Labs');
    assert.match(result.job.description, /Build software for job seekers/);
    assert.ok(result.job.captureReport.descriptionLength > 120);
  });
  await t.test('uses page metadata when the job title has no heading', async () => {
    const html = `<head><meta property="og:title" content="Platform Engineer at Example Labs | LinkedIn"></head><main><section><a href="https://www.linkedin.com/company/example-labs/">Example Labs</a><span class="job-location">Pune, Maharashtra, India</span></section><div id="job-details">${description}</div></main>`;
    const result = await capture(html);
    assert.equal(result.job.title, 'Platform Engineer');
    assert.equal(result.job.company, 'Example Labs');
    assert.equal(result.job.location, 'Pune, Maharashtra, India');
  });
  await t.test('captures salary and employment details with generic job classes', async () => {
    const html = `<head><title>Platform Engineer at Example Labs | LinkedIn</title></head><main><section><a href="https://www.linkedin.com/company/example-labs/">Example Labs</a><span class="job-location">Pune, India</span><div class="posting-salary">INR 18-24 LPA</div><div class="posting-job-insight">Full-time</div></section><div id="job-details">${description}</div></main>`;
    const result = await capture(html);
    assert.equal(result.job.title, 'Platform Engineer');
    assert.equal(result.job.salaryText, 'INR 18-24 LPA');
    assert.equal(result.job.details, 'Full-time');
  });
  await t.test('ignores About the job as a title and reads explicit details', async () => {
    const html = `<head><meta property="og:title" content="Data Engineer at Example Labs | LinkedIn"></head><main><header><a href="https://www.linkedin.com/company/example-labs/">Example Labs</a><span>Pune, India</span><span>Full-time</span><span>Remote</span></header><section><h1>About the job</h1><div id="job-details"><p>${description}</p><p>Compensation: INR 20-30 LPA</p></div></section></main>`;
    const result = await capture(html);
    assert.equal(result.job.title, 'Data Engineer');
    assert.equal(result.job.salaryText, 'Compensation: INR 20-30 LPA');
    assert.match(result.job.details, /Full-time/);
    assert.match(result.job.details, /Remote/);
  });
  await t.test('does not save a description heading as a missing job title', async () => {
    const result = await capture(`<main><h1>About the job</h1><div id="job-details">${description}</div></main>`);
    assert.equal(result.job.title, '');
    assert.ok(result.job.warnings.some((warning: string) => warning.includes('Job title was not found')));
  });
  await t.test('reads labeled job criteria and a pay range embedded in prose', async () => {
    const html = `<head><title>Data Engineer at Example Labs | LinkedIn</title></head><main><header><a href="https://www.linkedin.com/company/example-labs/">Example Labs</a></header><section><h1>About the job</h1><div id="job-details">${description} Compensation: INR 20-30 LPA.</div></section><section><h3>Employment type</h3><span>Full-time</span></section></main>`;
    const result = await capture(html);
    assert.equal(result.job.title, 'Data Engineer');
    assert.equal(result.job.salaryText, 'Compensation: INR 20-30 LPA');
    assert.match(result.job.details, /Employment type/);
    assert.match(result.job.details, /Full-time/);
  });
  await t.test('separates company from title and location in a public listing', async () => {
    const html = `<main><h1>Back End Developer | Xander Continental LLP</h1><div class="topcard__flavor--bullet">Xander Continental LLP • India (Remote)</div><div id="job-details"><p>${description}</p><p>Duration: 3 Months</p><p>Internship Type: Paid, Remote Internship</p><p>Stipend: Up to ₹10,000</p></div></main>`;
    const result = await capture(html, 'https://www.linkedin.com/jobs/view/4506718250/');
    assert.equal(result.job.title, 'Back End Developer');
    assert.equal(result.job.company, 'Xander Continental LLP');
    assert.equal(result.job.location, 'India (Remote)');
    assert.match(result.job.details, /Duration: 3 Months/);
    assert.match(result.job.details, /Internship Type: Paid, Remote Internship/);
  });
  await t.test('uses job metadata instead of a People you can reach out to heading', async () => {
    const html = `<head><meta property="og:title" content="Software Engineer at Example Labs | LinkedIn"></head><main><section><h1>People you can reach out to</h1></section><section><a href="https://www.linkedin.com/company/example-labs/">Example Labs</a><span class="job-location">Pune, India</span></section><section><h2>About the job</h2><div id="job-details">${description}</div></section></main>`;
    const result = await capture(html, 'https://www.linkedin.com/jobs/view/4506714570/');
    assert.equal(result.job.title, 'Software Engineer');
    assert.equal(result.job.captureReport.titleSource, 'page-metadata');
  });
  await t.test('leaves title blank when only an unrelated heading is available', async () => {
    const html = `<main><h1>People you can reach out to</h1><div id="job-details">${description}</div></main>`;
    const result = await capture(html);
    assert.equal(result.job.title, '');
  });
  await t.test('recovers a Flutter internship title from a misidentified location', async () => {
    const html = `<head><title>Jobs | LinkedIn</title></head><main><section><a href="https://www.linkedin.com/company/thecodershub/">TheCodersHub</a><h2>Set alert for similar jobs</h2><div class="topcard__flavor--bullet">Flutter App Development Internship (Unpaid, Remote)</div><span>India</span><div class="posting-job-insight">Remote<br>Internship</div><span>Remote</span><span>Internship</span></section><div id="job-details">${description}</div></main>`;
    const result = await capture(html, 'https://www.linkedin.com/jobs/view/4503331461/');
    assert.equal(result.job.title, 'Flutter App Development Internship (Unpaid, Remote)');
    assert.equal(result.job.location, 'India');
    assert.equal(result.job.company, 'TheCodersHub');
    assert.equal(result.job.salaryText, 'Unpaid');
    assert.equal(result.job.details, 'Remote · Internship');
    assert.equal(result.job.captureReport.titleSource, 'location-recovery');
  });
  await t.test('ignores an alert heading beside the company and uses the listing title', async () => {
    const html = `<head><title>Junior Software Engineer - Backend and Optimisation at Benchmark Construction Tech | LinkedIn</title></head><main><section><a href="https://www.linkedin.com/company/benchmark-construction-tech/">Benchmark Construction Tech</a><h2>Set alert for similar jobs</h2><span class="job-location">Remote</span></section><div id="job-details">${description}</div></main>`;
    const result = await capture(html, 'https://www.linkedin.com/jobs/view/4451863232/');
    assert.equal(result.job.title, 'Junior Software Engineer - Backend and Optimisation');
    assert.equal(result.job.location, 'Remote');
    assert.equal(result.job.captureReport.titleSource, 'page-metadata');
  });
  await t.test('non-LinkedIn pages are rejected', async () => {
    const result = await capture(fixture(), 'https://example.com/jobs/view/123/');
    assert.match(result.error, /Open a LinkedIn/);
  });
});
