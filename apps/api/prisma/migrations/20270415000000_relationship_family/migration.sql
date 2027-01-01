-- Expand: what a relationship's source is to its target in the family tree.
-- The column is nullable, and the previous release ignores it.
--
-- Without a limit, waiting for a long query would make every later request on
-- the table wait too. On a timeout nothing is changed.

BEGIN;

SET LOCAL lock_timeout = '5s';

-- CreateEnum
CREATE TYPE "RelationshipFamily" AS ENUM ('parent', 'adoptive_parent', 'step_parent', 'foster_parent', 'other_parent', 'child', 'adoptive_child', 'step_child', 'foster_child', 'other_child', 'partner', 'sibling', 'none');

-- AlterTable
ALTER TABLE "relationships" ADD COLUMN "family" "RelationshipFamily";

COMMIT;
