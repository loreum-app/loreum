-- Three world types instead of a story or a game. No release has used
-- "WorldKind" (projects.kind is added in 20261231000000), so renaming a value
-- breaks no running version.
ALTER TYPE "WorldKind" RENAME VALUE 'GAME' TO 'TABLETOP';
ALTER TYPE "WorldKind" ADD VALUE 'VIDEO_GAME';
