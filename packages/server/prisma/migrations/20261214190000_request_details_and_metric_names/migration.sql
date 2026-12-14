-- Metric names now describe semantics instead of provider-specific acronyms.
ALTER TABLE "TimingProfile"
RENAME COLUMN "ttftMs" TO "latencyMs";

ALTER TABLE "TimingProfile"
RENAME COLUMN "tps" TO "generationSpeed";

ALTER TABLE "TimingProfile"
RENAME COLUMN "ttftJitter" TO "latencyJitter";

ALTER TABLE "TimingProfile"
RENAME COLUMN "tpsJitter" TO "generationSpeedJitter";

ALTER TABLE "ReplayRequest"
RENAME COLUMN "ttftMs" TO "latencyMs";

ALTER TABLE "ReplayRequest"
RENAME COLUMN "tps" TO "generationSpeed";

ALTER TABLE "ReplayRequest"
ADD COLUMN "throughputSpeed" DOUBLE PRECISION;

ALTER TABLE "TestTask"
RENAME COLUMN "expectedTtftMs" TO "expectedLatencyMs";

ALTER TABLE "TestTask"
RENAME COLUMN "expectedTps" TO "expectedGenerationSpeed";

ALTER TABLE "TestTask"
ADD COLUMN "protocol" TEXT NOT NULL DEFAULT 'openai-chat',
ADD COLUMN "protocolConfig" JSONB NOT NULL DEFAULT '{}';

UPDATE "TestTask"
SET "protocol" = CASE
  WHEN "path" LIKE '/v1/responses%' THEN 'openai-responses'
  WHEN "path" LIKE '/v1/messages%' THEN 'anthropic-messages'
  WHEN "path" LIKE '/v1beta/models%' THEN 'google-gemini'
  ELSE 'openai-chat'
END;

-- Legacy runs only contain aggregated JSON snapshots and cannot be converted
-- into per-request records. Drop them rather than carrying compatibility data.
DELETE FROM "TestRun";

ALTER TABLE "TestRun"
DROP COLUMN "samples",
DROP COLUMN "baselineSamples",
DROP COLUMN "summary";

ALTER TABLE "TestRun"
ADD CONSTRAINT "TestRun_taskId_fkey"
FOREIGN KEY ("taskId") REFERENCES "TestTask"("id")
ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "TestRunRequest" (
  "id" TEXT NOT NULL,
  "runId" TEXT NOT NULL,
  "phase" TEXT NOT NULL,
  "sequence" INTEGER NOT NULL,
  "offsetMs" INTEGER NOT NULL,
  "startedTime" TIMESTAMP(3) NOT NULL,
  "finishedTime" TIMESTAMP(3) NOT NULL,
  "method" TEXT NOT NULL DEFAULT 'POST',
  "path" TEXT NOT NULL,
  "protocol" TEXT,
  "model" TEXT,
  "streaming" BOOLEAN NOT NULL DEFAULT false,
  "requestBytes" INTEGER NOT NULL DEFAULT 0,
  "responseBytes" INTEGER NOT NULL DEFAULT 0,
  "statusCode" INTEGER,
  "ok" BOOLEAN NOT NULL,
  "latencyMs" INTEGER,
  "expectedLatencyMs" INTEGER,
  "expectedGenerationSpeed" DOUBLE PRECISION,
  "baselineLatencyMs" INTEGER,
  "gatewayLatencyMs" INTEGER,
  "totalMs" INTEGER NOT NULL,
  "outputTokens" INTEGER,
  "generationSpeed" DOUBLE PRECISION,
  "errorCode" TEXT,
  "details" JSONB,

  CONSTRAINT "TestRunRequest_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "TestRunRequest_runId_phase_sequence_key"
ON "TestRunRequest"("runId", "phase", "sequence");

CREATE INDEX "TestRunRequest_runId_phase_sequence_idx"
ON "TestRunRequest"("runId", "phase", "sequence");

CREATE INDEX "TestRunRequest_runId_startedTime_idx"
ON "TestRunRequest"("runId", "startedTime");

CREATE INDEX "TestRunRequest_runId_ok_idx"
ON "TestRunRequest"("runId", "ok");

ALTER TABLE "TestRunRequest"
ADD CONSTRAINT "TestRunRequest_runId_fkey"
FOREIGN KEY ("runId") REFERENCES "TestRun"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
