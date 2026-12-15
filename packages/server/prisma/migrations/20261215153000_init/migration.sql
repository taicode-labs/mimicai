-- CreateEnum
CREATE TYPE "DatasetSource" AS ENUM ('builtin', 'official', 'upload');

-- CreateEnum
CREATE TYPE "TaskMode" AS ENUM ('manual', 'once', 'cron');

-- CreateEnum
CREATE TYPE "RunTrigger" AS ENUM ('manual', 'schedule');

-- CreateEnum
CREATE TYPE "RunStatus" AS ENUM ('Pending', 'Running', 'Success', 'Failed', 'Cancelled');

-- CreateEnum
CREATE TYPE "MonitorStatus" AS ENUM ('Success', 'Failed', 'Error');

-- CreateEnum
CREATE TYPE "ObservationSource" AS ENUM ('Experiment', 'Monitor');

-- CreateEnum
CREATE TYPE "ObservationPhase" AS ENUM ('Baseline', 'Warmup', 'Formal', 'Monitor');

-- CreateEnum
CREATE TYPE "ExperimentUnitPhase" AS ENUM ('Warmup', 'Formal');

-- CreateEnum
CREATE TYPE "AnalysisSubjectKind" AS ENUM ('Run', 'Unit', 'Monitor', 'MonitorWindow', 'MonitorSample');

-- CreateEnum
CREATE TYPE "AnalysisValidity" AS ENUM ('Valid', 'Degraded', 'Invalid');

