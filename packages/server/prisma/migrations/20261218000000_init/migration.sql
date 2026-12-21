-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "mimicai";

-- CreateEnum
CREATE TYPE "DatasetSource" AS ENUM ('builtin', 'official', 'upload');

-- CreateEnum
CREATE TYPE "ResponseSource" AS ENUM ('generated', 'sample');

-- CreateEnum
CREATE TYPE "TaskMode" AS ENUM ('manual', 'once', 'cron');

-- CreateEnum
CREATE TYPE "ExecutionTrigger" AS ENUM ('manual', 'schedule');

-- CreateEnum
CREATE TYPE "RunStatus" AS ENUM ('Pending', 'Running', 'Success', 'Failed', 'Cancelled');

-- CreateEnum
CREATE TYPE "MonitorStatus" AS ENUM ('Success', 'Failed', 'Error');

-- CreateEnum
CREATE TYPE "ObservationSource" AS ENUM ('Experiment', 'Monitor');

-- CreateEnum
CREATE TYPE "ObservationPhase" AS ENUM ('Probe', 'Formal', 'Monitor');

-- CreateEnum
CREATE TYPE "ProbeEndpoint" AS ENUM ('TargetGateway', 'MimicaiService');

-- CreateEnum
CREATE TYPE "GatewayAvailability" AS ENUM ('Available', 'GatewayFailed', 'SimulatorUnavailable', 'MeasurementInvalid', 'NotSent', 'Interrupted', 'Inconclusive', 'NotApplicable');

-- CreateEnum
CREATE TYPE "ComparisonGroupPurpose" AS ENUM ('Startup', 'Measurement');

-- CreateEnum
CREATE TYPE "AnalysisSubjectKind" AS ENUM ('Run', 'Unit', 'Monitor', 'MonitorWindow', 'MonitorSample');

-- CreateEnum
CREATE TYPE "AnalysisValidity" AS ENUM ('Valid', 'Degraded', 'Invalid');

