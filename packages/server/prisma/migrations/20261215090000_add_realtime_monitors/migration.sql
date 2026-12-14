-- CreateTable
CREATE TABLE "Monitor" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "gatewayId" TEXT NOT NULL,
    "protocol" TEXT NOT NULL DEFAULT 'openai-chat',
    "protocolConfig" JSONB NOT NULL DEFAULT '{}',
    "model" TEXT NOT NULL,
    "path" TEXT NOT NULL DEFAULT '/v1/chat/completions',
    "prompt" TEXT,
    "cassetteName" TEXT,
    "profileName" TEXT,
    "streaming" BOOLEAN NOT NULL DEFAULT true,
    "intervalMs" INTEGER NOT NULL DEFAULT 60000,
    "windowDays" INTEGER NOT NULL DEFAULT 7,
    "timeoutMs" INTEGER NOT NULL DEFAULT 120000,
    "expectedLatencyMs" INTEGER NOT NULL,
    "expectedGenerationSpeed" DOUBLE PRECISION NOT NULL,
    "baselineRequests" INTEGER NOT NULL DEFAULT 3,
    "baselineRefreshSamples" INTEGER NOT NULL DEFAULT 100,
    "baselineLatencyMs" INTEGER,
    "samplesSinceBaseline" INTEGER NOT NULL DEFAULT 0,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "nextSampleTime" TIMESTAMP(3),
    "lastSampleTime" TIMESTAMP(3),
    "lastStatus" TEXT,
    "lastErrorCode" TEXT,
    "createdTime" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedTime" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Monitor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MonitorSample" (
    "id" TEXT NOT NULL,
    "monitorId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "scheduledTime" TIMESTAMP(3) NOT NULL,
    "startedTime" TIMESTAMP(3) NOT NULL,
    "finishedTime" TIMESTAMP(3) NOT NULL,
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
    "expectedGenerationSpeed" DOUBLE PRECISION,
    "baselineLatencyMs" INTEGER,
    "gatewayLatencyMs" INTEGER,
    "totalMs" INTEGER NOT NULL,
    "outputTokens" INTEGER,
    "generationSpeed" DOUBLE PRECISION,
    "throughputSpeed" DOUBLE PRECISION,
    "errorCode" TEXT,
    "details" JSONB,

    CONSTRAINT "MonitorSample_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Monitor_name_key" ON "Monitor"("name");

-- CreateIndex
CREATE INDEX "Monitor_enabled_nextSampleTime_idx" ON "Monitor"("enabled", "nextSampleTime");

-- CreateIndex
CREATE INDEX "Monitor_gatewayId_idx" ON "Monitor"("gatewayId");

-- CreateIndex
CREATE UNIQUE INDEX "MonitorSample_monitorId_sequence_key" ON "MonitorSample"("monitorId", "sequence");

-- CreateIndex
CREATE INDEX "MonitorSample_monitorId_kind_startedTime_idx" ON "MonitorSample"("monitorId", "kind", "startedTime");

-- CreateIndex
CREATE INDEX "MonitorSample_startedTime_idx" ON "MonitorSample"("startedTime");

-- AddForeignKey
ALTER TABLE "Monitor" ADD CONSTRAINT "Monitor_gatewayId_fkey" FOREIGN KEY ("gatewayId") REFERENCES "Gateway"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MonitorSample" ADD CONSTRAINT "MonitorSample_monitorId_fkey" FOREIGN KEY ("monitorId") REFERENCES "Monitor"("id") ON DELETE CASCADE ON UPDATE CASCADE;
