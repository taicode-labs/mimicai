ALTER TABLE "Monitor"
ALTER COLUMN "baselineRequests" SET DEFAULT 1;

ALTER TABLE "TestTask"
ALTER COLUMN "baselineRequests" SET DEFAULT 1;

-- The count no longer represents an up-front batch. Any non-zero value means
-- one probe before each request batch.
UPDATE "Monitor"
SET "baselineRequests" = 1
WHERE "baselineRequests" > 1;

UPDATE "TestTask"
SET "baselineRequests" = 1
WHERE "baselineRequests" > 1;

ALTER TABLE "Monitor"
DROP COLUMN "baselineRefreshSamples",
DROP COLUMN "samplesSinceBaseline";
