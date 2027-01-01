# Trackit: LinkedIn capture

A local-development Chrome/Edge extension that captures the LinkedIn job currently open in your browser. The popup shows the listing link, application status, and notes. Job details are captured and cleaned automatically before saving.

## Web dashboard

For the containerized production stack, see [DEPLOYMENT.md](DEPLOYMENT.md). The local development commands below remain useful for isolated frontend and backend work.

Start the API on port 3002 using the instructions below. In a second terminal, run these commands.

```powershell
cd E:\trackit\client
npm ci
npm run dev
```

Open [Trackit](http://127.0.0.1:3001) and sign in with the email and password you use in the extension. The web session lasts for the browser tab or until the session expires. The extension and web dashboard sign in separately.

- Search by title, company or location. Filter by stage and sort by date or company. Each page holds up to 20 jobs.
- Open a job to review the captured text, change its status, write notes or check the status history. Use **Remove page clutter** on older captures that include LinkedIn prompts or suggested jobs. Choose Archived to keep a role in the archive. All jobs includes every status.
- In an application, set **Email reminder** to a future date and time, then choose **Save changes**. The time uses your browser's local timezone. You can change the time or choose **Cancel reminder** and save again. Each scheduled reminder sends one email to your Trackit account address.
- Overview counts current statuses across your account. Select a bar to see its jobs.
- Save from LinkedIn opens extension setup. The download is a local development build that connects to localhost on port 3002. To refresh the zip after editing the extension, run `Compress-Archive -Path extension/* -DestinationPath client/public/trackit-linkedin.zip -Force` from the project root.

Run `npm run build` in client to produce client/dist. For hosting, forward /api to the backend on the same origin. Run `npm run test:dashboard` in server with both projects installed to build and test the web app against an isolated database in Chrome.

## Run the backend and extension

Requirements: Node.js 22+, a PostgreSQL database, and Chrome or Edge.

1. In `server`, run `npm install` if dependencies are not installed.
2. Configure `server/.env` using `.env.example`. The extension currently connects to `http://localhost:3002`, so keep `PORT=3002`.
3. Check that `DATABASE_URL` points to the database you intend to use, then run:

   ```powershell
   cd E:\trackit\server
   npm run db:migrate
   npm run dev
   ```

   The migration creates the capture tables if absent and adds an application snapshot and session table. It runs in a transaction and can be reapplied. It does not delete existing data. The configured database was migrated and verified on December 31, 2026.

4. Open `chrome://extensions` or `edge://extensions`. Enable **Developer mode**, choose **Load unpacked**, and select `E:\trackit\extension`. Reload it after code changes and check that the popup shows version 0.1.2. Remove any older unpacked Trackit copy loaded from a different folder.
5. Pin Trackit. Open the popup and create a Trackit account. This is separate from your LinkedIn account. Passwords require at least 12 characters.
6. On LinkedIn, open a job detail page or select a search result. Expand the description, click Trackit, and choose **Capture current job**.
7. Check the LinkedIn link, choose **Saved for later** or **I have applied**, add notes if needed, then click **Save job**.

If a search layout does not expose a verifiable job ID, open the job title in its own tab and capture there. Incomplete captures cannot be saved from the short popup; reload the LinkedIn page and recapture. Closing the popup retains a complete unfinished draft on this browser. Signing out removes it.

## What is included

- Manifest V3 popup, background worker, and user-triggered LinkedIn DOM extraction.
- Title, company, location, description, salary text, job details, canonical URL, job ID, and capture timestamp.
- Matching `JobPosting` JSON-LD as a fallback. Unrelated structured listings are ignored.
- Bounded loading wait, selected-job checks, and warnings for missing fields or collapsed sections.
- Description cleanup removes LinkedIn page panels before saving. The extension cleans the captured text before showing the short save form, and the server applies the same cleanup when saving.
- Email/password registration and login, scrypt password hashes, revocable seven-day sessions with hashed tokens in the database. Registration and its initial session are created atomically.
- Parameterized database queries, validation, transactional saves and initial status history.
- One application per account/job. Recapturing an existing application preserves its original status and snapshot. Use the dashboard to update the current status or notes.
- Account-specific snapshots so one user's edits cannot overwrite another user's saved details.
- One-time per-job email reminders, a RabbitMQ delivery worker, Gmail SMTP sending, and stale-message checks for canceled or rescheduled reminders.

## Email reminder setup

The API stores reminder times in PostgreSQL. A separate worker checks due reminders, publishes them to RabbitMQ, and sends email through your Gmail account. Keep the API and worker running to deliver reminders on time.

1. In `server/.env`, set `GMAIL_USER` to the Gmail account that should send reminders and `GMAIL_FROM` to the same address. Create a Google App Password and put its 16-character value in `GMAIL_APP_PASSWORD`. Do not put your normal Gmail password in the file. Google requires 2-Step Verification for App Passwords ([Google instructions](https://support.google.com/mail/answer/185833)).
2. Start RabbitMQ. With Docker Desktop running, from the project root:

   ```powershell
   docker run -d --name trackit-rabbitmq -p 5672:5672 -p 15672:15672 rabbitmq:4-management
   ```

   If that container already exists but is stopped, use `docker start trackit-rabbitmq`. The local worker defaults to `amqp://guest:guest@localhost:5672`; set `RABBITMQ_URL` in `server/.env` for another broker. Use a private broker with non-default credentials for deployment.
3. In `server`, apply the additive migration and start the worker in a separate terminal:

   ```powershell
   cd E:\trackit\server
   npm run db:migrate
   npm run build
   npm run reminders
   ```

4. Keep `npm run dev` or `npm start` running for the API, and open the dashboard at `http://localhost:3001`. Open an application, choose a date and time at least one minute from now, and save. The worker polls every 30 seconds, so a due email may arrive shortly after the chosen time. The scheduled time must be within one year.

The worker uses durable RabbitMQ queues and retries temporary send failures. It checks the current reminder version before sending, so canceled or rescheduled queue messages are skipped. The **sent** state means Gmail accepted the email; final inbox delivery depends on the recipient's mail provider. Gmail has sending limits, so this is suitable for a personal job tracker or small user base rather than bulk email ([Gmail limits](https://support.google.com/mail/answer/22839)). Check worker logs and the `trackit.reminders.failed` queue for repeated failures.

The extension reads job content only after Capture is clicked. It sends the captured description to the configured Trackit API for cleanup when Capture is clicked, then sends the captured job, chosen status, and notes when Save is clicked. Incomplete captures cannot be saved from the short form; reload the LinkedIn page and recapture. It does not read LinkedIn cookies or call private LinkedIn APIs. It requests access to LinkedIn job pages so capture works from the popup. Session tokens and drafts use extension-local storage restricted to trusted extension contexts.

## Limits of this first version

This is a local development build. The dashboard shows current status counts. Reminder delivery requires the separate worker, RabbitMQ, and a working Gmail App Password. If the worker or broker is down at the scheduled time, the reminder remains due in PostgreSQL and the worker picks it up when service resumes.

LinkedIn layouts vary. Selectors have been tested against controlled page fixtures, not a live signed-in LinkedIn account. Missing salary stays blank; salaries are preserved as text without currency/unit conversion. Capturing a listing does not verify that you submitted an application. The Applied option is your explicit confirmation.

This capture flow uses opaque database sessions and does not require `JWT_SECRET`. Existing unused environment values can remain. Before a public deployment, configure an HTTPS API in both `extension/background.js` and `manifest.json`, shared rate limiting, account recovery, and an appropriate data retention policy. Never put database or server secrets in the extension.

## Validation

```powershell
cd E:\trackit\server
npm run build
npm test
```

The default `npm test` suite uses isolated in-memory PostgreSQL through PGlite. It never reads `.env` or connects to the configured database. Browser tests use the installed Chrome/Edge executable. Set `BROWSER_PATH` if needed; the installed-extension test defaults to Edge on Windows and can use `EXTENSION_BROWSER_PATH` for a Chromium build supporting unpacked extensions.

Two explicit integration commands additionally use `server/.env`:

- `npm run test:postgres`: creates a randomly named test schema on the configured PostgreSQL server, checks migrations and concurrent operations, then removes that schema. Requires permission to create schemas.
- `npm run test:live`: requires the backend already running locally. Registers a temporary QA account, saves a temporary job through HTTP, checks persistence and logout, then removes those exact fixtures from the configured database.
- `npm run test:reminders-live`: creates a temporary PostgreSQL schema, starts a worker against RabbitMQ, sends a test reminder to the configured Gmail account, verifies the sent flag, then removes its schema and queues. This uses the configured Gmail account.

The backend checks database schema readiness at startup. `/health` returns 200 when the capture tables are available and 503 when they are not. The login/register limiter does not block logout. The request byte limit supports the full validated Unicode description length.

Latest results and known limits: [backend verification](docs/backend-verification.md).

The installed-extension test uses the shipped LinkedIn permission. It exercises real extension messaging, storage, script injection, HTTP endpoints, and SQL storage. It does not verify a live signed-in LinkedIn layout. Captured screenshots and isolated browser profiles are under `server/.cache/qa/`.

Manual live LinkedIn checks:

1. Capture a standalone job and compare its title, company, location, and full description.
2. Capture a listing with salary, then one without. Check that blank salary remains blank.
3. Switch jobs in search and capture again. Verify the saved title and URL identify the same job.
4. Try a collapsed description, expand it, and recapture. Check the complete text.
5. Edit a draft, close/reopen the popup, and verify edits remain.
6. Save twice. Verify there is still one application and the original snapshot remains.
7. Stop the backend and try saving. Verify the error is actionable and the draft remains.

Reference documentation: [Chrome activeTab](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab), [content scripts](https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts), [PGlite](https://pglite.dev/docs/).
