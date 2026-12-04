-- AlterTable
ALTER TABLE "ledger_entries" ADD COLUMN     "batch" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "sequence" BIGSERIAL NOT NULL;
