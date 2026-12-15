-- This refactor deliberately discards runtime/configuration rows that cannot be
-- represented by the normalized endpoint, cassette and profile references.
DELETE FROM "TestRunRequest";
DELETE FROM "MonitorSample";
DELETE FROM "TestRun";
DELETE FROM "Monitor";
DELETE FROM "TestTask";

-- CreateEnum
CREATE TYPE "CassetteSource" AS ENUM ('builtin', 'official', 'upload');
CREATE TYPE "TaskMode" AS ENUM ('manual', 'once', 'cron');
CREATE TYPE "RunTrigger" AS ENUM ('manual', 'schedule');
CREATE TYPE "RunStatus" AS ENUM ('Pending', 'Running', 'Success', 'Failed', 'Cancelled');
CREATE TYPE "RunRequestPhase" AS ENUM ('baseline', 'warmup', 'test');
CREATE TYPE "MonitorSampleKind" AS ENUM ('baseline', 'test');
CREATE TYPE "MonitorStatus" AS ENUM ('Success', 'Failed', 'Error');

-- Remove relationships and indexes replaced by normalized foreign keys.
ALTER TABLE "Monitor" DROP CONSTRAINT "Monitor_gatewayId_fkey";
ALTER TABLE "TestTask" DROP CONSTRAINT "TestTask_gatewayId_fkey";

DROP INDEX "Cassette_protocol_idx";
DROP INDEX "CassetteEntry_cassetteId_requestPath_requestModel_idx";
DROP INDEX "CassetteEntry_sessionId_idx";
DROP INDEX "GatewayEndpoint_protocol_idx";
DROP INDEX "Monitor_enabled_nextSampleTime_idx";
DROP INDEX "Monitor_gatewayId_idx";
DROP INDEX "MonitorSample_monitorId_kind_startedTime_idx";
DROP INDEX "MonitorSample_monitorId_sequence_key";
DROP INDEX "MonitorSample_startedTime_idx";
DROP INDEX "TestRun_createdTime_idx";
DROP INDEX "TestRun_gatewayId_idx";
DROP INDEX "TestRun_status_idx";
DROP INDEX "TestRun_taskId_idx";
DROP INDEX "TestRunRequest_runId_phase_sequence_idx";
DROP INDEX "TestRunRequest_runId_startedTime_idx";
DROP INDEX "TestRunRequest_runId_ok_idx";
DROP INDEX "TestTask_enabled_nextRunTime_idx";
DROP INDEX "TestTask_gatewayId_idx";

-- Switch finite-value columns to database enums and replace weak references
-- with foreign keys plus immutable timing snapshots.
ALTER TABLE "Cassette"
ADD COLUMN "source_enum" "CassetteSource";

UPDATE "Cassette"
SET "source_enum" = "source"::"CassetteSource"
WHERE "source" IN ('builtin', 'official', 'upload');

ALTER TABLE "Cassette"
DROP COLUMN "source";

ALTER TABLE "Cassette"
RENAME COLUMN "source_enum" TO "source";

ALTER TABLE "TestTask"
DROP COLUMN "apiKey",
DROP COLUMN "cassetteName",
DROP COLUMN "gatewayId",
DROP COLUMN "profileName",
DROP COLUMN "protocol",
DROP COLUMN "totalRequests",
DROP COLUMN "mode",
ADD COLUMN "gatewayEndpointId" TEXT NOT NULL,
ADD COLUMN "cassetteId" TEXT,
ADD COLUMN "timingProfileId" TEXT,
ADD COLUMN "requestsPerStage" INTEGER NOT NULL DEFAULT 10,
ADD COLUMN "expectedLatencyJitter" DOUBLE PRECISION NOT NULL DEFAULT 0,
ADD COLUMN "expectedGenerationSpeedJitter" DOUBLE PRECISION NOT NULL DEFAULT 0,
ADD COLUMN "mode" "TaskMode" NOT NULL DEFAULT 'manual';

ALTER TABLE "Monitor"
DROP COLUMN "cassetteName",
DROP COLUMN "gatewayId",
DROP COLUMN "profileName",
DROP COLUMN "protocol",
DROP COLUMN "lastStatus",
ADD COLUMN "gatewayEndpointId" TEXT NOT NULL,
ADD COLUMN "cassetteId" TEXT,
ADD COLUMN "timingProfileId" TEXT,
ADD COLUMN "expectedLatencyJitter" DOUBLE PRECISION NOT NULL DEFAULT 0,
ADD COLUMN "expectedGenerationSpeedJitter" DOUBLE PRECISION NOT NULL DEFAULT 0,
ADD COLUMN "lastStatus" "MonitorStatus";

