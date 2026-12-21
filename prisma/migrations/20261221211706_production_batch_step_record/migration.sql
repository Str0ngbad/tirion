-- CreateTable
CREATE TABLE "ProductionBatchStepRecord" (
    "recordId" SERIAL NOT NULL,
    "batchId" INTEGER NOT NULL,
    "stepIndex" INTEGER NOT NULL,
    "processTypeId" INTEGER NOT NULL,
    "goodQty" DECIMAL(65,30) NOT NULL,
    "scrapQty" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "recordedByUserId" INTEGER NOT NULL,

    CONSTRAINT "ProductionBatchStepRecord_pkey" PRIMARY KEY ("recordId")
);

-- CreateIndex
CREATE UNIQUE INDEX "ProductionBatchStepRecord_batchId_stepIndex_key" ON "ProductionBatchStepRecord"("batchId", "stepIndex");

-- AddForeignKey
ALTER TABLE "ProductionBatchStepRecord" ADD CONSTRAINT "ProductionBatchStepRecord_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "ProductionBatch"("batchId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductionBatchStepRecord" ADD CONSTRAINT "ProductionBatchStepRecord_processTypeId_fkey" FOREIGN KEY ("processTypeId") REFERENCES "ProcessType"("processTypeId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductionBatchStepRecord" ADD CONSTRAINT "ProductionBatchStepRecord_recordedByUserId_fkey" FOREIGN KEY ("recordedByUserId") REFERENCES "User"("userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ─── Backfill (feat/batch-step-count, consultant decisions Q1–Q5, 2026-12-21) ──
-- Source rule (Q3):
--   * latest batch completion entry per batch+step (AuditLog entityType
--     'ProductionBatch'), lens-specific good field:
--       Machine/Weld/Print3D/Assembly → completedQty, scrapQty
--       BlackenReceived              → receivedQty, scrap 0
--       DistributionCompleted        → confirmedProduced ?? totalProduced, scrap 0
--     PaintCompleted writes no record (Q1); Purchase/Receive write none (Q4).
--   * stepIndex via newValue.leadStepId, else the member step with the lens's
--     process (must be unique in the routing — otherwise RAISE).
--   * overridden by any LATER CompletedQtyCorrected entry (entityType 'Batch')
--     for the same batch+step.
--   * only where every non-Cancelled member's step at that index is Complete
--     (this also drops steps later rolled back).
--   * held partials: open Batch blocker, Blocked member step with a non-null
--     completedQty (the lead's) → record from step state, then that member
--     column is nulled (member steps stay null while held; decision A).
-- Some audit payloads were written via JSON.stringify, i.e. stored as a jsonb
-- string; nv() unwraps those.

CREATE TEMP TABLE _bsr_action(action_name text, process_code text, good_kind text);
INSERT INTO _bsr_action VALUES
  ('MachineCompleted',      'MACHINE',      'completed'),
  ('WeldCompleted',         'WELD',         'completed'),
  ('Print3DCompleted',      'PRINT_3D',     'completed'),
  ('AssemblyCompleted',     'ASSEMBLE',     'completed'),
  ('BlackenReceived',       'BLACKEN',      'received'),
  ('DistributionCompleted', 'DISTRIBUTION', 'distribution');

CREATE TEMP TABLE _bsr_members AS
SELECT wo."workOrderId", wo."batchId"
FROM "WorkOrder" wo
WHERE wo."batchId" IS NOT NULL AND wo."status" <> 'Cancelled';

-- Completion entries, parsed.
CREATE TEMP TABLE _bsr_completion AS
SELECT
  al."auditLogId",
  al."entityId"        AS "batchId",
  al."timestamp",
  al."changedByUserId",
  a.process_code,
  a.good_kind,
  CASE WHEN jsonb_typeof(al."newValue"::jsonb) = 'string'
       THEN (al."newValue"::jsonb #>> '{}')::jsonb
       ELSE al."newValue"::jsonb END AS nv
FROM "AuditLog" al
JOIN "AuditAction" aa ON aa."auditActionId" = al."auditActionId"
JOIN _bsr_action a    ON a.action_name = aa."actionName"
JOIN "ProductionBatch" pb ON pb."batchId" = al."entityId"
WHERE al."entityType" = 'ProductionBatch';

-- Ambiguity guard: a process resolved by code must appear once per member routing.
DO $$
DECLARE bad text;
BEGIN
  SELECT string_agg(DISTINCT format('batch %s WO %s process %s', m."batchId", m."workOrderId", pt."processCode"), '; ')
  INTO bad
  FROM _bsr_members m
  JOIN "WorkOrderStep" s ON s."workOrderId" = m."workOrderId"
  JOIN "ProcessType" pt  ON pt."processTypeId" = s."processTypeId"
  WHERE m."batchId" IN (SELECT "batchId" FROM _bsr_completion)
    AND pt."processCode" IN (SELECT process_code FROM _bsr_action)
  GROUP BY m."batchId", m."workOrderId", pt."processCode"
  HAVING count(*) > 1;
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'ProductionBatchStepRecord backfill: process appears twice in a batched routing (%)', bad;
  END IF;
END $$;

CREATE TEMP TABLE _bsr_resolved AS
SELECT
  c.*,
  COALESCE(ls."stepIndex", ps."stepIndex")         AS "stepIndex",
  COALESCE(ls."processTypeId", ps."processTypeId") AS "processTypeId",
  CASE c.good_kind
    WHEN 'completed'    THEN (c.nv->>'completedQty')::numeric
    WHEN 'received'     THEN (c.nv->>'receivedQty')::numeric
    WHEN 'distribution' THEN COALESCE((c.nv->>'confirmedProduced')::numeric, (c.nv->>'totalProduced')::numeric)
  END AS good,
  CASE c.good_kind WHEN 'completed' THEN COALESCE((c.nv->>'scrapQty')::numeric, 0) ELSE 0 END AS scrap
FROM _bsr_completion c
LEFT JOIN "WorkOrderStep" ls ON ls."workOrderStepId" = (c.nv->>'leadStepId')::int
LEFT JOIN LATERAL (
  SELECT s."stepIndex", s."processTypeId"
  FROM _bsr_members m
  JOIN "WorkOrderStep" s ON s."workOrderId" = m."workOrderId"
  JOIN "ProcessType" pt  ON pt."processTypeId" = s."processTypeId"
  WHERE m."batchId" = c."batchId" AND pt."processCode" = c.process_code
  ORDER BY m."workOrderId"
  LIMIT 1
) ps ON true;

DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM _bsr_resolved WHERE "stepIndex" IS NULL OR good IS NULL;
  IF n > 0 THEN
    RAISE EXCEPTION 'ProductionBatchStepRecord backfill: % completion entries could not be resolved to a step or count', n;
  END IF;
END $$;

-- Latest completion per batch+step.
CREATE TEMP TABLE _bsr_latest AS
SELECT DISTINCT ON ("batchId", "stepIndex") *
FROM _bsr_resolved
ORDER BY "batchId", "stepIndex", "timestamp" DESC, "auditLogId" DESC;

-- Later CompletedQtyCorrected (batch scope) per batch+step.
CREATE TEMP TABLE _bsr_correction AS
SELECT DISTINCT ON (al."entityId", s."stepIndex")
  al."entityId" AS "batchId",
  s."stepIndex",
  al."timestamp",
  al."changedByUserId",
  (x.nv->>'newGoodQty')::numeric  AS good,
  (x.nv->>'newScrapQty')::numeric AS scrap
FROM "AuditLog" al
JOIN "AuditAction" aa ON aa."auditActionId" = al."auditActionId"
CROSS JOIN LATERAL (
  SELECT CASE WHEN jsonb_typeof(al."newValue"::jsonb) = 'string'
              THEN (al."newValue"::jsonb #>> '{}')::jsonb
              ELSE al."newValue"::jsonb END AS nv
) x
JOIN "WorkOrderStep" s ON s."workOrderStepId" = (x.nv->>'stepId')::int
WHERE aa."actionName" = 'CompletedQtyCorrected' AND al."entityType" = 'Batch'
ORDER BY al."entityId", s."stepIndex", al."timestamp" DESC, al."auditLogId" DESC;

INSERT INTO "ProductionBatchStepRecord"
  ("batchId", "stepIndex", "processTypeId", "goodQty", "scrapQty", "recordedAt", "recordedByUserId")
SELECT
  l."batchId", l."stepIndex", l."processTypeId",
  CASE WHEN k."timestamp" > l."timestamp" THEN k.good  ELSE l.good  END,
  CASE WHEN k."timestamp" > l."timestamp" THEN k.scrap ELSE l.scrap END,
  GREATEST(l."timestamp", COALESCE(k."timestamp", l."timestamp")),
  CASE WHEN k."timestamp" > l."timestamp" THEN k."changedByUserId" ELSE l."changedByUserId" END
FROM _bsr_latest l
LEFT JOIN _bsr_correction k ON k."batchId" = l."batchId" AND k."stepIndex" = l."stepIndex"
WHERE NOT EXISTS (
  -- every non-Cancelled member's step at this index must be Complete
  SELECT 1
  FROM _bsr_members m
  JOIN "WorkOrderStep" s ON s."workOrderId" = m."workOrderId" AND s."stepIndex" = l."stepIndex"
  WHERE m."batchId" = l."batchId" AND s."state" <> 'Complete'
);

-- Held partials (decision A): from step state, not audit.
CREATE TEMP TABLE _bsr_held AS
SELECT m."batchId", s."stepIndex", s."processTypeId", s."workOrderStepId",
       s."completedQty", COALESCE(s."scrapQty", 0) AS scrap,
       b."createdAt", b."createdByUserId"
FROM _bsr_members m
JOIN "WorkOrderStep" s ON s."workOrderId" = m."workOrderId"
JOIN "Blocker" b ON b."entityType" = 'Batch' AND b."entityId" = m."batchId"
                AND b."resolvedAt" IS NULL AND b."processTypeId" = s."processTypeId"
WHERE s."state" = 'Blocked' AND s."completedQty" IS NOT NULL;

DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM (
    SELECT "batchId", "stepIndex" FROM _bsr_held GROUP BY 1, 2 HAVING count(*) > 1
  ) d;
  IF n > 0 THEN
    RAISE EXCEPTION 'ProductionBatchStepRecord backfill: % held batch steps carry a partial on more than one member', n;
  END IF;
END $$;

INSERT INTO "ProductionBatchStepRecord"
  ("batchId", "stepIndex", "processTypeId", "goodQty", "scrapQty", "recordedAt", "recordedByUserId")
SELECT "batchId", "stepIndex", "processTypeId", "completedQty", scrap, "createdAt", "createdByUserId"
FROM _bsr_held;

UPDATE "WorkOrderStep" s
SET "completedQty" = NULL, "scrapQty" = NULL
FROM _bsr_held h
WHERE s."workOrderStepId" = h."workOrderStepId";

DROP TABLE _bsr_held, _bsr_correction, _bsr_latest, _bsr_resolved, _bsr_completion, _bsr_members, _bsr_action;
