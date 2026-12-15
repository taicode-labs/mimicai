CREATE TABLE "MonitorBaselineSample" (
  "id" TEXT NOT NULL,
  "monitorId" TEXT NOT NULL,
  "sequence" INTEGER NOT NULL,
  "scheduledTime" TIMESTAMPTZ(3) NOT NULL,
  "startedTime" TIMESTAMPTZ(3) NOT NULL,
  "finishedTime" TIMESTAMPTZ(3) NOT NULL,
  "method" TEXT NOT NULL DEFAULT 'POST',
  "path" TEXT NOT NULL,
  "protocol" TEXT NOT NULL,
  "model" TEXT NOT NULL,
  "streaming" BOOLEAN NOT NULL DEFAULT false,
  "requestBytes" INTEGER NOT NULL DEFAULT 0,
  "responseBytes" INTEGER NOT NULL DEFAULT 0,
  "statusCode" INTEGER,
  "ok" BOOLEAN NOT NULL,
  "latencyMs" INTEGER,
  "totalMs" INTEGER NOT NULL,
  "errorCode" TEXT,
  "details" JSONB,
  CONSTRAINT "MonitorBaselineSample_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "MonitorTestSample" (
  "id" TEXT NOT NULL,
  "monitorId" TEXT NOT NULL,
  "sequence" INTEGER NOT NULL,
  "scheduledTime" TIMESTAMPTZ(3) NOT NULL,
  "startedTime" TIMESTAMPTZ(3) NOT NULL,
  "finishedTime" TIMESTAMPTZ(3) NOT NULL,
  "method" TEXT NOT NULL DEFAULT 'POST',
  "path" TEXT NOT NULL,
  "protocol" TEXT NOT NULL,
  "model" TEXT NOT NULL,
  "streaming" BOOLEAN NOT NULL DEFAULT false,
  "requestBytes" INTEGER NOT NULL DEFAULT 0,
  "responseBytes" INTEGER NOT NULL DEFAULT 0,
  "statusCode" INTEGER,
  "ok" BOOLEAN NOT NULL,
  "latencyMs" INTEGER,
  "expectedLatencyMs" INTEGER,
  "expectedLatencyJitter" DOUBLE PRECISION,
  "expectedGenerationSpeed" DOUBLE PRECISION,
  "expectedGenerationSpeedJitter" DOUBLE PRECISION,
  "baselineLatencyMs" INTEGER,
  "gatewayLatencyMs" INTEGER,
  "totalMs" INTEGER NOT NULL,
  "inputUnits" INTEGER,
  "outputUnits" INTEGER,
  "generationSpeed" DOUBLE PRECISION,
  "throughputSpeed" DOUBLE PRECISION,
  "errorCode" TEXT,
  "details" JSONB,
  CONSTRAINT "MonitorTestSample_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "TestRunBaselineRequest" (
  "id" TEXT NOT NULL,
  "runId" TEXT NOT NULL,
  "sequence" INTEGER NOT NULL,
  "offsetMs" INTEGER NOT NULL,
  "startedTime" TIMESTAMPTZ(3) NOT NULL,
  "finishedTime" TIMESTAMPTZ(3) NOT NULL,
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
  "totalMs" INTEGER NOT NULL,
  "errorCode" TEXT,
  "details" JSONB,
  CONSTRAINT "TestRunBaselineRequest_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "TestRunWarmupRequest" (
  "id" TEXT NOT NULL,
  "runId" TEXT NOT NULL,
  "sequence" INTEGER NOT NULL,
  "offsetMs" INTEGER NOT NULL,
  "startedTime" TIMESTAMPTZ(3) NOT NULL,
  "finishedTime" TIMESTAMPTZ(3) NOT NULL,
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
  "baselineLatencyMs" INTEGER,
  "gatewayLatencyMs" INTEGER,
  "totalMs" INTEGER NOT NULL,
  "inputUnits" INTEGER,
  "outputUnits" INTEGER,
  "generationSpeed" DOUBLE PRECISION,
  "throughputSpeed" DOUBLE PRECISION,
  "errorCode" TEXT,
  "details" JSONB,
  CONSTRAINT "TestRunWarmupRequest_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "TestRunTestRequest" (
  "id" TEXT NOT NULL,
  "runId" TEXT NOT NULL,
  "sequence" INTEGER NOT NULL,
  "offsetMs" INTEGER NOT NULL,
  "startedTime" TIMESTAMPTZ(3) NOT NULL,
  "finishedTime" TIMESTAMPTZ(3) NOT NULL,
  "method" TEXT NOT NULL DEFAULT 'POST',
  "path" TEXT NOT NULL,
  "protocol" TEXT,
  "model" TEXT,
  "streaming" BOOLEAN NOT NULL DEFAULT false,
  "concurrency" INTEGER,
  "requestBytes" INTEGER NOT NULL DEFAULT 0,
  "responseBytes" INTEGER NOT NULL DEFAULT 0,
  "statusCode" INTEGER,
  "ok" BOOLEAN NOT NULL,
  "latencyMs" INTEGER,
  "expectedLatencyMs" INTEGER,
  "expectedLatencyJitter" DOUBLE PRECISION,
  "expectedGenerationSpeed" DOUBLE PRECISION,
  "expectedGenerationSpeedJitter" DOUBLE PRECISION,
  "baselineLatencyMs" INTEGER,
  "gatewayLatencyMs" INTEGER,
  "totalMs" INTEGER NOT NULL,
  "inputUnits" INTEGER,
  "outputUnits" INTEGER,
  "generationSpeed" DOUBLE PRECISION,
  "throughputSpeed" DOUBLE PRECISION,
  "errorCode" TEXT,
  "details" JSONB,
  CONSTRAINT "TestRunTestRequest_pkey" PRIMARY KEY ("id")
);

