-- AlterTable: WorkOrder.priority Int? -> Decimal(6,1)?
-- Existing integer values are preserved; cast is lossless.
ALTER TABLE "WorkOrder" ALTER COLUMN "priority" TYPE DECIMAL(6,1);

-- AlterTable: Project.priority Int? -> Decimal(6,1)?
ALTER TABLE "Project" ALTER COLUMN "priority" TYPE DECIMAL(6,1);
