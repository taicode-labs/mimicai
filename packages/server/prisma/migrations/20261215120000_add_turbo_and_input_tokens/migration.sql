ALTER TABLE "TestTask"
ADD COLUMN "turbo" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "TestRunRequest"
ADD COLUMN "concurrency" INTEGER,
ADD COLUMN "inputTokens" INTEGER;

ALTER TABLE "MonitorSample"
ADD COLUMN "inputTokens" INTEGER;
