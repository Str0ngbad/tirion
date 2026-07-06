-- AlterTable
ALTER TABLE "WorkOrderNote" ALTER COLUMN "updatedAt" DROP DEFAULT;

-- AlterTable
ALTER TABLE "WorkOrderStep" ADD COLUMN     "distributedAt" TIMESTAMP(3),
ADD COLUMN     "distributedByUserId" INTEGER;

-- AddForeignKey
ALTER TABLE "WorkOrderStep" ADD CONSTRAINT "WorkOrderStep_distributedByUserId_fkey" FOREIGN KEY ("distributedByUserId") REFERENCES "User"("userId") ON DELETE SET NULL ON UPDATE CASCADE;