ALTER TABLE "MonitorSample"
DROP COLUMN "kind",
ADD COLUMN "kind" "MonitorSampleKind" NOT NULL,
ADD COLUMN "expectedLatencyJitter" DOUBLE PRECISION,
ADD COLUMN "expectedGenerationSpeedJitter" DOUBLE PRECISION;

ALTER TABLE "TestRun"
DROP COLUMN "trigger",
DROP COLUMN "status",
ADD COLUMN "trigger" "RunTrigger" NOT NULL DEFAULT 'manual',
ADD COLUMN "status" "RunStatus" NOT NULL DEFAULT 'Pending';

ALTER TABLE "TestRunRequest"
DROP COLUMN "phase",
ADD COLUMN "phase" "RunRequestPhase" NOT NULL,
ADD COLUMN "expectedLatencyJitter" DOUBLE PRECISION,
ADD COLUMN "expectedGenerationSpeedJitter" DOUBLE PRECISION;

CREATE UNIQUE INDEX "TestRunRequest_runId_phase_sequence_key"
ON "TestRunRequest"("runId", "phase", "sequence");

-- Normalize every business timestamp to PostgreSQL timestamptz.
ALTER TABLE "Cassette"
ALTER COLUMN "createdTime" TYPE TIMESTAMPTZ(3) USING "createdTime" AT TIME ZONE 'UTC',
ALTER COLUMN "updatedTime" TYPE TIMESTAMPTZ(3) USING "updatedTime" AT TIME ZONE 'UTC';

ALTER TABLE "CassetteEntry"
ALTER COLUMN "createdTime" TYPE TIMESTAMPTZ(3) USING "createdTime" AT TIME ZONE 'UTC';

ALTER TABLE "TimingProfile"
ALTER COLUMN "createdTime" TYPE TIMESTAMPTZ(3) USING "createdTime" AT TIME ZONE 'UTC',
ALTER COLUMN "updatedTime" TYPE TIMESTAMPTZ(3) USING "updatedTime" AT TIME ZONE 'UTC';

ALTER TABLE "Gateway"
ALTER COLUMN "createdTime" TYPE TIMESTAMPTZ(3) USING "createdTime" AT TIME ZONE 'UTC',
ALTER COLUMN "updatedTime" TYPE TIMESTAMPTZ(3) USING "updatedTime" AT TIME ZONE 'UTC';

ALTER TABLE "GatewayEndpoint"
ALTER COLUMN "createdTime" TYPE TIMESTAMPTZ(3) USING "createdTime" AT TIME ZONE 'UTC',
ALTER COLUMN "updatedTime" TYPE TIMESTAMPTZ(3) USING "updatedTime" AT TIME ZONE 'UTC';

ALTER TABLE "TestTask"
ALTER COLUMN "nextRunTime" TYPE TIMESTAMPTZ(3) USING "nextRunTime" AT TIME ZONE 'UTC',
ALTER COLUMN "lastRunTime" TYPE TIMESTAMPTZ(3) USING "lastRunTime" AT TIME ZONE 'UTC',
ALTER COLUMN "createdTime" TYPE TIMESTAMPTZ(3) USING "createdTime" AT TIME ZONE 'UTC',
ALTER COLUMN "updatedTime" TYPE TIMESTAMPTZ(3) USING "updatedTime" AT TIME ZONE 'UTC';

ALTER TABLE "Monitor"
ALTER COLUMN "nextSampleTime" TYPE TIMESTAMPTZ(3) USING "nextSampleTime" AT TIME ZONE 'UTC',
ALTER COLUMN "lastSampleTime" TYPE TIMESTAMPTZ(3) USING "lastSampleTime" AT TIME ZONE 'UTC',
ALTER COLUMN "createdTime" TYPE TIMESTAMPTZ(3) USING "createdTime" AT TIME ZONE 'UTC',
ALTER COLUMN "updatedTime" TYPE TIMESTAMPTZ(3) USING "updatedTime" AT TIME ZONE 'UTC';

ALTER TABLE "MonitorSample"
ALTER COLUMN "scheduledTime" TYPE TIMESTAMPTZ(3) USING "scheduledTime" AT TIME ZONE 'UTC',
ALTER COLUMN "startedTime" TYPE TIMESTAMPTZ(3) USING "startedTime" AT TIME ZONE 'UTC',
ALTER COLUMN "finishedTime" TYPE TIMESTAMPTZ(3) USING "finishedTime" AT TIME ZONE 'UTC';

