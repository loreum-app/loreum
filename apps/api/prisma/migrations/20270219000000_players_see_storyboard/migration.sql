-- Expand: whether a world's players or readers can open its storyboard. The
-- column has a default, so the running release can go on creating projects
-- without it, and Postgres adds it without rewriting the table.

-- Without a limit, waiting for a long query would make every later query on
-- projects wait too. On a timeout nothing is changed.

BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE "projects" ADD COLUMN "playersSeeStoryboard" BOOLEAN NOT NULL DEFAULT false;

COMMIT;
