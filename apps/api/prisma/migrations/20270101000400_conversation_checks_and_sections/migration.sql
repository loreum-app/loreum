-- Skill checks with a pass and a fail branch, and named sections, as kinds of
-- conversation line. Expand only: new enum values and nullable columns.
-- PostgreSQL can't use an enum value in the transaction that adds it, so the
-- constraint compares text.

ALTER TYPE "ConversationLineKind" ADD VALUE 'CHECK';
ALTER TYPE "ConversationLineKind" ADD VALUE 'SECTION';

CREATE TYPE "CheckOutcome" AS ENUM ('PASS', 'FAIL');

ALTER TABLE "conversation_lines"
  ADD COLUMN "difficulty" TEXT,
  ADD COLUMN "outcome" "CheckOutcome",
  ADD CONSTRAINT "conversation_lines_difficulty_check"
    CHECK ("kind"::text = 'CHECK' OR "difficulty" IS NULL) NOT VALID;
