-- CreateTable
CREATE TABLE "Gateway" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "apiKeyCiphertext" TEXT,
    "builtIn" BOOLEAN NOT NULL DEFAULT false,
    "createdTime" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedTime" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Gateway_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GatewayEndpoint" (
    "id" TEXT NOT NULL,
    "gatewayId" TEXT NOT NULL,
    "protocol" TEXT NOT NULL,
    "baseUrl" TEXT NOT NULL,
    "createdTime" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedTime" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GatewayEndpoint_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Gateway_name_key" ON "Gateway"("name");

-- CreateIndex
CREATE UNIQUE INDEX "GatewayEndpoint_gatewayId_protocol_key" ON "GatewayEndpoint"("gatewayId", "protocol");

-- CreateIndex
CREATE INDEX "GatewayEndpoint_protocol_idx" ON "GatewayEndpoint"("protocol");

-- AddForeignKey
ALTER TABLE "GatewayEndpoint" ADD CONSTRAINT "GatewayEndpoint_gatewayId_fkey" FOREIGN KEY ("gatewayId") REFERENCES "Gateway"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 任务现在必须引用独立网关；旧版内联地址与明文 Key 不做历史兼容。
DELETE FROM "TestTask";
ALTER TABLE "TestTask" DROP COLUMN "targetBaseUrl",
ADD COLUMN "gatewayId" TEXT NOT NULL,
ADD COLUMN "builtIn" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE INDEX "TestTask_gatewayId_idx" ON "TestTask"("gatewayId");

-- AddForeignKey
ALTER TABLE "TestTask" ADD CONSTRAINT "TestTask_gatewayId_fkey" FOREIGN KEY ("gatewayId") REFERENCES "Gateway"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Add nullable report snapshots so deleting a gateway never removes historical reports.
ALTER TABLE "TestRun"
ADD COLUMN "gatewayId" TEXT,
ADD COLUMN "gatewayName" TEXT NOT NULL DEFAULT '';

-- CreateIndex
CREATE INDEX "TestRun_gatewayId_idx" ON "TestRun"("gatewayId");

-- AddForeignKey
ALTER TABLE "TestRun" ADD CONSTRAINT "TestRun_gatewayId_fkey" FOREIGN KEY ("gatewayId") REFERENCES "Gateway"("id") ON DELETE SET NULL ON UPDATE CASCADE;
