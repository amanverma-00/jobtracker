import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanLinkedInDescription } from '../src/description.js';

test('keeps the actual job section from a noisy LinkedIn page', () => {
  const page = `About the role\nJobs4PanIndia\nBack End Developer Intern\nYour profile and resume match the required qualifications well\nPeople you can reach out to\nMeet the hiring team\nAbout the job\nBackend Developer Intern – Remote | Open to All\nCompany: Jobs4PanIndia\nDuration: 3 Months\nStipend: Up to ₹10,000\nWhat You'll Do\nDevelop and maintain backend applications and REST APIs.\nSkills We're Looking For\nFamiliarity with databases, APIs, or backend development.\nReady to Take the Next Step?\nApply Now and Explore Your Potential!\n… more\nSet alert for similar jobs\nAbout the company\nMore jobs\nBackend Developer Intern\nApplication history`;
  const description = cleanLinkedInDescription(page);
  assert.match(description, /What You'll Do/);
  assert.match(description, /Familiarity with databases/);
  for (const noise of ['Your profile', 'Meet the hiring team', 'Ready to Take', 'Set alert', 'About the company', 'More jobs', 'Application history']) {
    assert.doesNotMatch(description, new RegExp(noise));
  }
  assert.equal(cleanLinkedInDescription(description), description);
});

test('keeps an employer description intact when no page chrome is present', () => {
  const description = 'Build reliable APIs with TypeScript. Work with designers and engineers. Experience with PostgreSQL is required.';
  assert.equal(cleanLinkedInDescription(description), description);
});

test('cleans a concise listing without retaining the page footer', () => {
  const description = 'About the job\nBuild APIs.\nMore jobs';
  assert.equal(cleanLinkedInDescription(description), 'Build APIs.');
});

test('removes a closing See all roles and apply call to action', () => {
  const description = 'Build APIs for customer-facing products. Work with PostgreSQL and Node.js to maintain reliable services.\n\nSee all roles and apply:\n\nApply Now';
  assert.equal(cleanLinkedInDescription(description), 'Build APIs for customer-facing products. Work with PostgreSQL and Node.js to maintain reliable services.');
});

test('removes a standalone Apply Now footer', () => {
  const description = 'Design and test backend services with the engineering team. Experience with Node.js, SQL, and REST APIs is required.\n\nApply Now\n';
  assert.equal(cleanLinkedInDescription(description), 'Design and test backend services with the engineering team. Experience with Node.js, SQL, and REST APIs is required.');
});
