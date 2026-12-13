-- New members start in automatic mode. Existing members keep the mode they have.
ALTER TABLE "User" ALTER COLUMN "autopilotMode" SET DEFAULT 'auto';

-- The exact text added to the website, so it can be taken out again.
ALTER TABLE "SitePublish" ADD COLUMN "changes" JSONB;