INSERT INTO "MonitorBaselineSample" (
  "id", "monitorId", "sequence", "scheduledTime", "startedTime", "finishedTime",
  "method", "path", "protocol", "model", "streaming", "requestBytes", "responseBytes",
  "statusCode", "ok", "latencyMs", "totalMs", "errorCode", "details"
)
SELECT
  "id", "monitorId", "sequence", "scheduledTime", "startedTime", "finishedTime",
  "method", "path", "protocol", "model", "streaming", "requestBytes", "responseBytes",
  "statusCode", "ok", "latencyMs", "totalMs", "errorCode", "details"
FROM "MonitorSample"
WHERE "kind" = 'baseline';

INSERT INTO "MonitorTestSample" (
  "id", "monitorId", "sequence", "scheduledTime", "startedTime", "finishedTime",
  "method", "path", "protocol", "model", "streaming", "requestBytes", "responseBytes",
  "statusCode", "ok", "latencyMs", "expectedLatencyMs", "expectedLatencyJitter",
  "expectedGenerationSpeed", "expectedGenerationSpeedJitter", "baselineLatencyMs",
  "gatewayLatencyMs", "totalMs", "inputUnits", "outputUnits", "generationSpeed",
  "throughputSpeed", "errorCode", "details"
)
SELECT
  "id", "monitorId", "sequence", "scheduledTime", "startedTime", "finishedTime",
  "method", "path", "protocol", "model", "streaming", "requestBytes", "responseBytes",
  "statusCode", "ok", "latencyMs", "expectedLatencyMs", "expectedLatencyJitter",
  "expectedGenerationSpeed", "expectedGenerationSpeedJitter", "baselineLatencyMs",
  "gatewayLatencyMs", "totalMs", "inputUnits", "outputUnits", "generationSpeed",
  "throughputSpeed", "errorCode", "details"
FROM "MonitorSample"
WHERE "kind" = 'test';

INSERT INTO "TestRunBaselineRequest" (
  "id", "runId", "sequence", "offsetMs", "startedTime", "finishedTime", "method",
  "path", "protocol", "model", "streaming", "requestBytes", "responseBytes",
  "statusCode", "ok", "latencyMs", "totalMs", "errorCode", "details"
)
SELECT
  "id", "runId", "sequence", "offsetMs", "startedTime", "finishedTime", "method",
  "path", "protocol", "model", "streaming", "requestBytes", "responseBytes",
  "statusCode", "ok", "latencyMs", "totalMs", "errorCode", "details"
FROM "TestRunRequest"
WHERE "phase" = 'baseline';

INSERT INTO "TestRunWarmupRequest" (
  "id", "runId", "sequence", "offsetMs", "startedTime", "finishedTime", "method",
  "path", "protocol", "model", "streaming", "requestBytes", "responseBytes",
  "statusCode", "ok", "latencyMs", "baselineLatencyMs", "gatewayLatencyMs", "totalMs",
  "inputUnits", "outputUnits", "generationSpeed", "throughputSpeed", "errorCode", "details"
)
SELECT
  "id", "runId", "sequence", "offsetMs", "startedTime", "finishedTime", "method",
  "path", "protocol", "model", "streaming", "requestBytes", "responseBytes",
  "statusCode", "ok", "latencyMs", "baselineLatencyMs", "gatewayLatencyMs", "totalMs",
  "inputUnits", "outputUnits", "generationSpeed", "throughputSpeed", "errorCode", "details"
