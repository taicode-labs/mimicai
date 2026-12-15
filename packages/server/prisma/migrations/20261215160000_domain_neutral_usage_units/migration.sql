ALTER TABLE "MonitorSample"
RENAME COLUMN "inputTokens" TO "inputUnits";

ALTER TABLE "MonitorSample"
RENAME COLUMN "outputTokens" TO "outputUnits";

ALTER TABLE "TestRunRequest"
RENAME COLUMN "inputTokens" TO "inputUnits";

ALTER TABLE "TestRunRequest"
RENAME COLUMN "outputTokens" TO "outputUnits";

UPDATE "CassetteEntry"
SET "usage" =
  ("usage" - 'inputTokens' - 'outputTokens' - 'totalTokens')
  || CASE
    WHEN NOT ("usage" ? 'inputUnits') AND "usage" ? 'inputTokens'
      THEN jsonb_build_object('inputUnits', "usage" -> 'inputTokens')
    ELSE '{}'::jsonb
  END
  || CASE
    WHEN NOT ("usage" ? 'outputUnits') AND "usage" ? 'outputTokens'
      THEN jsonb_build_object('outputUnits', "usage" -> 'outputTokens')
    ELSE '{}'::jsonb
  END
  || CASE
    WHEN NOT ("usage" ? 'totalUnits') AND "usage" ? 'totalTokens'
      THEN jsonb_build_object('totalUnits', "usage" -> 'totalTokens')
    ELSE '{}'::jsonb
  END
WHERE jsonb_typeof("usage") = 'object'
  AND (
    "usage" ? 'inputTokens'
    OR "usage" ? 'outputTokens'
    OR "usage" ? 'totalTokens'
  );
