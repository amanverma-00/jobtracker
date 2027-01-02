CREATE TABLE IF NOT EXISTS "reminderAttempts" (
  id SERIAL PRIMARY KEY,
  "applicationId" INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  "scheduledAt" TIMESTAMPTZ NOT NULL,
  "attemptedAt" TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  sent BOOLEAN NOT NULL
);
CREATE INDEX IF NOT EXISTS reminder_attempts_application_idx
  ON "reminderAttempts" ("applicationId", version, id DESC);
