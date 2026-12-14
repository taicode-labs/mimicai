-- AlterTable
ALTER TABLE "Cassette"
ADD COLUMN "requestPath" TEXT,
ADD COLUMN "requestBytes" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "responseBytes" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "TestTask"
DROP COLUMN "nopPath";

-- AlterTable
ALTER TABLE "TestRun"
ADD COLUMN "baselineSamples" JSONB;
