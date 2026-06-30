-- AlterTable
ALTER TABLE "WorkOrder" ADD COLUMN     "vendorOverrideId" INTEGER;

-- AddForeignKey
ALTER TABLE "WorkOrder" ADD CONSTRAINT "WorkOrder_vendorOverrideId_fkey" FOREIGN KEY ("vendorOverrideId") REFERENCES "Vendor"("vendorId") ON DELETE SET NULL ON UPDATE CASCADE;
