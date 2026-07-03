/*
  Warnings:

  - You are about to drop the column `notes` on the `WorkOrder` table. Existing note text
    is migrated into WorkOrderNote rows before the column is dropped.

*/
-- CreateTable (must precede data migration and DROP COLUMN)
CREATE TABLE "WorkOrderNote" (
    "woNoteId" SERIAL NOT NULL,
    "workOrderId" INTEGER NOT NULL,
    "note" TEXT NOT NULL,
    "createdByUserId" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedByUserId" INTEGER,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkOrderNote_pkey" PRIMARY KEY ("woNoteId")
);

-- CreateTable
CREATE TABLE "WorkOrderStepNote" (
    "stepNoteId" SERIAL NOT NULL,
    "workOrderStepId" INTEGER NOT NULL,
    "note" TEXT NOT NULL,
    "createdByUserId" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkOrderStepNote_pkey" PRIMARY KEY ("stepNoteId")
);

-- DataMigration: copy non-null WorkOrder.notes into WorkOrderNote (attributed to system user 1)
INSERT INTO "WorkOrderNote" ("workOrderId", "note", "createdByUserId", "createdAt", "updatedAt")
SELECT "workOrderId", "notes", 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "WorkOrder"
WHERE "notes" IS NOT NULL AND "notes" <> '';

-- AlterTable (drop after data is migrated)
ALTER TABLE "WorkOrder" DROP COLUMN "notes";

-- CreateIndex
CREATE INDEX "WorkOrderNote_workOrderId_idx" ON "WorkOrderNote"("workOrderId");

-- CreateIndex
CREATE INDEX "WorkOrderStepNote_workOrderStepId_idx" ON "WorkOrderStepNote"("workOrderStepId");

-- CreateIndex
CREATE INDEX "AuditLog_entityType_entityId_timestamp_idx" ON "AuditLog"("entityType", "entityId", "timestamp" DESC);

-- AddForeignKey
ALTER TABLE "WorkOrderNote" ADD CONSTRAINT "WorkOrderNote_workOrderId_fkey" FOREIGN KEY ("workOrderId") REFERENCES "WorkOrder"("workOrderId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkOrderNote" ADD CONSTRAINT "WorkOrderNote_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkOrderNote" ADD CONSTRAINT "WorkOrderNote_updatedByUserId_fkey" FOREIGN KEY ("updatedByUserId") REFERENCES "User"("userId") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkOrderStepNote" ADD CONSTRAINT "WorkOrderStepNote_workOrderStepId_fkey" FOREIGN KEY ("workOrderStepId") REFERENCES "WorkOrderStep"("workOrderStepId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkOrderStepNote" ADD CONSTRAINT "WorkOrderStepNote_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("userId") ON DELETE RESTRICT ON UPDATE CASCADE;
