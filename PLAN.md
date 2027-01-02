# Trackit Development Plan

This file is the source of truth for Trackit's implementation order. Work should follow the phases below. Do not start a later phase until the current phase meets its acceptance criteria.

## Current state

The LinkedIn-first MVP is implemented and pushed to GitHub.

Implemented:

- Chrome extension capture for LinkedIn job pages.
- Job title, company, location, salary, job details, description, URL, and job ID extraction.
- LinkedIn page-clutter cleanup before saving.
- Email/password authentication and account-scoped sessions.
- PostgreSQL persistence with duplicate protection.
- Application status, notes, status history, and archived applications.
- Search, filtering, sorting, pagination, and dashboard overview.
- Analytics overview with response rate, offer rate, average time to apply, upcoming reminders, and eight-week activity.
- One-time email reminders through Gmail SMTP.
- RabbitMQ reminder dispatch, retries, cancellation checks, and stale-message protection.
- Automated API, browser, extraction, reminder, and PostgreSQL tests.
- Phase 1 container artifacts: API and worker Docker images, Nginx dashboard image, PostgreSQL/RabbitMQ Compose stack, production environment template, and worker health endpoint.

Deployment status: Vercel dashboard, Render API with embedded RabbitMQ worker,
Supabase PostgreSQL and Cron, and Gmail API are live. The owner confirmed
LinkedIn capture and email receipt. Local Docker still supports Gmail SMTP.
The Vercel ZIP was confirmed to target localhost. The client postbuild now
packages the dashboard API origin and checks the ZIP locally. Release and
verify the download before inviting users. Still verify idle wake-up,
rescheduling, cancellation, and account isolation in production.

Repository:

- GitHub: `https://github.com/amanverma-00/jobtracker`
- Default branch: `main`

## Phase 1: Production readiness

Goal: make the current MVP deployable without changing its product behavior.

Tasks:

- Add production environment configuration.
- Use a production PostgreSQL database.
- Run database migrations during deployment.
- Deploy the API and dashboard.
- Run the RabbitMQ reminder worker as a separate service.
- Configure HTTPS, CORS, database credentials, Gmail credentials, and RabbitMQ credentials.
- Add API and worker health checks.
- Keep all secrets outside Git and outside the browser extension.
- Update the extension API URL for the deployed backend.
- Document local, staging, and production startup commands.

Acceptance criteria:

- The deployed API health endpoint returns `200`.
- The deployed dashboard loads over HTTPS.
- A new account can register and sign in.
- A LinkedIn capture can be saved from the extension.
- The saved job appears in the dashboard.
- A scheduled reminder is sent by the production worker.
- Canceling a reminder prevents its email.
- One account cannot read another account's applications.
- No secrets are committed to GitHub.

## Phase 2: Production verification

Goal: verify the deployed system end to end before inviting users.

Test sequence:

1. Register a temporary account.
2. Capture a LinkedIn job.
3. Verify title, company, location, salary, details, and cleaned description.
4. Change the application status and notes.
5. Open the analytics overview.
6. Schedule a reminder two or three minutes in the future.
7. Confirm the email arrives.
8. Reschedule the reminder and verify the old schedule does not send.
9. Cancel a reminder and verify it does not send.
10. Sign in with a second account and verify the first account's jobs are hidden.

Acceptance criteria:

- Every test passes against the deployed services.
- Failed reminder attempts are visible in worker logs.
- The extension points to the deployed API rather than localhost.
- The temporary test data is removed after verification.

## Phase 3: Job workflow improvements

Add a short manual check to [CHECKLIST.md](CHECKLIST.md) as each feature ships locally. Leave boxes unchecked until manual review.

Goal: make the tracker useful during a daily job search.

Planned features:

- [x] Custom tags and priority levels in application details, list rows and search (implemented locally).
- [x] Kanban board for active application stages with drag and drop and a status menu (implemented locally).
- [x] Upcoming reminders page with local times and access to application details.
- [x] Snooze by one hour, 24 hours or seven days.
- [x] Email attempt history and failure state. Sent indicates provider acceptance only.
- [x] CSV export and import with preview, validation and duplicate skipping. All five supported sites. Up to 5,000 rows and 10 MB per file.
- [x] Bulk status updates and archiving for up to 20 jobs on the current page, with confirmation and per-job history.
- [x] Review matching title and company pairs. Keep both or merge notes and tags while archiving the other job.

Acceptance criteria:

- Tags and status changes remain account-scoped.
- Bulk actions show a confirmation and can be verified in the activity history.
- Exported data can be imported into the same account without creating duplicates.
- Reminder failures are actionable and do not silently disappear.

## Phase 4: Account and security improvements

Goal: make accounts safer and easier to manage.

Planned features:

- [x] Optional email verification from Account settings using a single-use code.
- [x] Password recovery with 15-minute codes and session revocation.
- [x] Dashboard sessions require a bearer fragment and an HttpOnly, SameSite Strict cookie. HTTPS origins use Secure cookies. Extension bearer sessions remain independent.
- [x] Sign out everywhere.
- [x] Password-confirmed deletion removes private account rows. Shared listings remain.
- [x] Private JSON export of profile, applications, history, reminders and security events.
- [x] Per-process network and target limits, code cooldowns and recent security activity.

Local implementation only. Apply migration 006 and configure mail on the API. Keep the Vercel API rewrite aligned with VITE_API_URL. Verify real email and cookie forwarding after deployment. Use shared rate limits before scaling to multiple API processes.

Acceptance criteria:

- Recovery flows do not reveal whether an email exists.
- Passwords and tokens never appear in logs or client bundles.
- A deleted account removes or anonymizes its private application data according to the retention policy.
- Security behavior has automated tests.

## Phase 5: Additional job websites

Goal: expand capture after LinkedIn remains stable in production.

Order:

1. Indeed — implemented locally in extension 0.2.0 for Indeed India and www.indeed.com. Direct listings, selected results, CSV and dashboard links passed controlled tests. Live layout verification pending.
2. Naukri — direct job-listings pages implemented and fixture-tested. Check a live job manually.
3. Wellfound — direct /jobs/ listings implemented and fixture-tested. Check a live job manually.
4. Greenhouse — hosted US and EU job URLs, including legacy boards links. Tested with fixtures and two public HTML samples.

For each website:

- Build a separate extractor module.
- Keep the LinkedIn extractor unchanged unless a shared contract requires it.
- Validate the URL and source website on the server.
- Add controlled browser fixtures for title, company, location, salary, details, and description.
- Add capture failure messages that explain what the user should do.

Phase 5 is implemented locally in extension 0.6.0. All five extractors are bundled. Test live capture before release. Custom employer domains and embedded application forms are outside the current scope.

Migration 007 prevents duplicate Naukri and Wellfound records when a listing's title changes in the URL. Greenhouse uses canonical hosted listing URLs without tracking parameters.

After changing extension sources, run `npm run bundle:extension` in `client` to refresh the checked-in ZIP, then run `npm run build` to test the download.

Acceptance criteria:

- A website extractor cannot save data under another website's identity.
- Missing fields remain blank rather than being filled with unrelated page text.
- Existing LinkedIn tests continue to pass.

## Gmail and reminder boundary

Trackit sends reminders from the configured Gmail account. Users do not need Gmail accounts. The Gmail App Password remains server-only and must never be placed in the extension or frontend.

This approach is suitable for an early product and small user base. Gmail sending limits may become a constraint as usage grows. If that happens, evaluate a transactional email provider or Gmail OAuth before increasing sending volume.

## Change control

Before starting a new task:

1. Identify the active phase.
2. State which acceptance criteria the task advances.
3. Make the smallest implementation that satisfies that criterion.
4. Add or update meaningful tests.
5. Run the relevant build and test commands.
6. Update this plan when a phase is completed or a decision changes.

Do not add unrelated features during a phase. If a new idea is proposed, record it under the appropriate later phase before implementing it.
