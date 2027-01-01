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

Phase 1 status: deployment infrastructure is implemented and locally build-verified. A public host, HTTPS proxy, and deployed end-to-end verification are still pending.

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

Goal: make the tracker useful during a daily job search.

Planned features:

- Tags such as `Remote`, `Frontend`, and `High priority`.
- Kanban board for application stages.
- Upcoming reminders page.
- Snooze reminder action.
- Reminder delivery history and failure state.
- CSV export and import.
- Bulk status updates.
- Duplicate-job detection with a clear merge decision.

Acceptance criteria:

- Tags and status changes remain account-scoped.
- Bulk actions show a confirmation and can be verified in the activity history.
- Exported data can be imported into the same account without creating duplicates.
- Reminder failures are actionable and do not silently disappear.

## Phase 4: Account and security improvements

Goal: make accounts safer and easier to manage.

Planned features:

- Email verification.
- Password reset.
- Secure production cookies or an equivalent hardened session strategy.
- Session revocation for all devices.
- Account deletion.
- Account data export.
- More explicit rate limiting and audit logging.

Acceptance criteria:

- Recovery flows do not reveal whether an email exists.
- Passwords and tokens never appear in logs or client bundles.
- A deleted account removes or anonymizes its private application data according to the retention policy.
- Security behavior has automated tests.

## Phase 5: Additional job websites

Goal: expand capture after LinkedIn remains stable in production.

Order:

1. Indeed.
2. Wellfound.
3. Naukri.
4. Greenhouse.
5. Lever.

For each website:

- Build a separate extractor module.
- Keep the LinkedIn extractor unchanged unless a shared contract requires it.
- Validate the URL and source website on the server.
- Add controlled browser fixtures for title, company, location, salary, details, and description.
- Add capture failure messages that explain what the user should do.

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
