-- Protocol path and payload construction belong to code-registered ProtocolAdapters.
-- Cassette entries and execution facts keep their recorded paths; task and monitor
-- definitions reference a GatewayEndpoint and no longer store protocol configuration.
ALTER TABLE "TestTask"
DROP COLUMN "protocolConfig",
DROP COLUMN "path";

ALTER TABLE "Monitor"
DROP COLUMN "protocolConfig",
DROP COLUMN "path";

-- Existing run snapshots were written by the old schema. Clean only the removed
-- schema field; the recorded path remains as historical execution context.
UPDATE "TestRun"
SET "config" = "config" - 'protocolConfig'
WHERE "config" ? 'protocolConfig';