FROM "TestRunRequest"
WHERE "phase" = 'warmup';

INSERT INTO "TestRunTestRequest" (
  "id", "runId", "sequence", "offsetMs", "startedTime", "finishedTime", "method",
  "path", "protocol", "model", "streaming", "concurrency", "requestBytes", "responseBytes",
  "statusCode", "ok", "latencyMs", "expectedLatencyMs", "expectedLatencyJitter",
  "expectedGenerationSpeed", "expectedGenerationSpeedJitter", "baselineLatencyMs",
  "gatewayLatencyMs", "totalMs", "inputUnits", "outputUnits", "generationSpeed",
  "throughputSpeed", "errorCode", "details"
)
SELECT
  "id", "runId", "sequence", "offsetMs", "startedTime", "finishedTime", "method",
  "path", "protocol", "model", "streaming", "concurrency", "requestBytes", "responseBytes",
  "statusCode", "ok", "latencyMs", "expectedLatencyMs", "expectedLatencyJitter",
  "expectedGenerationSpeed", "expectedGenerationSpeedJitter", "baselineLatencyMs",
  "gatewayLatencyMs", "totalMs", "inputUnits", "outputUnits", "generationSpeed",
  "throughputSpeed", "errorCode", "details"
FROM "TestRunRequest"
WHERE "phase" = 'test';

DROP TABLE "MonitorSample";
DROP TABLE "TestRunRequest";
DROP TYPE "MonitorSampleKind";
DROP TYPE "RunRequestPhase";

CREATE UNIQUE INDEX "monitorBaselineSampleSequenceKey"
ON "MonitorBaselineSample"("monitorId", "sequence");

CREATE INDEX "monitorBaselineSampleStartedIndex"
ON "MonitorBaselineSample"("monitorId", "startedTime");

CREATE INDEX "monitorBaselineSampleGlobalStartedIndex"
ON "MonitorBaselineSample"("startedTime");

CREATE UNIQUE INDEX "monitorTestSampleSequenceKey"
ON "MonitorTestSample"("monitorId", "sequence");

CREATE INDEX "monitorTestSampleStartedIndex"
ON "MonitorTestSample"("monitorId", "startedTime");

CREATE INDEX "monitorTestSampleGlobalStartedIndex"
ON "MonitorTestSample"("startedTime");

CREATE UNIQUE INDEX "testRunBaselineRequestSequenceKey"
ON "TestRunBaselineRequest"("runId", "sequence");

CREATE INDEX "testRunBaselineRequestStartedTimeIndex"
ON "TestRunBaselineRequest"("runId", "startedTime");

CREATE INDEX "testRunBaselineRequestOkIndex"
ON "TestRunBaselineRequest"("runId", "ok");

CREATE UNIQUE INDEX "testRunWarmupRequestSequenceKey"
ON "TestRunWarmupRequest"("runId", "sequence");

CREATE INDEX "testRunWarmupRequestStartedTimeIndex"
ON "TestRunWarmupRequest"("runId", "startedTime");

CREATE INDEX "testRunWarmupRequestOkIndex"
ON "TestRunWarmupRequest"("runId", "ok");

CREATE UNIQUE INDEX "testRunTestRequestSequenceKey"
ON "TestRunTestRequest"("runId", "sequence");

CREATE INDEX "testRunTestRequestStartedTimeIndex"
ON "TestRunTestRequest"("runId", "startedTime");

CREATE INDEX "testRunTestRequestOkIndex"
ON "TestRunTestRequest"("runId", "ok");

ALTER TABLE "MonitorBaselineSample"
ADD CONSTRAINT "MonitorBaselineSample_monitorId_fkey"
FOREIGN KEY ("monitorId") REFERENCES "Monitor"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "MonitorTestSample"
ADD CONSTRAINT "MonitorTestSample_monitorId_fkey"
FOREIGN KEY ("monitorId") REFERENCES "Monitor"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "TestRunBaselineRequest"
ADD CONSTRAINT "TestRunBaselineRequest_runId_fkey"
FOREIGN KEY ("runId") REFERENCES "TestRun"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "TestRunWarmupRequest"
ADD CONSTRAINT "TestRunWarmupRequest_runId_fkey"
FOREIGN KEY ("runId") REFERENCES "TestRun"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "TestRunTestRequest"
ADD CONSTRAINT "TestRunTestRequest_runId_fkey"
FOREIGN KEY ("runId") REFERENCES "TestRun"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
