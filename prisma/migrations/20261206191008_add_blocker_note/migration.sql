/*
  Warnings:

  - Added the required column `note` to the `Blocker` table without a default value. This is not possible if the table is not empty.

*/
-- AlterTable
ALTER TABLE "Blocker" ADD COLUMN     "note" TEXT NOT NULL;
