-- DropTable
DROP TABLE "MonitorSampleMeasurement";

-- CreateIndex
CREATE INDEX "observationMonitorPhaseStartedIndex"
ON "Observation"("monitorId", "phase", "startedTime");
