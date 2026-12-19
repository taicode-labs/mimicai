CREATE TYPE "GatewayAvailability" AS ENUM (
  'Available',
  'GatewayFailed',
  'SimulatorUnavailable',
  'MeasurementInvalid',
  'NotSent',
  'Interrupted',
  'Inconclusive',
  'NotApplicable'
);

ALTER TABLE "Observation"
ADD COLUMN "gatewayAvailability" "GatewayAvailability" NOT NULL DEFAULT 'Inconclusive';

UPDATE "Observation" AS observation
SET "gatewayAvailability" = CASE
  WHEN NOT (
    observation."phase" IN ('Formal', 'Monitor')
    OR (observation."phase" = 'Probe' AND observation."probeEndpoint" = 'TargetGateway')
  ) THEN 'NotApplicable'::"GatewayAvailability"
  WHEN observation."errorCode" = 'ABORTED' THEN 'Interrupted'::"GatewayAvailability"
  WHEN observation."errorCode" IN ('PLAN_PREPARE_FAILED', 'PLAN_INTEGRITY_INVALID') THEN 'NotSent'::"GatewayAvailability"
  WHEN observation."succeeded" THEN 'Available'::"GatewayAvailability"
  WHEN EXISTS (
    SELECT 1
    FROM "Observation" AS mimicai
    WHERE mimicai."comparisonGroupId" = observation."comparisonGroupId"
      AND mimicai."probeEndpoint" = 'MimicaiService'
      AND NOT mimicai."succeeded"
  ) THEN 'SimulatorUnavailable'::"GatewayAvailability"
  WHEN EXISTS (
    SELECT 1
    FROM "Observation" AS mimicai
    WHERE mimicai."comparisonGroupId" = observation."comparisonGroupId"
      AND mimicai."probeEndpoint" = 'MimicaiService'
      AND mimicai."succeeded"
  ) THEN 'GatewayFailed'::"GatewayAvailability"
  ELSE 'Inconclusive'::"GatewayAvailability"
END;

CREATE INDEX "observationGatewayAvailabilityStartedIndex"
ON "Observation"("gatewayAvailability", "startedTime");
