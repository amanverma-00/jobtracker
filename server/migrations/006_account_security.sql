ALTER TABLE users ADD COLUMN IF NOT EXISTS "verifiedAt" timestamptz;
CREATE TABLE IF NOT EXISTS "accountCodes" (
  "userId" integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose text NOT NULL CHECK (purpose IN ('verify','reset')),
  digest text NOT NULL,
  issued timestamptz NOT NULL DEFAULT NOW(),
  PRIMARY KEY ("userId", purpose)
);
CREATE TABLE IF NOT EXISTS "accountEvents" (
  id serial PRIMARY KEY,
  "userId" integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event text NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS account_events_user_idx ON "accountEvents" ("userId", id DESC);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions ("userId");
