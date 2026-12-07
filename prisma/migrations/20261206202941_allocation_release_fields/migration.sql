-- AlterTable: add soft-release fields to SupplyOrderLineAllocation
-- releasedAt: stamped when a rollback that re-opens Purchase soft-releases this allocation
-- releasedByUserId: FK to User who triggered the rollback
-- releaseNote: reason carried from the rollback note
ALTER TABLE "SupplyOrderLineAllocation"
  ADD COLUMN "releasedAt" TIMESTAMP(3),
  ADD COLUMN "releasedByUserId" INTEGER,
  ADD COLUMN "releaseNote" TEXT;

-- FK constraint for releasedByUserId → User
ALTER TABLE "SupplyOrderLineAllocation"
  ADD CONSTRAINT "SupplyOrderLineAllocation_releasedByUserId_fkey"
  FOREIGN KEY ("releasedByUserId") REFERENCES "User"("userId")
  ON DELETE SET NULL ON UPDATE CASCADE;
