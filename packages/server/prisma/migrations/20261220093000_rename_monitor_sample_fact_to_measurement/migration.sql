ALTER TABLE "MonitorSampleFact"
RENAME TO "MonitorSampleMeasurement";

ALTER TABLE "MonitorSampleMeasurement"
RENAME CONSTRAINT "MonitorSampleFact_pkey"
TO "MonitorSampleMeasurement_pkey";

ALTER TABLE "MonitorSampleMeasurement"
RENAME CONSTRAINT "MonitorSampleFact_monitorId_fkey"
TO "MonitorSampleMeasurement_monitorId_fkey";

ALTER TABLE "MonitorSampleMeasurement"
RENAME CONSTRAINT "MonitorSampleFact_id_fkey"
TO "MonitorSampleMeasurement_id_fkey";

ALTER INDEX "MonitorSampleFact_monitorId_comparisonGroupId_key"
RENAME TO "MonitorSampleMeasurement_monitorId_comparisonGroupId_key";

ALTER INDEX "monitorSampleFactMonitorStartedIndex"
RENAME TO "monitorSampleMeasurementMonitorStartedIndex";

ALTER INDEX "monitorSampleFactMonitorUnitStartedIndex"
RENAME TO "monitorSampleMeasurementMonitorUnitStartedIndex";
