-- AlterTable
ALTER TABLE "Cassette"
ADD COLUMN "protocol" TEXT NOT NULL DEFAULT 'openai-chat',
ADD COLUMN "version" TEXT NOT NULL DEFAULT '1.0.0',
ADD COLUMN "sha256" TEXT;

-- AlterTable
ALTER TABLE "ReplayRequest"
ADD COLUMN "protocol" TEXT;

-- CreateIndex
CREATE INDEX "Cassette_protocol_idx" ON "Cassette"("protocol");

-- CreateIndex
CREATE INDEX "ReplayRequest_protocol_idx" ON "ReplayRequest"("protocol");
