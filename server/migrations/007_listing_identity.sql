CREATE UNIQUE INDEX IF NOT EXISTS posting_site_id_idx
  ON "jobListings" ("sourceWebsite","externalId")
  WHERE "sourceWebsite" IN ('naukri','wellfound');
