CREATE TABLE "MonitorSampleFact" (
    "id" TEXT NOT NULL,
    "monitorId" TEXT NOT NULL,
    "comparisonGroupId" TEXT,
    "unitKey" TEXT NOT NULL,
    "trigger" "ExecutionTrigger" NOT NULL,
    "path" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "stage" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "protocol" TEXT NOT NULL,
    "streaming" BOOLEAN NOT NULL,
    "concurrency" INTEGER,
    "requestDigest" TEXT NOT NULL,
    "connectionMode" TEXT NOT NULL,
    "errorCode" TEXT,
    "succeeded" BOOLEAN NOT NULL,
    "inputUnits" INTEGER,
    "outputUnits" INTEGER,
    "requestBytes" INTEGER NOT NULL,
    "responseBytes" INTEGER NOT NULL,
    "generationSpeed" DOUBLE PRECISION,
    "throughputSpeed" DOUBLE PRECISION,
    "gatewayAvailability" "GatewayAvailability" NOT NULL,
    "latencyMilliseconds" DOUBLE PRECISION,
    "totalDurationMilliseconds" DOUBLE PRECISION NOT NULL,
    "gatewayProbeId" TEXT,
    "mimicaiProbeId" TEXT,
    "gatewayProbeSucceeded" BOOLEAN,
    "mimicaiProbeSucceeded" BOOLEAN,
    "formalUsable" BOOLEAN NOT NULL,
    "comparisonComplete" BOOLEAN NOT NULL,
    "planAssociationValid" BOOLEAN NOT NULL,
    "requiresGenerationSpeed" BOOLEAN NOT NULL,
    "requiresThroughputSpeed" BOOLEAN NOT NULL,
    "sampleValidity" "AnalysisValidity" NOT NULL,
    "methodologyVersion" TEXT NOT NULL,
    "generationSpeedLoss" DOUBLE PRECISION,
    "throughputSpeedLoss" DOUBLE PRECISION,
    "plannedGenerationSpeed" DOUBLE PRECISION,
    "plannedThroughputSpeed" DOUBLE PRECISION,
    "gatewayLatencyMilliseconds" DOUBLE PRECISION,
    "plannedLatencyMilliseconds" DOUBLE PRECISION,
    "gatewayEmptyLatencyMilliseconds" DOUBLE PRECISION,
    "gatewayPayloadLatencyMilliseconds" DOUBLE PRECISION,
    "mimicaiServiceLatencyMilliseconds" DOUBLE PRECISION,
    "unitReasons" JSONB NOT NULL,
    "sampleValidityReasons" JSONB NOT NULL,
    "computedTime" TIMESTAMP(3) WITH TIME ZONE NOT NULL,
    "startedTime" TIMESTAMP(3) WITH TIME ZONE NOT NULL,
    "finishedTime" TIMESTAMP(3) WITH TIME ZONE NOT NULL,

    CONSTRAINT "MonitorSampleFact_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "MonitorSampleFact_monitorId_comparisonGroupId_key"
ON "MonitorSampleFact"("monitorId", "comparisonGroupId");

CREATE INDEX "monitorSampleFactMonitorStartedIndex"
ON "MonitorSampleFact"("monitorId", "startedTime");

CREATE INDEX "monitorSampleFactMonitorUnitStartedIndex"
ON "MonitorSampleFact"("monitorId", "unitKey", "startedTime");

ALTER TABLE "MonitorSampleFact"
ADD CONSTRAINT "MonitorSampleFact_monitorId_fkey"
FOREIGN KEY ("monitorId") REFERENCES "Monitor"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "MonitorSampleFact"
ADD CONSTRAINT "MonitorSampleFact_id_fkey"
FOREIGN KEY ("id") REFERENCES "Observation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
