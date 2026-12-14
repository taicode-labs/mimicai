-- CreateTable
CREATE TABLE "Cassette" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "source" TEXT,
    "entryCount" INTEGER NOT NULL DEFAULT 0,
    "models" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdTime" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedTime" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Cassette_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CassetteEntry" (
    "id" TEXT NOT NULL,
    "cassetteId" TEXT NOT NULL,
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
    "createdTime" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CassetteEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TimingProfile" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "ttftMs" INTEGER NOT NULL,
    "tps" DOUBLE PRECISION NOT NULL,
    "ttftJitter" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "tpsJitter" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "createdTime" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedTime" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TimingProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReplayRequest" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "startTime" TIMESTAMP(3) NOT NULL,
    "endTime" TIMESTAMP(3),
    "method" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "model" TEXT,
    "streaming" BOOLEAN NOT NULL DEFAULT false,
    "cassetteId" TEXT,
    "cassetteName" TEXT,
    "entryId" TEXT,
    "matchScore" DOUBLE PRECISION,
    "matchMode" TEXT,
    "status" TEXT NOT NULL,
    "httpStatus" INTEGER,
    "ttftMs" INTEGER,
    "totalMs" INTEGER,
    "outputTokens" INTEGER,
    "tps" DOUBLE PRECISION,
    "clientIp" TEXT,
    "userAgent" TEXT,
    "errorCode" TEXT,

    CONSTRAINT "ReplayRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TestTask" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "targetBaseUrl" TEXT NOT NULL,
    "apiKey" TEXT NOT NULL DEFAULT '',
    "model" TEXT NOT NULL,
    "path" TEXT NOT NULL DEFAULT '/v1/chat/completions',
    "prompt" TEXT,
    "cassetteName" TEXT,
    "profileName" TEXT,
    "streaming" BOOLEAN NOT NULL DEFAULT true,
    "concurrency" INTEGER NOT NULL DEFAULT 1,
    "totalRequests" INTEGER NOT NULL DEFAULT 10,
    "warmupRequests" INTEGER NOT NULL DEFAULT 0,
    "timeoutMs" INTEGER NOT NULL DEFAULT 120000,
    "expectedTtftMs" INTEGER NOT NULL,
    "expectedTps" DOUBLE PRECISION NOT NULL,
    "nopPath" TEXT NOT NULL DEFAULT '/nop',
    "baselineRequests" INTEGER NOT NULL DEFAULT 5,
    "mode" TEXT NOT NULL DEFAULT 'manual',
    "cron" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "nextRunTime" TIMESTAMP(3),
    "lastRunTime" TIMESTAMP(3),
    "createdTime" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedTime" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TestTask_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TestRun" (
    "id" TEXT NOT NULL,
    "taskId" TEXT,
    "taskName" TEXT NOT NULL,
    "trigger" TEXT NOT NULL DEFAULT 'manual',
    "status" TEXT NOT NULL DEFAULT 'Pending',
    "startedTime" TIMESTAMP(3),
    "finishedTime" TIMESTAMP(3),
    "config" JSONB NOT NULL,
    "summary" JSONB,
    "samples" JSONB,
    "errorMessage" TEXT,
    "createdTime" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TestRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Cassette_name_key" ON "Cassette"("name");

-- CreateIndex
CREATE INDEX "CassetteEntry_cassetteId_requestPath_requestModel_idx" ON "CassetteEntry"("cassetteId", "requestPath", "requestModel");

-- CreateIndex
CREATE INDEX "CassetteEntry_sessionId_idx" ON "CassetteEntry"("sessionId");

-- CreateIndex
CREATE UNIQUE INDEX "CassetteEntry_cassetteId_sequence_key" ON "CassetteEntry"("cassetteId", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "TimingProfile_name_key" ON "TimingProfile"("name");

-- CreateIndex
CREATE UNIQUE INDEX "ReplayRequest_requestId_key" ON "ReplayRequest"("requestId");

-- CreateIndex
CREATE INDEX "ReplayRequest_startTime_idx" ON "ReplayRequest"("startTime");

-- CreateIndex
CREATE INDEX "ReplayRequest_status_idx" ON "ReplayRequest"("status");

-- CreateIndex
CREATE INDEX "ReplayRequest_cassetteId_idx" ON "ReplayRequest"("cassetteId");

-- CreateIndex
CREATE UNIQUE INDEX "TestTask_name_key" ON "TestTask"("name");

-- CreateIndex
CREATE INDEX "TestTask_enabled_nextRunTime_idx" ON "TestTask"("enabled", "nextRunTime");

-- CreateIndex
CREATE INDEX "TestRun_createdTime_idx" ON "TestRun"("createdTime");

-- CreateIndex
CREATE INDEX "TestRun_status_idx" ON "TestRun"("status");

-- CreateIndex
CREATE INDEX "TestRun_taskId_idx" ON "TestRun"("taskId");

-- AddForeignKey
ALTER TABLE "CassetteEntry" ADD CONSTRAINT "CassetteEntry_cassetteId_fkey" FOREIGN KEY ("cassetteId") REFERENCES "Cassette"("id") ON DELETE CASCADE ON UPDATE CASCADE;
