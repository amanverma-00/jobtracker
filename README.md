# Trackit

Trackit saves job listings to a personal application dashboard. Capture a role from LinkedIn, Indeed, Naukri, Wellfound, or Greenhouse, record where you are in the hiring process, and schedule a follow-up email.

[Open the dashboard](https://jobtracker-flame-one.vercel.app/) · [Download the Chrome extension](https://jobtracker-flame-one.vercel.app/trackit-linkedin.zip) · [Report an issue](https://github.com/amanverma-00/jobtracker/issues/new)

## Save your first job

1. Open the dashboard, create an account, and enter the six-digit code sent to your email.
2. Download and extract the extension ZIP. In Chrome, open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**, and select the extracted folder containing `manifest.json`.
3. Pin Trackit and sign in to the popup with the same account you used on the dashboard.
4. Open a supported listing, expand its description, and click **Capture current job**. Check the listing link, choose **Saved for later** or **I have applied**, add any notes, and click **Save job**.
5. Open **Applications** in the dashboard to review the title, company, location, description, and any salary or job details provided by the employer. Saving the same listing twice preserves your original application.

## Manage your search

| Task | Where to go |
| --- | --- |
| Update status, notes, tags, or priority | Open a job in **Applications**, edit it, and click **Save changes**. Use the board to move jobs between stages. |
| Schedule a follow-up | Set a date and time in the job's **Email reminder** section and save. Open **Reminders** to snooze it or review delivery history. To cancel, open the job, click **Cancel reminder**, then **Save changes**. |
| Review similar listings | Open **Duplicates** to compare jobs with the same title and company. Merging combines notes and tags and archives the other application. |
| Import or export jobs | Use **Import / export**. Download the template for supported columns. Preview the CSV before importing. Include a description column to populate **About the role**. |
| Check progress or manage your account | Open **Overview** for analytics. **Account settings** includes data export, session controls, and account deletion. |

## Run locally

The Docker Compose stack includes the React dashboard, Node.js API, PostgreSQL, RabbitMQ, and reminder worker. Install Docker with Compose, clone this repository, and run the following commands from its root.

```powershell
Copy-Item .env.production.example .env.production
```

Edit the new file before starting the services. Set distinct database and broker passwords, use the local dashboard origin for `CORS_ORIGIN`, and configure working Gmail sender credentials for signup codes and reminder delivery. Keep the populated file local.

```powershell
docker compose --env-file .env.production up -d --build
docker compose --env-file .env.production ps
```

Open [the local dashboard](http://localhost:8080/). For local capture, load the repository's `extension/` folder in Chrome. Its development configuration uses the local API on port 3002. The hosted ZIP connects to the production API.

## Development and tests

The dashboard lives in `client/`, the API, migrations, and worker in `server/`, and the Manifest V3 extension in `extension/`. With Node.js 22+ and a compatible Chromium browser installed, run from the repository root:

```sh
npm --prefix client ci
npm --prefix server ci
npm --prefix server test
npm --prefix server run test:dashboard
```

## Troubleshooting and feedback

- **Capture can't identify a job.** Open the individual employer listing, wait for the description to load, then capture again. If a search page has multiple results, select the intended role first.
- **A saved job is missing.** Check that the extension and dashboard use the same account and environment. A locally loaded extension and the hosted dashboard can point to different databases.
- **Something still looks wrong?** Open an issue with the browser and extension versions, job platform, steps to reproduce, expected result, and exact popup message. A public listing URL or redacted capture report helps reproduce extraction problems. Keep passwords, verification codes, tokens, and private account exports out of reports. [Open a GitHub issue](https://github.com/amanverma-00/jobtracker/issues/new)
