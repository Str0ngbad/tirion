-- AlterTable
ALTER TABLE "ProductionBatch" ADD COLUMN     "overageStockedQty" DECIMAL(65,30) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "WorkOrder" ADD COLUMN     "overageStockedQty" DECIMAL(65,30) NOT NULL DEFAULT 0;

-- ─── Backfill (feat/paint-count, owner decision 2026-12-22, DECISION_LOG Entry 52) ──
-- overageStockedQty = sum of the 'remainder' of every past DistributionCompleted entry:
-- the amount distribute() added to Part.stockCount each time.
--   * entityType 'WorkOrderStep'   → the step's WO.
--   * entityType 'ProductionBatch' → the batch; if it was dissolved since, the survivor WO
--     named in its BatchDissolved entry (same carry-over as transferBatchCountsToSurvivor).
-- RAISE when an entry has no usable remainder, or a non-zero remainder has no single owner.
-- Some audit payloads were written via JSON.stringify (a jsonb string); those are unwrapped.

CREATE TEMP TABLE _osq_entry AS
SELECT
  al."auditLogId",
  al."entityType",
  al."entityId",
  CASE WHEN jsonb_typeof(al."newValue"::jsonb) = 'string'
       THEN (al."newValue"::jsonb #>> '{}')::jsonb
       ELSE al."newValue"::jsonb END ->> 'remainder' AS remainder_text
FROM "AuditLog" al
JOIN "AuditAction" aa ON aa."auditActionId" = al."auditActionId"
WHERE aa."actionName" = 'DistributionCompleted';

DO $$
DECLARE bad text;
BEGIN
  SELECT string_agg(format('audit #%s (%s %s)', "auditLogId", "entityType", "entityId"), ', ')
  INTO bad
  FROM _osq_entry
  WHERE remainder_text IS NULL
     OR remainder_text !~ '^[0-9]+(\.[0-9]+)?$'
     OR "entityType" NOT IN ('WorkOrderStep', 'ProductionBatch');
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'overageStockedQty backfill: DistributionCompleted entry without a usable remainder: %', bad;
  END IF;
END $$;

CREATE TEMP TABLE _osq_dissolved AS
SELECT DISTINCT
  al."entityId" AS "batchId",
  (CASE WHEN jsonb_typeof(al."newValue"::jsonb) = 'string'
        THEN (al."newValue"::jsonb #>> '{}')::jsonb
        ELSE al."newValue"::jsonb END ->> 'survivorWoId')::int AS "survivorWoId"
FROM "AuditLog" al
JOIN "AuditAction" aa ON aa."auditActionId" = al."auditActionId"
WHERE aa."actionName" = 'BatchDissolved' AND al."entityType" = 'ProductionBatch';

-- One row per entry and candidate owner. LEFT JOINs: an unresolved entry keeps NULL owners;
-- two survivors for one batch give two rows.
CREATE TEMP TABLE _osq_owner AS
SELECT
  e."auditLogId",
  e.remainder_text::numeric AS remainder,
  pb."batchId",
  COALESCE(s."workOrderId", sv."workOrderId") AS "workOrderId"
FROM _osq_entry e
LEFT JOIN "WorkOrderStep" s   ON e."entityType" = 'WorkOrderStep' AND s."workOrderStepId" = e."entityId"
LEFT JOIN "ProductionBatch" pb ON e."entityType" = 'ProductionBatch' AND pb."batchId" = e."entityId"
LEFT JOIN _osq_dissolved d    ON e."entityType" = 'ProductionBatch' AND pb."batchId" IS NULL AND d."batchId" = e."entityId"
LEFT JOIN "WorkOrder" sv      ON sv."workOrderId" = d."survivorWoId"
WHERE e.remainder_text::numeric > 0;

DO $$
DECLARE bad text;
BEGIN
  SELECT string_agg(format('audit #%s', "auditLogId"), ', ')
  INTO bad
  FROM (
    SELECT "auditLogId"
    FROM _osq_owner
    GROUP BY "auditLogId"
    HAVING count(*) <> 1 OR count(COALESCE("batchId", "workOrderId")) <> 1
  ) x;
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'overageStockedQty backfill: remainder without a single owning WO or batch: %', bad;
  END IF;
END $$;

UPDATE "ProductionBatch" pb
SET "overageStockedQty" = t.total
FROM (SELECT "batchId", sum(remainder) AS total FROM _osq_owner WHERE "batchId" IS NOT NULL GROUP BY 1) t
WHERE pb."batchId" = t."batchId";

UPDATE "WorkOrder" wo
SET "overageStockedQty" = t.total
FROM (SELECT "workOrderId", sum(remainder) AS total FROM _osq_owner WHERE "workOrderId" IS NOT NULL GROUP BY 1) t
WHERE wo."workOrderId" = t."workOrderId";

DROP TABLE _osq_owner, _osq_dissolved, _osq_entry;
