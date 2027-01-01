DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
    WHERE table_schema=current_schema() AND table_name='applications'
      AND column_name='reminderAt' AND data_type='timestamp without time zone') THEN
    ALTER TABLE applications ALTER COLUMN "reminderAt" TYPE TIMESTAMPTZ
      USING "reminderAt" AT TIME ZONE 'UTC';
  END IF;
END $$;
ALTER TABLE applications ADD COLUMN IF NOT EXISTS "reminderVersion" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE applications ADD COLUMN IF NOT EXISTS "reminderDispatchedAt" TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS applications_due_reminders_idx
  ON applications ("reminderAt")
  WHERE "reminderAt" IS NOT NULL AND "reminderSent" = FALSE;
