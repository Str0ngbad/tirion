-- AlterTable
ALTER TABLE "WorkOrderStep" ADD COLUMN     "sentQty" DECIMAL(65,30);

-- RenameForeignKey
ALTER TABLE "WorkOrderStep" RENAME CONSTRAINT "WorkOrderStep_distributedByUserId_fkey" TO "WorkOrderStep_stagedByUserId_fkey";
