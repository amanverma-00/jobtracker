# Backend verification — December 31, 2026

Scope: the LinkedIn MVP backend from account registration through authenticated capture saving and retrieval. This does not establish completion of the broader job-tracking product.

## Results

| Command / check | Result | What actually ran |
| --- | --- | --- |
| `npm run build` | Passed | Production TypeScript compilation |
| `npm test` | 30 passed, 0 failed, 0 skipped | Validation, configuration, HTTP endpoints with PGlite PostgreSQL, browser extraction fixtures, and an installed Edge extension |
| `npm run test:postgres` | 9 passed, 0 failed, 0 skipped | Networked PostgreSQL in a temporary schema, real pooled connections, concurrent registration and capture requests |
| `npm run db:migrate` | Applied | Additive migration to the configured database, which previously had none of the capture tables |
| `npm run test:live` | 7 passed, 0 failed, 0 skipped | Compiled backend on localhost:3000, configured database, registration, login, capture persistence, duplicate saves, logout |
| `GET /health` | 200, `{"status":"ok"}` | Running compiled backend checking database schema readiness |

Counts are Node's reported test totals, including parent tests with nested cases. The simulated session-storage failure intentionally emits an error log; its test passes only when the failed registration leaves no account behind.

## Failures found and fixed

- Registration previously inserted the account before attempting session storage. A session-storage failure left a half-completed registration. Both writes now share a transaction, with rollback verified using a failing database trigger.
- The auth limiter previously covered logout. After too many login attempts, an authenticated user could not revoke their session. Throttling now covers only login and registration and provides a Retry-After header.
- The 256 KB HTTP limit rejected valid 100,000-character Unicode descriptions. The byte limit is now 1 MB; schema length limits remain enforced.
- Unknown authenticated API routes previously returned HTML. They now return a JSON 404 response.
- Startup verified only database connectivity and could start with missing application tables. Startup and health now check the required capture schema.
- Configuration unnecessarily required an unused JWT secret and accepted invalid port strings. Opaque sessions no longer require that variable, and ports and database URL protocols are validated.

## Covered cases

- Valid, invalid, duplicate, and simultaneous registration; normalized email addresses.
- Password hashing, correct/incorrect password login, unknown accounts, authentication throttling.
- Missing, unknown, expired, and revoked sessions; session-token hashes in PostgreSQL.
- Validation of job identity, title, URLs, status, field length, malformed JSON, oversized bodies, Unicode salary and description text.
- Per-account snapshots, account isolation, saved/applied status, initial status history.
- Repeated and simultaneous captures, with one listing/application/history entry for duplicates.
- SQL-looking input saved as literal text, failed-write rollback, and reusable connections afterward.
- Migration repeatability and readiness detection for an incomplete schema.
- Real extension messaging, draft persistence, HTTP saving, listing, duplicate handling, and sign-out.

The real-database test schema was removed. Live smoke-test account, session, application, history, and job fixtures were removed. The migrated application schema remains ready for normal use.

## Remaining scope

Email verification, password recovery, a web dashboard, editing saved applications/statuses, analytics, and RabbitMQ reminder delivery are not implemented. The list endpoint returns the latest 25 captures for the authenticated account.

LinkedIn extraction was exercised on controlled DOM fixtures. A live signed-in LinkedIn page and the physical extension-toolbar permission grant were not verified. The installed-extension test grants LinkedIn access only in its temporary test copy; the shipped manifest retains user-triggered activeTab access.

Before public deployment, configure HTTPS, shared rate limiting, and account recovery. These tests demonstrate the implemented local MVP flow; they do not prove production availability or compatibility with every LinkedIn layout.