-- CreateTable
CREATE TABLE "Dataset" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Dataset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DatasetRevision" (
    "id" TEXT NOT NULL,
    "datasetId" TEXT NOT NULL,
    "revisionNumber" INTEGER NOT NULL,
    "description" TEXT,
    "source" "DatasetSource" NOT NULL DEFAULT 'upload',
    "version" TEXT NOT NULL,
    "protocol" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "requestPath" TEXT,
    "requestBytes" INTEGER NOT NULL DEFAULT 0,
    "responseBytes" INTEGER NOT NULL DEFAULT 0,
    "entryCount" INTEGER NOT NULL DEFAULT 0,
    "models" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DatasetRevision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DatasetEntry" (
    "id" TEXT NOT NULL,
    "revisionId" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "sessionId" TEXT,
    "requestMethod" TEXT NOT NULL DEFAULT 'POST',
    "requestPath" TEXT NOT NULL,
    "requestModel" TEXT,
    "requestHeaders" JSONB,
    "requestBody" JSONB NOT NULL,
    "responseStatus" INTEGER NOT NULL DEFAULT 200,
    "responseHeaders" JSONB,
    "responseBody" JSONB,
    "responseStream" JSONB,
    "usage" JSONB,
    "timing" JSONB,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DatasetEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TimingPreset" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "latencyMs" DOUBLE PRECISION NOT NULL,
    "generationSpeed" DOUBLE PRECISION NOT NULL,
    "latencyJitter" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "generationSpeedJitter" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "createdTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TimingPreset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExperimentSpec" (
    "id" TEXT NOT NULL,
    "lineageId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "digest" TEXT NOT NULL,
    "gatewayEndpointId" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "prompt" TEXT,
    "datasetRevisionId" TEXT,
    "timingPresetId" TEXT,
    "timingPresetName" TEXT,
    "streaming" BOOLEAN NOT NULL DEFAULT true,
    "concurrency" INTEGER NOT NULL DEFAULT 1,
    "turbo" BOOLEAN NOT NULL DEFAULT false,
    "requestsPerStage" INTEGER NOT NULL DEFAULT 10,
    "warmupRequests" INTEGER NOT NULL DEFAULT 0,
    "timeoutMs" INTEGER NOT NULL DEFAULT 120000,
    "expectedLatencyMs" DOUBLE PRECISION NOT NULL,
    "expectedLatencyJitter" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "expectedGenerationSpeed" DOUBLE PRECISION NOT NULL,
    "expectedGenerationSpeedJitter" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "baselineRequests" INTEGER NOT NULL DEFAULT 1,
    "connectionMode" TEXT NOT NULL DEFAULT 'shared-agent',
    "createdTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExperimentSpec_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Gateway" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "apiKeyCiphertext" TEXT,
    "mimicaiBaseUrl" TEXT,
    "defaultModel" TEXT,
    "builtIn" BOOLEAN NOT NULL DEFAULT false,
    "createdTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Gateway_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GatewayEndpoint" (
    "id" TEXT NOT NULL,
    "gatewayId" TEXT NOT NULL,
    "protocol" TEXT NOT NULL,
    "baseUrl" TEXT NOT NULL,
    "createdTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GatewayEndpoint_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TestTask" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "experimentSpecId" TEXT NOT NULL,
    "builtIn" BOOLEAN NOT NULL DEFAULT false,
    "mode" "TaskMode" NOT NULL DEFAULT 'manual',
    "cron" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "nextRunTime" TIMESTAMPTZ(3),
    "lastRunTime" TIMESTAMPTZ(3),
    "createdTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TestTask_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Monitor" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "experimentSpecId" TEXT NOT NULL,
    "intervalMs" INTEGER NOT NULL DEFAULT 60000,
    "windowDays" INTEGER NOT NULL DEFAULT 7,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "nextSampleTime" TIMESTAMPTZ(3),
    "lastSampleTime" TIMESTAMPTZ(3),
    "lastStatus" "MonitorStatus",
    "lastErrorCode" TEXT,
    "createdTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Monitor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExperimentRun" (
    "id" TEXT NOT NULL,
    "taskId" TEXT,
    "taskName" TEXT NOT NULL,
    "experimentSpecId" TEXT NOT NULL,
    "environment" JSONB NOT NULL,
    "environmentFingerprint" TEXT NOT NULL,
    "trigger" "RunTrigger" NOT NULL DEFAULT 'manual',
    "status" "RunStatus" NOT NULL DEFAULT 'Pending',
    "startedTime" TIMESTAMPTZ(3),
    "finishedTime" TIMESTAMPTZ(3),
    "errorMessage" TEXT,
    "createdTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExperimentRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExperimentUnit" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "phase" "ExperimentUnitPhase" NOT NULL,
    "stage" TEXT NOT NULL,
    "concurrency" INTEGER,
    "connectionMode" TEXT NOT NULL,
    "protocol" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "streaming" BOOLEAN NOT NULL,
    "requestShapeDigest" TEXT NOT NULL,
    "createdTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExperimentUnit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Observation" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "scopeKey" TEXT NOT NULL,
    "source" "ObservationSource" NOT NULL,
    "phase" "ObservationPhase" NOT NULL,
    "runId" TEXT,
    "unitId" TEXT,
    "monitorId" TEXT,
    "sequence" INTEGER NOT NULL,
    "scheduledTime" TIMESTAMPTZ(3),
    "offsetMs" DOUBLE PRECISION,
    "batchId" TEXT NOT NULL,
    "stage" TEXT NOT NULL,
    "concurrency" INTEGER,
    "connectionMode" TEXT NOT NULL,
    "protocol" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "streaming" BOOLEAN NOT NULL,
    "requestShapeDigest" TEXT NOT NULL,
    "requestDigest" TEXT NOT NULL,
    "contextDigest" TEXT NOT NULL,
    "planId" TEXT,
    "planDigest" TEXT,
    "planProtocol" TEXT,
    "planSource" TEXT,
    "planStreaming" BOOLEAN,
    "planAssociationValid" BOOLEAN,
    "planTiming" JSONB,
    "planExpiresAtMs" DOUBLE PRECISION,
    "startedTime" TIMESTAMPTZ(3) NOT NULL,
    "finishedTime" TIMESTAMPTZ(3) NOT NULL,
    "requestBytes" INTEGER NOT NULL DEFAULT 0,
    "responseBytes" INTEGER NOT NULL DEFAULT 0,
    "statusCode" INTEGER,
    "ok" BOOLEAN NOT NULL,
    "latencyMs" DOUBLE PRECISION,
    "latencySource" TEXT,
    "totalDurationMs" DOUBLE PRECISION NOT NULL,
    "firstByteMs" DOUBLE PRECISION,
    "firstContentMs" DOUBLE PRECISION,
    "lastChunkMs" DOUBLE PRECISION,
    "responseHeadersMs" DOUBLE PRECISION,
    "generationDurationMs" DOUBLE PRECISION,
    "inputUnits" INTEGER,
    "outputUnits" INTEGER,
    "generationSpeed" DOUBLE PRECISION,
    "throughputSpeed" DOUBLE PRECISION,
    "issues" JSONB NOT NULL DEFAULT '[]',
    "errorCode" TEXT,
    "metadata" JSONB,
    "createdTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Observation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ObservationEvent" (
    "id" TEXT NOT NULL,
    "observationId" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "atMs" DOUBLE PRECISION NOT NULL,
    "wallTime" TIMESTAMPTZ(3) NOT NULL,
    "bytes" INTEGER,
    "outputUnits" INTEGER,
    "metadata" JSONB,

    CONSTRAINT "ObservationEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InstrumentSample" (
    "id" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "processId" TEXT,
    "runId" TEXT,
    "recordedTime" TIMESTAMPTZ(3) NOT NULL,
    "eventLoopDelayMs" DOUBLE PRECISION,
    "timerDriftMs" DOUBLE PRECISION,
    "queueDepth" INTEGER,
    "writeLatencyMs" DOUBLE PRECISION,
    "metadata" JSONB,
    "createdTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InstrumentSample_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AnalysisResult" (
    "id" TEXT NOT NULL,
    "subjectKind" "AnalysisSubjectKind" NOT NULL,
    "subjectId" TEXT NOT NULL,
    "runId" TEXT,
    "unitId" TEXT,
    "monitorId" TEXT,
    "windowDays" INTEGER NOT NULL DEFAULT 0,
    "windowStart" TIMESTAMPTZ(3),
    "windowEnd" TIMESTAMPTZ(3),
    "methodologyVersion" TEXT NOT NULL,
    "inputDigest" TEXT NOT NULL,
    "validity" "AnalysisValidity" NOT NULL,
    "validityReasons" JSONB NOT NULL DEFAULT '[]',
    "gatewayLatencyMs" DOUBLE PRECISION,
    "gatewayLatencyLowerMs" DOUBLE PRECISION,
    "gatewayLatencyUpperMs" DOUBLE PRECISION,
    "gatewayLatencyStandardErrorMs" DOUBLE PRECISION,
    "gatewayLatencyConfidenceLevel" DOUBLE PRECISION,
    "formalSampleSize" INTEGER,
    "baselineSampleSize" INTEGER,
    "baselineMeanMs" DOUBLE PRECISION,
    "baselineDispersionMs" DOUBLE PRECISION,
    "generationSpeedLoss" DOUBLE PRECISION,
    "generationSpeedLossLower" DOUBLE PRECISION,
    "generationSpeedLossUpper" DOUBLE PRECISION,
    "throughputSpeedLoss" DOUBLE PRECISION,
    "throughputSpeedLossLower" DOUBLE PRECISION,
    "throughputSpeedLossUpper" DOUBLE PRECISION,
    "counts" JSONB,
    "result" JSONB NOT NULL,
    "computedAt" TIMESTAMPTZ(3) NOT NULL,
    "createdTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AnalysisResult_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Dataset_name_key" ON "Dataset"("name");

-- CreateIndex
CREATE INDEX "datasetRevisionProtocolIndex" ON "DatasetRevision"("protocol");

-- CreateIndex
CREATE INDEX "datasetRevisionCreatedIndex" ON "DatasetRevision"("datasetId", "createdTime");

-- CreateIndex
CREATE UNIQUE INDEX "DatasetRevision_datasetId_revisionNumber_key" ON "DatasetRevision"("datasetId", "revisionNumber");

-- CreateIndex
CREATE UNIQUE INDEX "DatasetRevision_datasetId_version_key" ON "DatasetRevision"("datasetId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "DatasetRevision_datasetId_sha256_key" ON "DatasetRevision"("datasetId", "sha256");

-- CreateIndex
CREATE INDEX "datasetEntryRequestIndex" ON "DatasetEntry"("revisionId", "requestPath", "requestModel");

-- CreateIndex
CREATE INDEX "datasetEntrySessionIndex" ON "DatasetEntry"("sessionId");

-- CreateIndex
CREATE UNIQUE INDEX "DatasetEntry_revisionId_sequence_key" ON "DatasetEntry"("revisionId", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "TimingPreset_name_key" ON "TimingPreset"("name");

-- CreateIndex
CREATE INDEX "experimentSpecGatewayEndpointIndex" ON "ExperimentSpec"("gatewayEndpointId");

-- CreateIndex
CREATE INDEX "experimentSpecDatasetRevisionIndex" ON "ExperimentSpec"("datasetRevisionId");

-- CreateIndex
CREATE INDEX "experimentSpecDigestIndex" ON "ExperimentSpec"("digest");

-- CreateIndex
CREATE UNIQUE INDEX "ExperimentSpec_lineageId_version_key" ON "ExperimentSpec"("lineageId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "ExperimentSpec_lineageId_digest_key" ON "ExperimentSpec"("lineageId", "digest");

-- CreateIndex
CREATE UNIQUE INDEX "Gateway_name_key" ON "Gateway"("name");

-- CreateIndex
CREATE INDEX "gatewayEndpointProtocolIndex" ON "GatewayEndpoint"("protocol");

-- CreateIndex
CREATE UNIQUE INDEX "GatewayEndpoint_gatewayId_protocol_key" ON "GatewayEndpoint"("gatewayId", "protocol");

-- CreateIndex
CREATE UNIQUE INDEX "TestTask_name_key" ON "TestTask"("name");

-- CreateIndex
CREATE INDEX "testTaskEnabledNextRunIndex" ON "TestTask"("enabled", "nextRunTime");

-- CreateIndex
CREATE INDEX "testTaskExperimentSpecIndex" ON "TestTask"("experimentSpecId");

-- CreateIndex
CREATE UNIQUE INDEX "Monitor_name_key" ON "Monitor"("name");

-- CreateIndex
CREATE INDEX "monitorEnabledNextSampleIndex" ON "Monitor"("enabled", "nextSampleTime");

-- CreateIndex
CREATE INDEX "monitorExperimentSpecIndex" ON "Monitor"("experimentSpecId");

-- CreateIndex
CREATE INDEX "experimentRunCreatedTimeIndex" ON "ExperimentRun"("createdTime");

-- CreateIndex
CREATE INDEX "experimentRunStatusIndex" ON "ExperimentRun"("status");

-- CreateIndex
CREATE INDEX "experimentRunTaskCreatedTimeIndex" ON "ExperimentRun"("taskId", "createdTime");

-- CreateIndex
CREATE INDEX "experimentRunSpecIndex" ON "ExperimentRun"("experimentSpecId");

-- CreateIndex
CREATE INDEX "experimentRunEnvironmentIndex" ON "ExperimentRun"("environmentFingerprint");

-- CreateIndex
CREATE INDEX "experimentUnitRunPhaseIndex" ON "ExperimentUnit"("runId", "phase");

-- CreateIndex
CREATE UNIQUE INDEX "ExperimentUnit_runId_key_key" ON "ExperimentUnit"("runId", "key");

-- CreateIndex
CREATE UNIQUE INDEX "Observation_requestId_key" ON "Observation"("requestId");

-- CreateIndex
CREATE UNIQUE INDEX "Observation_scopeKey_key" ON "Observation"("scopeKey");

-- CreateIndex
CREATE INDEX "observationRunStartedIndex" ON "Observation"("runId", "startedTime");

-- CreateIndex
CREATE INDEX "observationMonitorStartedIndex" ON "Observation"("monitorId", "startedTime");

-- CreateIndex
CREATE INDEX "observationUnitStartedIndex" ON "Observation"("unitId", "startedTime");

-- CreateIndex
CREATE INDEX "observationSourcePhaseIndex" ON "Observation"("source", "phase");

-- CreateIndex
CREATE INDEX "observationRequestShapeIndex" ON "Observation"("requestShapeDigest");

-- CreateIndex
CREATE UNIQUE INDEX "Observation_runId_phase_sequence_key" ON "Observation"("runId", "phase", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "Observation_monitorId_phase_sequence_key" ON "Observation"("monitorId", "phase", "sequence");

-- CreateIndex
CREATE INDEX "observationEventAtMsIndex" ON "ObservationEvent"("observationId", "atMs");

-- CreateIndex
CREATE UNIQUE INDEX "ObservationEvent_observationId_sequence_key" ON "ObservationEvent"("observationId", "sequence");

-- CreateIndex
CREATE INDEX "instrumentSampleRoleRecordedIndex" ON "InstrumentSample"("role", "recordedTime");

-- CreateIndex
CREATE INDEX "instrumentSampleRunRecordedIndex" ON "InstrumentSample"("runId", "recordedTime");

-- CreateIndex
CREATE INDEX "analysisResultSubjectComputedIndex" ON "AnalysisResult"("subjectKind", "subjectId", "computedAt");

-- CreateIndex
CREATE INDEX "analysisResultRunKindIndex" ON "AnalysisResult"("runId", "subjectKind");

-- CreateIndex
CREATE INDEX "analysisResultUnitComputedIndex" ON "AnalysisResult"("unitId", "computedAt");

-- CreateIndex
CREATE INDEX "analysisResultMonitorWindowIndex" ON "AnalysisResult"("monitorId", "windowDays", "computedAt");

-- CreateIndex
CREATE UNIQUE INDEX "AnalysisResult_subjectKind_subjectId_windowDays_methodology_key" ON "AnalysisResult"("subjectKind", "subjectId", "windowDays", "methodologyVersion", "inputDigest");

-- AddForeignKey
ALTER TABLE "DatasetRevision" ADD CONSTRAINT "DatasetRevision_datasetId_fkey" FOREIGN KEY ("datasetId") REFERENCES "Dataset"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DatasetEntry" ADD CONSTRAINT "DatasetEntry_revisionId_fkey" FOREIGN KEY ("revisionId") REFERENCES "DatasetRevision"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExperimentSpec" ADD CONSTRAINT "ExperimentSpec_gatewayEndpointId_fkey" FOREIGN KEY ("gatewayEndpointId") REFERENCES "GatewayEndpoint"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExperimentSpec" ADD CONSTRAINT "ExperimentSpec_datasetRevisionId_fkey" FOREIGN KEY ("datasetRevisionId") REFERENCES "DatasetRevision"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GatewayEndpoint" ADD CONSTRAINT "GatewayEndpoint_gatewayId_fkey" FOREIGN KEY ("gatewayId") REFERENCES "Gateway"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TestTask" ADD CONSTRAINT "TestTask_experimentSpecId_fkey" FOREIGN KEY ("experimentSpecId") REFERENCES "ExperimentSpec"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Monitor" ADD CONSTRAINT "Monitor_experimentSpecId_fkey" FOREIGN KEY ("experimentSpecId") REFERENCES "ExperimentSpec"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExperimentRun" ADD CONSTRAINT "ExperimentRun_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "TestTask"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExperimentRun" ADD CONSTRAINT "ExperimentRun_experimentSpecId_fkey" FOREIGN KEY ("experimentSpecId") REFERENCES "ExperimentSpec"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExperimentUnit" ADD CONSTRAINT "ExperimentUnit_runId_fkey" FOREIGN KEY ("runId") REFERENCES "ExperimentRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Observation" ADD CONSTRAINT "Observation_runId_fkey" FOREIGN KEY ("runId") REFERENCES "ExperimentRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Observation" ADD CONSTRAINT "Observation_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "ExperimentUnit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Observation" ADD CONSTRAINT "Observation_monitorId_fkey" FOREIGN KEY ("monitorId") REFERENCES "Monitor"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ObservationEvent" ADD CONSTRAINT "ObservationEvent_observationId_fkey" FOREIGN KEY ("observationId") REFERENCES "Observation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnalysisResult" ADD CONSTRAINT "AnalysisResult_runId_fkey" FOREIGN KEY ("runId") REFERENCES "ExperimentRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnalysisResult" ADD CONSTRAINT "AnalysisResult_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "ExperimentUnit"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnalysisResult" ADD CONSTRAINT "AnalysisResult_monitorId_fkey" FOREIGN KEY ("monitorId") REFERENCES "Monitor"("id") ON DELETE CASCADE ON UPDATE CASCADE;
