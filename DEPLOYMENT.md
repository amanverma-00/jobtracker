# Trackit deployment

Phase 1 uses Docker Compose so the API, dashboard, PostgreSQL, RabbitMQ, and reminder worker run as one stack. The Compose file is provider-neutral and can run on a VM or a container host.

## Free Render deployment

### Gmail API and Supabase Cron for the existing jobtracker service

1. In Google Cloud enable Gmail API. Configure OAuth consent for the sender.
   External Testing refresh tokens for Gmail expire after seven days.
   For sustained operation switch to Production and follow Google's verification requirements.
2. Create a Web application OAuth client with authorized redirect URI
   `https://developers.google.com/oauthplayground`. In OAuth Playground settings
   select your own OAuth credentials and offline access. Authorize only
   `https://www.googleapis.com/auth/gmail.send` as the sending account.
   Exchange the authorization code for tokens.
3. Set GMAIL_USER to the authorized address and add GMAIL_CLIENT_ID,
   GMAIL_CLIENT_SECRET and GMAIL_REFRESH_TOKEN together in Render. Keep
   RUN_REMINDER_WORKER=true and the existing database and RabbitMQ URLs.
   Save and deploy. OAuth takes precedence over legacy providers. Partial OAuth
   configuration stops the worker. Pending overdue reminders can send on startup.
4. In Supabase enable pg_cron and pg_net. Run server/ops/supabase-reminders.sql
   in SQL Editor on the Trackit project only. The job checks each minute and
   calls the public health URL only for due, unclaimed or expired claims.
   On startup the worker immediately polls and then polls every 30 seconds.
   Cold starts can delay mail. To disable run
   `select cron.unschedule('trackit-due-reminders');`
5. Test with an inbox you control distinct from the sender. Schedule a reminder
   25 minutes ahead, close the app and check the inbox. Compare with a canceled
   reminder. Check cron.job_run_details, net._http_response and Render logs.
   Gmail API acceptance does not confirm inbox delivery.

### Legacy Resend setup

For a no-cost test deployment, use the checked-in `render.yaml` blueprint. It
creates one Render web service that runs the API and reminder worker together,
plus a Render Postgres database. Set these additional web-service variables:

- `RUN_REMINDER_WORKER=true`
- `RABBITMQ_URL` from a CloudAMQP Little Lemur instance
- `RESEND_API_KEY`
- `RESEND_FROM` (use `onboarding@resend.dev` for testing)
- `GMAIL_USER`
- `GMAIL_APP_PASSWORD`
- `GMAIL_FROM`

Set the API's exact `CORS_ORIGIN` to the Vercel dashboard URL. Free Render
services can sleep, and free Render Postgres databases are temporary, so this
arrangement is for testing and small personal use. Export or migrate the
database before the free database expires.

Render Free blocks outbound SMTP ports 465 and 587. Use Resend's HTTPS API for
reminders on the free service. Gmail SMTP remains available for local Docker
and paid Render services.

## Prerequisites

- Docker Engine with Compose v2.
- A host with persistent disk storage.
- A public HTTPS reverse proxy for a real deployment.
- A Gmail account with 2-Step Verification and an App Password.

## Configure production values

From the repository root:

```powershell
Copy-Item .env.production.example .env.production
```

Edit `.env.production` and replace every placeholder:

- `POSTGRES_PASSWORD`: long random database password.
- `RABBITMQ_USER`: private RabbitMQ username.
- `RABBITMQ_PASSWORD`: long random RabbitMQ password.
- `CORS_ORIGIN`: the HTTPS origin where the dashboard will be served, for example `https://trackit.example.com`.
- `GMAIL_USER`: the Gmail account that sends reminders.
- `GMAIL_APP_PASSWORD`: the Gmail App Password, without spaces.
- `GMAIL_FROM`: normally the same address as `GMAIL_USER`.
- `WEB_PORT`: the host port used before the HTTPS reverse proxy. The default is `8080`.
- `API_BIND`: the local host binding for the API. The default `127.0.0.1:3002` keeps it private while allowing the unpacked local extension to use the Docker API.

Do not commit `.env.production`. It is ignored by Git. Never place Gmail credentials in the dashboard or extension.

## Start the stack

```powershell
docker compose --env-file .env.production up -d --build
docker compose --env-file .env.production ps
```

The API container applies migrations before it starts. The dashboard is available on `http://localhost:8080` when running locally. The dashboard's `/api` requests are reverse-proxied to the API container by Nginx.

Check health:

```powershell
Invoke-WebRequest -UseBasicParsing http://localhost:8080/health
docker compose --env-file .env.production exec worker node -e "fetch('http://127.0.0.1:3003/health').then(async r => { console.log(r.status, await r.text()); process.exit(r.ok ? 0 : 1) }).catch(error => { console.error(error); process.exit(1) })"
```

View logs:

```powershell
docker compose --env-file .env.production logs -f api worker
```

Stop without deleting persistent data:

```powershell
docker compose --env-file .env.production down
```

Do not use `docker compose down -v` unless you intentionally want to delete the PostgreSQL and RabbitMQ volumes.

## HTTPS and the extension

The Compose stack serves HTTP. Put an HTTPS reverse proxy or managed TLS proxy in front of the `client` service for a public deployment. Set `CORS_ORIGIN` to the exact HTTPS dashboard origin.

For local Docker testing, the API is available at `http://localhost:3002`, so the current unpacked extension configuration can use the same API as the dashboard. For a public deployment, change `extension/config.js` and the matching manifest host permission to the deployed HTTPS origin; a user's `localhost` is not the server's localhost.

Before publishing the extension:

1. Change `extension/config.js` so `API_URL` is the HTTPS API origin.
2. Add that exact API origin to `host_permissions` in `extension/manifest.json`.
3. Rebuild `client/public/trackit-linkedin.zip` from the `extension` folder.
4. Load the updated unpacked extension and test a real capture against the deployed API.

The API origin is intentionally a checked-in, non-secret extension setting. Database credentials, RabbitMQ credentials, Gmail credentials, and session secrets stay on the server.

## Deployment acceptance checks

- `client` is reachable over HTTPS.
- `/health` returns `200` through the public origin.
- `worker` health returns `200` inside the deployment network.
- A new account can register and sign in.
- A LinkedIn capture saves through the deployed extension.
- A reminder reaches the configured Gmail account.
- Stopping and restarting the worker does not lose a due reminder.
- The production `.env.production` file is not in Git or in an image layer.
