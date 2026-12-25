-- CreateEnum
CREATE TYPE "RelationshipFamily" AS ENUM ('parent', 'adoptive_parent', 'step_parent', 'foster_parent', 'other_parent', 'child', 'adoptive_child', 'step_child', 'foster_child', 'other_child', 'partner', 'sibling', 'none');

-- AlterTable
ALTER TABLE "relationships" ADD COLUMN     "family" "RelationshipFamily";
