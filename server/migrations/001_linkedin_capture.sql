DO $$ BEGIN
  CREATE TYPE "applicationStatus" AS ENUM ('saved','applied','interviewing','offer','rejected','archived');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT, password TEXT NOT NULL,
  "createdAt" TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS "jobListings" (
  id SERIAL PRIMARY KEY, url TEXT NOT NULL UNIQUE, title TEXT NOT NULL, company TEXT,
  location TEXT, description TEXT, "salaryMin" INTEGER, "salaryMax" INTEGER,
  "postedDate" TIMESTAMP, "scrapedAt" TIMESTAMP NOT NULL DEFAULT NOW(),
  "sourceWebsite" TEXT, "externalId" TEXT
);
CREATE TABLE IF NOT EXISTS applications (
  id SERIAL PRIMARY KEY, "userId" INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  "jobListingId" INTEGER NOT NULL REFERENCES "jobListings"(id) ON DELETE CASCADE,
  status "applicationStatus" NOT NULL DEFAULT 'saved', "appliedDate" TIMESTAMP,
  notes TEXT, "reminderAt" TIMESTAMP, "reminderSent" BOOLEAN DEFAULT FALSE,
  "createdAt" TIMESTAMP NOT NULL DEFAULT NOW(), "updatedAt" TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS unique_user_job ON applications ("userId", "jobListingId");
ALTER TABLE applications ADD COLUMN IF NOT EXISTS snapshot JSONB;
CREATE TABLE IF NOT EXISTS "applicationStatusHistory" (
  id SERIAL PRIMARY KEY, "applicationId" INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  status "applicationStatus" NOT NULL, "changedAt" TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS sessions (
  "tokenHash" TEXT PRIMARY KEY, "userId" INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  "expiresAt" TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_expiry_idx ON sessions ("expiresAt");
CREATE INDEX IF NOT EXISTS applications_user_id_idx ON applications ("userId");