-- CreateEnum
CREATE TYPE "IssueSeverity" AS ENUM ('Warning', 'Error');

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
    "models" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "source" "DatasetSource" NOT NULL DEFAULT 'upload',
    "version" TEXT NOT NULL,
    "protocol" TEXT NOT NULL,
    "loadShape" JSONB,
    "description" TEXT,
    "requestPath" TEXT,
    "sha256" TEXT NOT NULL,
    "entryCount" INTEGER NOT NULL DEFAULT 0,
    "requestBytes" INTEGER NOT NULL DEFAULT 0,
    "responseBytes" INTEGER NOT NULL DEFAULT 0,
    "createdTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DatasetRevision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DatasetEntry" (
    "id" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "sessionId" TEXT,
    "revisionId" TEXT NOT NULL,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "requestPath" TEXT NOT NULL,
    "requestModel" TEXT,
    "requestMethod" TEXT NOT NULL DEFAULT 'POST',
    "requestBody" JSONB NOT NULL,
    "requestHeaders" JSONB,
    "createdTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DatasetEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DatasetResponse" (
    "id" TEXT NOT NULL,
    "entryId" TEXT NOT NULL,
    "body" JSONB,
    "usage" JSONB,
    "stream" JSONB,
    "timing" JSONB,
    "headers" JSONB,
    "statusCode" INTEGER NOT NULL DEFAULT 200,
    "createdTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DatasetResponse_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TimingPreset" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "latencyJitter" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "generationSpeed" DOUBLE PRECISION NOT NULL,
    "latencyMilliseconds" DOUBLE PRECISION NOT NULL,
    "generationSpeedJitter" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "createdTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TimingPreset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExperimentSpecification" (
    "id" TEXT NOT NULL,
    "lineageId" TEXT NOT NULL,
    "responseSampleId" TEXT,
    "gatewayEndpointId" TEXT NOT NULL,
    "requestDatasetRevisionId" TEXT,
    "digest" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "responseSource" "ResponseSource" NOT NULL DEFAULT 'generated',
    "requestConfiguration" JSONB NOT NULL,
    "executionConfiguration" JSONB NOT NULL,
    "measurementConfiguration" JSONB NOT NULL,
    "createdTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExperimentSpecification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Gateway" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "builtIn" BOOLEAN NOT NULL DEFAULT false,
    "description" TEXT,
    "defaultModel" TEXT,
    "mimicaiBaseUrl" TEXT,
    "apiKeyCiphertext" TEXT,
    "createdTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedTime" TIMESTAMPTZ(3),

    CONSTRAINT "Gateway_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GatewayEndpoint" (
    "id" TEXT NOT NULL,
    "gatewayId" TEXT NOT NULL,
    "baseUrl" TEXT NOT NULL,
    "protocol" TEXT NOT NULL,
    "createdTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GatewayEndpoint_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TestTask" (
    "id" TEXT NOT NULL,
    "experimentSpecificationId" TEXT NOT NULL,
    "mode" "TaskMode" NOT NULL DEFAULT 'manual',
    "name" TEXT NOT NULL,
    "builtIn" BOOLEAN NOT NULL DEFAULT false,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "runTime" TIMESTAMPTZ(3),
    "description" TEXT,
    "cronExpression" TEXT,
    "createdTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "nextRunTime" TIMESTAMPTZ(3),
    "updatedTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TestTask_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Monitor" (
    "id" TEXT NOT NULL,
    "experimentSpecificationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "builtIn" BOOLEAN NOT NULL DEFAULT false,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "lastStatus" "MonitorStatus",
    "windowDays" INTEGER NOT NULL DEFAULT 7,
    "description" TEXT,
    "lastErrorCode" TEXT,
    "intervalMilliseconds" INTEGER NOT NULL DEFAULT 60000,
    "createdTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSampleTime" TIMESTAMPTZ(3),
    "nextSampleTime" TIMESTAMPTZ(3),

    CONSTRAINT "Monitor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MonitorScheduleInterval" (
    "id" TEXT NOT NULL,
    "monitorId" TEXT NOT NULL,
    "intervalMilliseconds" INTEGER NOT NULL,
    "endTime" TIMESTAMPTZ(3),
    "startTime" TIMESTAMPTZ(3) NOT NULL,
    "createdTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MonitorScheduleInterval_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MonitorGap" (
    "id" TEXT NOT NULL,
    "monitorId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "errorCode" TEXT,
    "endTime" TIMESTAMPTZ(3) NOT NULL,
    "startTime" TIMESTAMPTZ(3) NOT NULL,
    "createdTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MonitorGap_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExperimentRun" (
    "id" TEXT NOT NULL,
    "taskId" TEXT,
    "experimentSpecificationId" TEXT NOT NULL,
    "status" "RunStatus" NOT NULL DEFAULT 'Pending',
    "trigger" "ExecutionTrigger" NOT NULL DEFAULT 'manual',
    "taskName" TEXT NOT NULL,
    "environment" JSONB NOT NULL,
    "environmentFingerprint" TEXT NOT NULL,
    "errorMessage" TEXT,
    "createdTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedTime" TIMESTAMPTZ(3),
    "finishedTime" TIMESTAMPTZ(3),

    CONSTRAINT "ExperimentRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ComparisonGroup" (
    "id" TEXT NOT NULL,
    "runId" TEXT,
    "monitorId" TEXT,
    "batchId" TEXT NOT NULL,
    "purpose" "ComparisonGroupPurpose" NOT NULL,
    "sequence" INTEGER NOT NULL,
    "createdTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedTime" TIMESTAMPTZ(3) NOT NULL,
    "scheduledTime" TIMESTAMPTZ(3),

    CONSTRAINT "ComparisonGroup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RunListProjection" (
    "runId" TEXT NOT NULL,
    "turbo" JSONB,
    "conclusion" JSONB NOT NULL,
    "requestCount" INTEGER NOT NULL DEFAULT 0,
    "probeRequestCount" INTEGER NOT NULL DEFAULT 0,
    "formalRequestCount" INTEGER NOT NULL DEFAULT 0,
    "computedTime" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "RunListProjection_pkey" PRIMARY KEY ("runId")
);

-- CreateTable
CREATE TABLE "MonitorListProjection" (
    "monitorId" TEXT NOT NULL,
    "windowDays" INTEGER NOT NULL,
    "trend" JSONB NOT NULL,
    "summary" JSONB NOT NULL,
    "coverage" JSONB NOT NULL,
    "conclusion" JSONB NOT NULL,
    "windowEnd" TIMESTAMPTZ(3) NOT NULL,
    "windowStart" TIMESTAMPTZ(3) NOT NULL,
    "computedTime" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "MonitorListProjection_pkey" PRIMARY KEY ("monitorId")
);

-- CreateTable
CREATE TABLE "ExperimentUnit" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "stage" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "protocol" TEXT NOT NULL,
    "streaming" BOOLEAN NOT NULL,
    "concurrency" INTEGER,
    "requestDigest" TEXT NOT NULL,
    "connectionMode" TEXT NOT NULL,
    "createdTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExperimentUnit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Observation" (
    "id" TEXT NOT NULL,
    "runId" TEXT,
    "unitId" TEXT,
    "batchId" TEXT NOT NULL,
    "scopeKey" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "monitorId" TEXT,
    "requestId" TEXT NOT NULL,
    "comparisonGroupId" TEXT,
    "path" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "phase" "ObservationPhase" NOT NULL,
    "stage" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "source" "ObservationSource" NOT NULL,
    "trigger" "ExecutionTrigger" NOT NULL,
    "metadata" JSONB,
    "protocol" TEXT NOT NULL,
    "streaming" BOOLEAN NOT NULL,
    "concurrency" INTEGER,
    "contextDigest" TEXT NOT NULL,
    "probeEndpoint" "ProbeEndpoint",
    "requestDigest" TEXT NOT NULL,
    "connectionMode" TEXT NOT NULL,
    "errorCode" TEXT,
    "succeeded" BOOLEAN NOT NULL,
    "statusCode" INTEGER,
    "requestBytes" INTEGER NOT NULL DEFAULT 0,
    "responseBytes" INTEGER NOT NULL DEFAULT 0,
    "gatewayAvailability" "GatewayAvailability" NOT NULL DEFAULT 'Inconclusive',
    "createdTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedTime" TIMESTAMPTZ(3) NOT NULL,
    "finishedTime" TIMESTAMPTZ(3) NOT NULL,
    "scheduledTime" TIMESTAMPTZ(3),

    CONSTRAINT "Observation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ObservationPlan" (
    "id" TEXT NOT NULL,
    "observationId" TEXT NOT NULL,
    "simulationPlanId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "requestProtocol" TEXT NOT NULL,
    "responseProtocol" TEXT,
    "expectedResponseProtocol" TEXT,
    "streaming" BOOLEAN NOT NULL,
    "inputUnits" INTEGER,
    "outputUnits" INTEGER NOT NULL,
    "generationSpeed" DOUBLE PRECISION NOT NULL,
    "associationValid" BOOLEAN NOT NULL,
    "latencyMilliseconds" DOUBLE PRECISION NOT NULL,
    "simulationPlanDigest" TEXT NOT NULL,
    "expireTime" TIMESTAMPTZ(3) NOT NULL,
    "totalDurationMilliseconds" DOUBLE PRECISION NOT NULL,
    "generationDurationMilliseconds" DOUBLE PRECISION NOT NULL,
    "createdTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ObservationPlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ObservationTiming" (
    "id" TEXT NOT NULL,
    "observationId" TEXT NOT NULL,
    "latencySource" TEXT,
    "offsetMilliseconds" DOUBLE PRECISION,
    "latencyMilliseconds" DOUBLE PRECISION,
    "firstByteMilliseconds" DOUBLE PRECISION,
    "lastChunkMilliseconds" DOUBLE PRECISION,
    "firstContentMilliseconds" DOUBLE PRECISION,
    "totalDurationMilliseconds" DOUBLE PRECISION NOT NULL,
    "responseHeadersMilliseconds" DOUBLE PRECISION,
    "generationDurationMilliseconds" DOUBLE PRECISION,
    "createdTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ObservationTiming_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ObservationUsage" (
    "id" TEXT NOT NULL,
    "observationId" TEXT NOT NULL,
    "inputUnits" INTEGER,
    "outputUnits" INTEGER,
    "generationSpeed" DOUBLE PRECISION,
    "throughputSpeed" DOUBLE PRECISION,
    "createdTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ObservationUsage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ObservationIssue" (
    "id" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "observationId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "message" TEXT,
    "severity" "IssueSeverity" NOT NULL,
    "createdTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ObservationIssue_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ObservationEvent" (
    "id" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "observationId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "bytes" INTEGER,
    "metadata" JSONB,
    "outputUnits" INTEGER,
    "elapsedMilliseconds" DOUBLE PRECISION NOT NULL,
    "wallTime" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ObservationEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InstrumentSample" (
    "id" TEXT NOT NULL,
    "runId" TEXT,
    "monitorId" TEXT,
    "processId" TEXT,
    "role" TEXT NOT NULL,
    "metadata" JSONB,
    "queueDepth" INTEGER,
    "timerDriftMilliseconds" DOUBLE PRECISION,
    "writeLatencyMilliseconds" DOUBLE PRECISION,
    "eventLoopDelayMilliseconds" DOUBLE PRECISION,
    "createdTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "recordedTime" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "InstrumentSample_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AnalysisResult" (
    "id" TEXT NOT NULL,
    "runId" TEXT,
    "unitId" TEXT,
    "monitorId" TEXT,
    "subjectId" TEXT NOT NULL,
    "subjectKind" "AnalysisSubjectKind" NOT NULL,
    "windowDays" INTEGER NOT NULL DEFAULT 0,
    "methodologyVersion" TEXT NOT NULL,
    "result" JSONB NOT NULL,
    "validity" "AnalysisValidity" NOT NULL,
    "inputDigest" TEXT NOT NULL,
    "windowEnd" TIMESTAMPTZ(3),
    "createdTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "windowStart" TIMESTAMPTZ(3),
    "computedTime" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "AnalysisResult_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AnalysisValidityReason" (
    "id" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "analysisResultId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "severity" "IssueSeverity" NOT NULL,
    "createdTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AnalysisValidityReason_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MimicaiServiceLatencyAnalysis" (
    "id" TEXT NOT NULL,
    "analysisResultId" TEXT NOT NULL,
    "sampleSize" INTEGER,
    "confidenceLevel" DOUBLE PRECISION,
    "degreesOfFreedom" DOUBLE PRECISION,
    "lowerMilliseconds" DOUBLE PRECISION,
    "upperMilliseconds" DOUBLE PRECISION,
    "estimateMilliseconds" DOUBLE PRECISION NOT NULL,
    "standardErrorMilliseconds" DOUBLE PRECISION,
    "createdTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MimicaiServiceLatencyAnalysis_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GatewayEmptyLatencyAnalysis" (
    "id" TEXT NOT NULL,
    "analysisResultId" TEXT NOT NULL,
    "sampleSize" INTEGER,
    "confidenceLevel" DOUBLE PRECISION,
    "degreesOfFreedom" DOUBLE PRECISION,
    "lowerMilliseconds" DOUBLE PRECISION,
    "upperMilliseconds" DOUBLE PRECISION,
    "estimateMilliseconds" DOUBLE PRECISION NOT NULL,
    "standardErrorMilliseconds" DOUBLE PRECISION,
    "createdTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GatewayEmptyLatencyAnalysis_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GatewayPayloadLatencyAnalysis" (
    "id" TEXT NOT NULL,
    "analysisResultId" TEXT NOT NULL,
    "sampleSize" INTEGER,
    "confidenceLevel" DOUBLE PRECISION,
    "degreesOfFreedom" DOUBLE PRECISION,
    "lowerMilliseconds" DOUBLE PRECISION,
    "upperMilliseconds" DOUBLE PRECISION,
    "estimateMilliseconds" DOUBLE PRECISION NOT NULL,
    "standardErrorMilliseconds" DOUBLE PRECISION,
    "createdTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GatewayPayloadLatencyAnalysis_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GatewayLatencyAnalysis" (
    "id" TEXT NOT NULL,
    "analysisResultId" TEXT NOT NULL,
    "sampleSize" INTEGER,
    "confidenceLevel" DOUBLE PRECISION,
    "degreesOfFreedom" DOUBLE PRECISION,
    "lowerMilliseconds" DOUBLE PRECISION,
    "upperMilliseconds" DOUBLE PRECISION,
    "estimateMilliseconds" DOUBLE PRECISION NOT NULL,
    "standardErrorMilliseconds" DOUBLE PRECISION,
    "createdTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GatewayLatencyAnalysis_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GatewayDurationAnalysis" (
    "id" TEXT NOT NULL,
    "analysisResultId" TEXT NOT NULL,
    "sampleSize" INTEGER,
    "confidenceLevel" DOUBLE PRECISION,
    "degreesOfFreedom" DOUBLE PRECISION,
    "lowerMilliseconds" DOUBLE PRECISION,
    "upperMilliseconds" DOUBLE PRECISION,
    "estimateMilliseconds" DOUBLE PRECISION NOT NULL,
    "standardErrorMilliseconds" DOUBLE PRECISION,
    "createdTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GatewayDurationAnalysis_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GenerationSpeedLossAnalysis" (
    "id" TEXT NOT NULL,
    "analysisResultId" TEXT NOT NULL,
    "lowerRatio" DOUBLE PRECISION,
    "sampleSize" INTEGER,
    "upperRatio" DOUBLE PRECISION,
    "estimateRatio" DOUBLE PRECISION NOT NULL,
    "confidenceLevel" DOUBLE PRECISION,
    "degreesOfFreedom" DOUBLE PRECISION,
    "standardErrorRatio" DOUBLE PRECISION,
    "createdTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GenerationSpeedLossAnalysis_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ThroughputSpeedLossAnalysis" (
    "id" TEXT NOT NULL,
    "analysisResultId" TEXT NOT NULL,
    "lowerRatio" DOUBLE PRECISION,
    "sampleSize" INTEGER,
    "upperRatio" DOUBLE PRECISION,
    "estimateRatio" DOUBLE PRECISION NOT NULL,
    "confidenceLevel" DOUBLE PRECISION,
    "degreesOfFreedom" DOUBLE PRECISION,
    "standardErrorRatio" DOUBLE PRECISION,
    "createdTime" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ThroughputSpeedLossAnalysis_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Dataset_name_key" ON "Dataset"("name");

-- CreateIndex
CREATE INDEX "datasetRevisionCreatedIndex" ON "DatasetRevision"("datasetId", "createdTime");

-- CreateIndex
CREATE INDEX "datasetRevisionProtocolIndex" ON "DatasetRevision"("protocol");

-- CreateIndex
CREATE UNIQUE INDEX "DatasetRevision_datasetId_revisionNumber_key" ON "DatasetRevision"("datasetId", "revisionNumber");

-- CreateIndex
CREATE UNIQUE INDEX "DatasetRevision_datasetId_sha256_key" ON "DatasetRevision"("datasetId", "sha256");

-- CreateIndex
CREATE UNIQUE INDEX "DatasetRevision_datasetId_version_key" ON "DatasetRevision"("datasetId", "version");

-- CreateIndex
CREATE INDEX "datasetEntryRequestIndex" ON "DatasetEntry"("revisionId", "requestPath", "requestModel");

-- CreateIndex
CREATE INDEX "datasetEntrySessionIndex" ON "DatasetEntry"("sessionId");

-- CreateIndex
CREATE UNIQUE INDEX "DatasetEntry_revisionId_sequence_key" ON "DatasetEntry"("revisionId", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "DatasetResponse_entryId_key" ON "DatasetResponse"("entryId");

-- CreateIndex
CREATE UNIQUE INDEX "TimingPreset_name_key" ON "TimingPreset"("name");

-- CreateIndex
CREATE INDEX "experimentSpecificationRequestDatasetRevisionIndex" ON "ExperimentSpecification"("requestDatasetRevisionId");

-- CreateIndex
CREATE INDEX "experimentSpecificationResponseSampleIndex" ON "ExperimentSpecification"("responseSampleId");

-- CreateIndex
CREATE INDEX "experimentSpecificationDigestIndex" ON "ExperimentSpecification"("digest");

-- CreateIndex
CREATE INDEX "experimentSpecificationGatewayEndpointIndex" ON "ExperimentSpecification"("gatewayEndpointId");

-- CreateIndex
CREATE UNIQUE INDEX "ExperimentSpecification_lineageId_digest_key" ON "ExperimentSpecification"("lineageId", "digest");

-- CreateIndex
CREATE UNIQUE INDEX "ExperimentSpecification_lineageId_version_key" ON "ExperimentSpecification"("lineageId", "version");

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
CREATE INDEX "testTaskExperimentSpecificationIndex" ON "TestTask"("experimentSpecificationId");

-- CreateIndex
CREATE UNIQUE INDEX "Monitor_name_key" ON "Monitor"("name");

-- CreateIndex
CREATE INDEX "monitorEnabledNextSampleIndex" ON "Monitor"("enabled", "nextSampleTime");

-- CreateIndex
CREATE INDEX "monitorExperimentSpecificationIndex" ON "Monitor"("experimentSpecificationId");

-- CreateIndex
CREATE INDEX "monitorScheduleIntervalEndIndex" ON "MonitorScheduleInterval"("monitorId", "endTime");

-- CreateIndex
CREATE INDEX "monitorScheduleIntervalStartIndex" ON "MonitorScheduleInterval"("monitorId", "startTime");

-- CreateIndex
CREATE INDEX "monitorGapEndIndex" ON "MonitorGap"("monitorId", "endTime");

-- CreateIndex
CREATE INDEX "monitorGapStartIndex" ON "MonitorGap"("monitorId", "startTime");

-- CreateIndex
CREATE INDEX "experimentRunCreatedTimeIndex" ON "ExperimentRun"("createdTime");

-- CreateIndex
CREATE INDEX "experimentRunEnvironmentIndex" ON "ExperimentRun"("environmentFingerprint");

-- CreateIndex
CREATE INDEX "experimentRunExperimentSpecificationIndex" ON "ExperimentRun"("experimentSpecificationId");

-- CreateIndex
CREATE INDEX "experimentRunStatusIndex" ON "ExperimentRun"("status");

-- CreateIndex
CREATE INDEX "experimentRunTaskCreatedTimeIndex" ON "ExperimentRun"("taskId", "createdTime");

-- CreateIndex
CREATE INDEX "comparisonGroupMonitorPurposeStartedIndex" ON "ComparisonGroup"("monitorId", "purpose", "startedTime");

-- CreateIndex
CREATE INDEX "comparisonGroupRunPurposeStartedIndex" ON "ComparisonGroup"("runId", "purpose", "startedTime");

-- CreateIndex
CREATE UNIQUE INDEX "ExperimentUnit_runId_key_key" ON "ExperimentUnit"("runId", "key");

-- CreateIndex
CREATE UNIQUE INDEX "Observation_scopeKey_key" ON "Observation"("scopeKey");

-- CreateIndex
CREATE UNIQUE INDEX "Observation_requestId_key" ON "Observation"("requestId");

-- CreateIndex
CREATE INDEX "observationComparisonGroupIndex" ON "Observation"("comparisonGroupId");

-- CreateIndex
CREATE INDEX "observationMonitorContextIndex" ON "Observation"("monitorId", "phase", "contextDigest", "startedTime");

-- CreateIndex
CREATE INDEX "observationMonitorPhaseStartedIndex" ON "Observation"("monitorId", "phase", "startedTime");

-- CreateIndex
CREATE INDEX "observationMonitorPhaseTriggerIndex" ON "Observation"("monitorId", "phase", "trigger", "startedTime");

-- CreateIndex
CREATE INDEX "observationMonitorStartedIndex" ON "Observation"("monitorId", "startedTime");

-- CreateIndex
CREATE INDEX "observationRunStartedIndex" ON "Observation"("runId", "startedTime");

-- CreateIndex
CREATE INDEX "observationSourcePhaseIndex" ON "Observation"("source", "phase");

-- CreateIndex
CREATE INDEX "observationGatewayAvailabilityStartedIndex" ON "Observation"("gatewayAvailability", "startedTime");

-- CreateIndex
CREATE INDEX "observationUnitStartedIndex" ON "Observation"("unitId", "startedTime");

-- CreateIndex
CREATE UNIQUE INDEX "Observation_comparisonGroupId_probeEndpoint_key" ON "Observation"("comparisonGroupId", "probeEndpoint");

-- CreateIndex
CREATE UNIQUE INDEX "Observation_monitorId_phase_sequence_key" ON "Observation"("monitorId", "phase", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "Observation_runId_phase_sequence_key" ON "Observation"("runId", "phase", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "ObservationPlan_observationId_key" ON "ObservationPlan"("observationId");

-- CreateIndex
CREATE INDEX "observationPlanSimulationPlanIndex" ON "ObservationPlan"("simulationPlanId");

-- CreateIndex
CREATE UNIQUE INDEX "ObservationTiming_observationId_key" ON "ObservationTiming"("observationId");

-- CreateIndex
CREATE UNIQUE INDEX "ObservationUsage_observationId_key" ON "ObservationUsage"("observationId");

-- CreateIndex
CREATE INDEX "observationIssueCodeIndex" ON "ObservationIssue"("code");

-- CreateIndex
CREATE UNIQUE INDEX "ObservationIssue_observationId_sequence_key" ON "ObservationIssue"("observationId", "sequence");

-- CreateIndex
CREATE INDEX "observationEventElapsedMillisecondsIndex" ON "ObservationEvent"("observationId", "elapsedMilliseconds");

-- CreateIndex
CREATE UNIQUE INDEX "ObservationEvent_observationId_sequence_key" ON "ObservationEvent"("observationId", "sequence");

-- CreateIndex
CREATE INDEX "instrumentSampleMonitorRecordedIndex" ON "InstrumentSample"("monitorId", "recordedTime");

-- CreateIndex
CREATE INDEX "instrumentSampleRoleRecordedIndex" ON "InstrumentSample"("role", "recordedTime");

-- CreateIndex
CREATE INDEX "instrumentSampleRunRecordedIndex" ON "InstrumentSample"("runId", "recordedTime");

-- CreateIndex
CREATE INDEX "analysisResultMonitorWindowIndex" ON "AnalysisResult"("monitorId", "windowDays", "computedTime");

-- CreateIndex
CREATE INDEX "analysisResultRunKindIndex" ON "AnalysisResult"("runId", "subjectKind");

-- CreateIndex
CREATE INDEX "analysisResultSubjectComputedIndex" ON "AnalysisResult"("subjectKind", "subjectId", "computedTime");

-- CreateIndex
CREATE INDEX "analysisResultUnitComputedIndex" ON "AnalysisResult"("unitId", "computedTime");

-- CreateIndex
CREATE UNIQUE INDEX "AnalysisResult_subjectKind_subjectId_windowDays_methodology_key" ON "AnalysisResult"("subjectKind", "subjectId", "windowDays", "methodologyVersion", "inputDigest");

-- CreateIndex
CREATE INDEX "analysisValidityReasonCodeIndex" ON "AnalysisValidityReason"("code");

-- CreateIndex
CREATE UNIQUE INDEX "AnalysisValidityReason_analysisResultId_sequence_key" ON "AnalysisValidityReason"("analysisResultId", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "MimicaiServiceLatencyAnalysis_analysisResultId_key" ON "MimicaiServiceLatencyAnalysis"("analysisResultId");

-- CreateIndex
CREATE UNIQUE INDEX "GatewayEmptyLatencyAnalysis_analysisResultId_key" ON "GatewayEmptyLatencyAnalysis"("analysisResultId");

-- CreateIndex
CREATE UNIQUE INDEX "GatewayPayloadLatencyAnalysis_analysisResultId_key" ON "GatewayPayloadLatencyAnalysis"("analysisResultId");

-- CreateIndex
CREATE UNIQUE INDEX "GatewayLatencyAnalysis_analysisResultId_key" ON "GatewayLatencyAnalysis"("analysisResultId");

-- CreateIndex
CREATE UNIQUE INDEX "GatewayDurationAnalysis_analysisResultId_key" ON "GatewayDurationAnalysis"("analysisResultId");

-- CreateIndex
CREATE UNIQUE INDEX "GenerationSpeedLossAnalysis_analysisResultId_key" ON "GenerationSpeedLossAnalysis"("analysisResultId");

-- CreateIndex
CREATE UNIQUE INDEX "ThroughputSpeedLossAnalysis_analysisResultId_key" ON "ThroughputSpeedLossAnalysis"("analysisResultId");

-- AddForeignKey
ALTER TABLE "DatasetRevision" ADD CONSTRAINT "DatasetRevision_datasetId_fkey" FOREIGN KEY ("datasetId") REFERENCES "Dataset"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DatasetEntry" ADD CONSTRAINT "DatasetEntry_revisionId_fkey" FOREIGN KEY ("revisionId") REFERENCES "DatasetRevision"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DatasetResponse" ADD CONSTRAINT "DatasetResponse_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "DatasetEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExperimentSpecification" ADD CONSTRAINT "ExperimentSpecification_requestDatasetRevisionId_fkey" FOREIGN KEY ("requestDatasetRevisionId") REFERENCES "DatasetRevision"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExperimentSpecification" ADD CONSTRAINT "ExperimentSpecification_responseSampleId_fkey" FOREIGN KEY ("responseSampleId") REFERENCES "DatasetResponse"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExperimentSpecification" ADD CONSTRAINT "ExperimentSpecification_gatewayEndpointId_fkey" FOREIGN KEY ("gatewayEndpointId") REFERENCES "GatewayEndpoint"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GatewayEndpoint" ADD CONSTRAINT "GatewayEndpoint_gatewayId_fkey" FOREIGN KEY ("gatewayId") REFERENCES "Gateway"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TestTask" ADD CONSTRAINT "TestTask_experimentSpecificationId_fkey" FOREIGN KEY ("experimentSpecificationId") REFERENCES "ExperimentSpecification"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Monitor" ADD CONSTRAINT "Monitor_experimentSpecificationId_fkey" FOREIGN KEY ("experimentSpecificationId") REFERENCES "ExperimentSpecification"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MonitorScheduleInterval" ADD CONSTRAINT "MonitorScheduleInterval_monitorId_fkey" FOREIGN KEY ("monitorId") REFERENCES "Monitor"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MonitorGap" ADD CONSTRAINT "MonitorGap_monitorId_fkey" FOREIGN KEY ("monitorId") REFERENCES "Monitor"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExperimentRun" ADD CONSTRAINT "ExperimentRun_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "TestTask"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExperimentRun" ADD CONSTRAINT "ExperimentRun_experimentSpecificationId_fkey" FOREIGN KEY ("experimentSpecificationId") REFERENCES "ExperimentSpecification"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ComparisonGroup" ADD CONSTRAINT "ComparisonGroup_runId_fkey" FOREIGN KEY ("runId") REFERENCES "ExperimentRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ComparisonGroup" ADD CONSTRAINT "ComparisonGroup_monitorId_fkey" FOREIGN KEY ("monitorId") REFERENCES "Monitor"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RunListProjection" ADD CONSTRAINT "RunListProjection_runId_fkey" FOREIGN KEY ("runId") REFERENCES "ExperimentRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MonitorListProjection" ADD CONSTRAINT "MonitorListProjection_monitorId_fkey" FOREIGN KEY ("monitorId") REFERENCES "Monitor"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExperimentUnit" ADD CONSTRAINT "ExperimentUnit_runId_fkey" FOREIGN KEY ("runId") REFERENCES "ExperimentRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Observation" ADD CONSTRAINT "Observation_runId_fkey" FOREIGN KEY ("runId") REFERENCES "ExperimentRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Observation" ADD CONSTRAINT "Observation_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "ExperimentUnit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Observation" ADD CONSTRAINT "Observation_monitorId_fkey" FOREIGN KEY ("monitorId") REFERENCES "Monitor"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Observation" ADD CONSTRAINT "Observation_comparisonGroupId_fkey" FOREIGN KEY ("comparisonGroupId") REFERENCES "ComparisonGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ObservationPlan" ADD CONSTRAINT "ObservationPlan_observationId_fkey" FOREIGN KEY ("observationId") REFERENCES "Observation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ObservationTiming" ADD CONSTRAINT "ObservationTiming_observationId_fkey" FOREIGN KEY ("observationId") REFERENCES "Observation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ObservationUsage" ADD CONSTRAINT "ObservationUsage_observationId_fkey" FOREIGN KEY ("observationId") REFERENCES "Observation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ObservationIssue" ADD CONSTRAINT "ObservationIssue_observationId_fkey" FOREIGN KEY ("observationId") REFERENCES "Observation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ObservationEvent" ADD CONSTRAINT "ObservationEvent_observationId_fkey" FOREIGN KEY ("observationId") REFERENCES "Observation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnalysisResult" ADD CONSTRAINT "AnalysisResult_runId_fkey" FOREIGN KEY ("runId") REFERENCES "ExperimentRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnalysisResult" ADD CONSTRAINT "AnalysisResult_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "ExperimentUnit"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnalysisResult" ADD CONSTRAINT "AnalysisResult_monitorId_fkey" FOREIGN KEY ("monitorId") REFERENCES "Monitor"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnalysisValidityReason" ADD CONSTRAINT "AnalysisValidityReason_analysisResultId_fkey" FOREIGN KEY ("analysisResultId") REFERENCES "AnalysisResult"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MimicaiServiceLatencyAnalysis" ADD CONSTRAINT "MimicaiServiceLatencyAnalysis_analysisResultId_fkey" FOREIGN KEY ("analysisResultId") REFERENCES "AnalysisResult"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GatewayEmptyLatencyAnalysis" ADD CONSTRAINT "GatewayEmptyLatencyAnalysis_analysisResultId_fkey" FOREIGN KEY ("analysisResultId") REFERENCES "AnalysisResult"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GatewayPayloadLatencyAnalysis" ADD CONSTRAINT "GatewayPayloadLatencyAnalysis_analysisResultId_fkey" FOREIGN KEY ("analysisResultId") REFERENCES "AnalysisResult"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GatewayLatencyAnalysis" ADD CONSTRAINT "GatewayLatencyAnalysis_analysisResultId_fkey" FOREIGN KEY ("analysisResultId") REFERENCES "AnalysisResult"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GatewayDurationAnalysis" ADD CONSTRAINT "GatewayDurationAnalysis_analysisResultId_fkey" FOREIGN KEY ("analysisResultId") REFERENCES "AnalysisResult"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GenerationSpeedLossAnalysis" ADD CONSTRAINT "GenerationSpeedLossAnalysis_analysisResultId_fkey" FOREIGN KEY ("analysisResultId") REFERENCES "AnalysisResult"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ThroughputSpeedLossAnalysis" ADD CONSTRAINT "ThroughputSpeedLossAnalysis_analysisResultId_fkey" FOREIGN KEY ("analysisResultId") REFERENCES "AnalysisResult"("id") ON DELETE CASCADE ON UPDATE CASCADE;
