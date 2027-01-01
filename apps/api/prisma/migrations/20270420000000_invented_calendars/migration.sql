-- Expand: a world's own calendar, and dates as their authors wrote them.
-- Nullable columns without defaults, so no table is rewritten. The running
-- release neither reads nor writes them. It can still move a date, and the
-- text it leaves behind then no longer counts, because its first day isn't
-- where the date's number is. Null is valid for good: there is no backfill.

-- Without a limit, waiting for a long query would make every later request on
-- these tables wait too. On a timeout nothing is changed.

BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE "projects" ADD COLUMN "timelineCalendar" JSONB,
ADD COLUMN "publicUntilWritten" TEXT,
ADD COLUMN "playersNowWritten" TEXT;

ALTER TABLE "eras" ADD COLUMN "startWritten" TEXT,
ADD COLUMN "endWritten" TEXT;

ALTER TABLE "timeline_events" ADD COLUMN "dateWritten" TEXT,
ADD COLUMN "endDateWritten" TEXT;

ALTER TABLE "entity_names" ADD COLUMN "startDateWritten" TEXT,
ADD COLUMN "endDateWritten" TEXT;

ALTER TABLE "entity_statuses" ADD COLUMN "dateWritten" TEXT;

ALTER TABLE "relationships" ADD COLUMN "startDateWritten" TEXT,
ADD COLUMN "endDateWritten" TEXT;

ALTER TABLE "map_region_shapes" ADD COLUMN "startDateWritten" TEXT;

ALTER TABLE "knowledge_grants" ADD COLUMN "fromDateWritten" TEXT;

COMMIT;
