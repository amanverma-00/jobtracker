# Trackit manual checks

Since GitHub main `df0d0ac` · 2 Jan 2027 · local changes only

Use a test account. Confirm `DATABASE_URL` points to a test database. Run `npm ci` in both `client` and `server`, then `npm run db:migrate` in `server` for migrations 003–007. Docker runs migrations on API startup.

Local checks use isolated data and simulated account email. Live email and deployment checks remain manual.

## Job capture · extension 0.6.0

- [ ] Use the updated local API. For Docker on port 8080, unzip `client/public/trackit-linkedin.zip` and load the extracted folder in Chrome. The source folder points to Render until reconfigured.
- [ ] Naukri — open a full job listing, capture and save. Compare title, company, location, pay, experience, employment type and description. Check the dashboard link opens the same job.
- [ ] Wellfound — open a direct job page. Check salary and equity appear separately, remote policy is accurate and the description excludes company panels.
- [ ] Greenhouse — open a hosted job, save and reopen it. Check company, location and pay. Ensure the application form is excluded and View Greenhouse listing returns to the same job.
- [ ] Recapture each job with different tracking parameters. Expect a duplicate warning. Search pages without a selected listing should give instructions.
- [ ] Export all five sites to CSV and preview the file again. Expect no new jobs. Verify the source names in the dashboard.
- [ ] Capture an open job on `in.indeed.com` or `www.indeed.com`. Check title, company, location, pay, type, description and View Indeed listing.
- [ ] Capture the same job from search results. Expect a duplicate warning. Switch listings and verify the new job ID.
- [ ] Check missing pay stays blank. Export and preview the CSV again. Confirm LinkedIn capture still works.

## Account and security

- [ ] On web and extension, request a signup code, try an incorrect code, then enter the correct code. Confirm Email verified. Existing accounts still sign in normally.
- [ ] Check resend after one minute, expiry after 15 minutes and lockout after five incorrect codes. An API restart requires a fresh signup code.

- [ ] Sign in again after upgrading. Open Account settings, send a verification code and verify. Reopen and check Email verified.
- [ ] Use Forgot password with registered and unknown addresses. Expect the same message. Reset with a fresh code. Check old password, old sessions and used codes fail.
- [ ] Sign in on the dashboard and extension. Choose Sign out everywhere. Both should require sign-in on the next request.
- [ ] Download account JSON. Check jobs, history and reminders, then check Recent security activity. No passwords or session secrets should appear.
- [ ] Disposable account only — cancel deletion first. Then enter the password and type DELETE. Verify sign-in fails and your other account is unchanged.
- [ ] After deployment, check Vercel sign-in survives a reload and the extension still saves. Verify real Gmail delivery for both codes. The API needs mail credentials too.

## Applications

- [ ] Save tags `Remote, API, remote` with High priority. Reopen and check two tags. Search for `API` and `high priority`.
- [ ] Switch to Board. Drag a job to Interviewing, then use the mobile menu to move it to Offer. Reload and check counts and history.
- [ ] Select two jobs in List. Cancel once, then confirm Archive. Restore both from Archived. Check history, notes, tags and reminders.
- [ ] Select this page, then change pages. Selection should clear.

## Reminders

- [x] Schedule an email. Check the local time on Reminders, snooze it and reopen the job. Cancel it and check it disappears.
- [ ] Schedule another email. Compare Email history with your inbox. Sent means provider acceptance only.
- [ ] In isolated tests, verify failed attempts and retries appear separately and Gmail errors omit private response text.

## CSV

- [ ] Download all applications and preview the same CSV. Expect zero new jobs, including archived ones.
- [ ] Download the template. Try an invalid URL, then a new LinkedIn link. Check the preview and import. Reminders and status history stay separate.

## Duplicate review

- [x] Import three different LinkedIn links with the same title and company. Give each different notes and tags. Open Duplicates and compare locations and IDs.
- [x] Choose Keep both for one pair. Refresh and verify that pair stays hidden.
- [x] Add a reminder to one job. Try archiving it through a merge. Confirm the warning blocks the merge.
- [x] Choose Merge into this job on the job to keep. Cancel once, then confirm. Check combined notes and tags, unchanged status and priority, and the original copy in Archived.

## Extension and privacy

- [ ] After deployment, download the dashboard ZIP. Verify its API and host permissions point to Render, sign in and capture a LinkedIn job.
- [ ] Sign in with a second account. Check jobs, labels, reminders and CSV exports stay private.