ALTER TABLE "TestRun"
ALTER COLUMN "startedTime" TYPE TIMESTAMPTZ(3) USING "startedTime" AT TIME ZONE 'UTC',
ALTER COLUMN "finishedTime" TYPE TIMESTAMPTZ(3) USING "finishedTime" AT TIME ZONE 'UTC',
ALTER COLUMN "createdTime" TYPE TIMESTAMPTZ(3) USING "createdTime" AT TIME ZONE 'UTC';

ALTER TABLE "TestRunRequest"
ALTER COLUMN "startedTime" TYPE TIMESTAMPTZ(3) USING "startedTime" AT TIME ZONE 'UTC',
ALTER COLUMN "finishedTime" TYPE TIMESTAMPTZ(3) USING "finishedTime" AT TIME ZONE 'UTC';

-- Add normalized foreign keys.
ALTER TABLE "TestTask"
ADD CONSTRAINT "TestTask_gatewayEndpointId_fkey"
FOREIGN KEY ("gatewayEndpointId") REFERENCES "GatewayEndpoint"("id")
ON DELETE RESTRICT ON UPDATE CASCADE,
ADD CONSTRAINT "TestTask_cassetteId_fkey"
FOREIGN KEY ("cassetteId") REFERENCES "Cassette"("id")
ON DELETE RESTRICT ON UPDATE CASCADE,
ADD CONSTRAINT "TestTask_timingProfileId_fkey"
FOREIGN KEY ("timingProfileId") REFERENCES "TimingProfile"("id")
ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Monitor"
ADD CONSTRAINT "Monitor_gatewayEndpointId_fkey"
FOREIGN KEY ("gatewayEndpointId") REFERENCES "GatewayEndpoint"("id")
ON DELETE RESTRICT ON UPDATE CASCADE,
ADD CONSTRAINT "Monitor_cassetteId_fkey"
FOREIGN KEY ("cassetteId") REFERENCES "Cassette"("id")
ON DELETE RESTRICT ON UPDATE CASCADE,
ADD CONSTRAINT "Monitor_timingProfileId_fkey"
FOREIGN KEY ("timingProfileId") REFERENCES "TimingProfile"("id")
ON DELETE SET NULL ON UPDATE CASCADE;

-- Recreate indexes with stable, semantic names.
CREATE INDEX "cassetteProtocolIndex" ON "Cassette"("protocol");
CREATE INDEX "cassetteEntryRequestIndex" ON "CassetteEntry"("cassetteId", "requestPath", "requestModel");
CREATE INDEX "cassetteEntrySessionIndex" ON "CassetteEntry"("sessionId");
CREATE INDEX "gatewayEndpointProtocolIndex" ON "GatewayEndpoint"("protocol");

CREATE INDEX "testTaskEnabledNextRunIndex" ON "TestTask"("enabled", "nextRunTime");
CREATE INDEX "testTaskGatewayEndpointIndex" ON "TestTask"("gatewayEndpointId");
CREATE INDEX "testTaskCassetteIndex" ON "TestTask"("cassetteId");
CREATE INDEX "testTaskTimingProfileIndex" ON "TestTask"("timingProfileId");

CREATE INDEX "monitorEnabledNextSampleIndex" ON "Monitor"("enabled", "nextSampleTime");
CREATE INDEX "monitorGatewayEndpointIndex" ON "Monitor"("gatewayEndpointId");
CREATE INDEX "monitorCassetteIndex" ON "Monitor"("cassetteId");
CREATE INDEX "monitorTimingProfileIndex" ON "Monitor"("timingProfileId");
CREATE INDEX "monitorSampleKindStartedIndex" ON "MonitorSample"("monitorId", "kind", "startedTime");
CREATE INDEX "monitorSampleStartedIndex" ON "MonitorSample"("monitorId", "startedTime");
CREATE INDEX "monitorSampleGlobalStartedIndex" ON "MonitorSample"("startedTime");
CREATE UNIQUE INDEX "MonitorSample_monitorId_kind_sequence_key"
ON "MonitorSample"("monitorId", "kind", "sequence");

CREATE INDEX "testRunCreatedTimeIndex" ON "TestRun"("createdTime");
CREATE INDEX "testRunStatusIndex" ON "TestRun"("status");
CREATE INDEX "testRunTaskCreatedTimeIndex" ON "TestRun"("taskId", "createdTime");
CREATE INDEX "testRunGatewayIndex" ON "TestRun"("gatewayId");
CREATE INDEX "testRunRequestStartedTimeIndex" ON "TestRunRequest"("runId", "startedTime");
CREATE INDEX "testRunRequestOkIndex" ON "TestRunRequest"("runId", "ok");
