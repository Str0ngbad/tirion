-- CreateTable
CREATE TABLE "AssemblerReviewFlag" (
    "flagId" SERIAL NOT NULL,
    "workOrderId" INTEGER NOT NULL,
    "note" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdByUserId" INTEGER NOT NULL,
    "resolvedAt" TIMESTAMP(3),
    "resolvedByUserId" INTEGER,
    "resolutionNote" TEXT,

    CONSTRAINT "AssemblerReviewFlag_pkey" PRIMARY KEY ("flagId")
);

-- AddForeignKey
ALTER TABLE "AssemblerReviewFlag" ADD CONSTRAINT "AssemblerReviewFlag_workOrderId_fkey" FOREIGN KEY ("workOrderId") REFERENCES "WorkOrder"("workOrderId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssemblerReviewFlag" ADD CONSTRAINT "AssemblerReviewFlag_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssemblerReviewFlag" ADD CONSTRAINT "AssemblerReviewFlag_resolvedByUserId_fkey" FOREIGN KEY ("resolvedByUserId") REFERENCES "User"("userId") ON DELETE SET NULL ON UPDATE CASCADE;
