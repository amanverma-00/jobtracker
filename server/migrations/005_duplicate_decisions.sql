CREATE TABLE IF NOT EXISTS "distinctApplications" (
  "firstId" INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  "secondId" INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  PRIMARY KEY ("firstId", "secondId"),
  CHECK ("firstId" < "secondId")
);
