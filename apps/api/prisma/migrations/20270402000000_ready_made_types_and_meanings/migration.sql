-- Expand: which ready-made type a custom type is, and what a relationship
-- means. Both columns are nullable, and the previous release ignores them.
--
-- Without a limit, waiting for a long query would make every later request on
-- these tables wait too. On a timeout nothing is changed.

BEGIN;

SET LOCAL lock_timeout = '5s';

-- CreateEnum
CREATE TYPE "RelationshipMeaning" AS ENUM ('needs', 'strong_against');

-- CreateEnum
CREATE TYPE "ReadyMadeType" AS ENUM ('species', 'culture', 'language', 'magic_system', 'spell', 'technology');

-- AlterTable
ALTER TABLE "item_types" ADD COLUMN "readyMade" "ReadyMadeType";

-- AlterTable
ALTER TABLE "relationships" ADD COLUMN "meaning" "RelationshipMeaning";

COMMIT;
