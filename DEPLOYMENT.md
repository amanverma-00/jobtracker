# Trackit deployment

Phase 1 uses Docker Compose so the API, dashboard, PostgreSQL, RabbitMQ, and reminder worker run as one stack. The Compose file is provider-neutral and can run on a VM or a container host.

## Free Render deployment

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
