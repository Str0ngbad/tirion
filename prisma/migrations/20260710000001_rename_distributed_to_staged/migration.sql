-- Rename WorkOrderStep.distributedAt → stagedAt and distributedByUserId → stagedByUserId.
-- Uses RENAME COLUMN to preserve existing data (no drop+add).
-- AuditAction row renamed in place; AuditLog references use integer PK so no FK breakage.

ALTER TABLE "WorkOrderStep" RENAME COLUMN "distributedAt" TO "stagedAt";
ALTER TABLE "WorkOrderStep" RENAME COLUMN "distributedByUserId" TO "stagedByUserId";

UPDATE "AuditAction"
SET "actionName" = 'StepStaged',
    "description" = 'Physical handoff acknowledged for a completed handling step (Receive, Machine, Assemble)'
WHERE "actionName" = 'StepDistributed';
