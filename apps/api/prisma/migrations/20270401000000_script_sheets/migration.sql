-- Expand: what was last recorded or sent to translators, and translations. The
-- previous release never reads these tables.
--
-- The foreign key locks projects. Without a limit, waiting for a long query
-- would make every later request on that table wait too. On a timeout nothing
-- is changed.

BEGIN;

SET LOCAL lock_timeout = '5s';

-- CreateEnum
CREATE TYPE "ScriptSource" AS ENUM ('QUEST', 'CONVERSATION');

-- CreateTable
CREATE TABLE "script_tracks" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "source" "ScriptSource" NOT NULL,
    "sourceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "language" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "script_tracks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "script_texts" (
    "trackId" TEXT NOT NULL,
    "textId" TEXT NOT NULL,
    "speakerKey" TEXT NOT NULL DEFAULT '',
    "speaker" TEXT NOT NULL DEFAULT '',
    "direction" TEXT NOT NULL DEFAULT '',
    "sentText" TEXT NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL,
    "translation" TEXT,
    "translatedFrom" TEXT,
    "translatedAt" TIMESTAMP(3),

    CONSTRAINT "script_texts_pkey" PRIMARY KEY ("trackId","textId")
);

-- CreateIndex
CREATE UNIQUE INDEX "script_tracks_projectId_language_sourceId_key" ON "script_tracks"("projectId", "language", "sourceId");

-- AddForeignKey
ALTER TABLE "script_tracks" ADD CONSTRAINT "script_tracks_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "script_texts" ADD CONSTRAINT "script_texts_trackId_fkey" FOREIGN KEY ("trackId") REFERENCES "script_tracks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The previous release doesn't know these records. Its undo of a change to one
-- would mark the change as undone and leave the record as it is, so it is
-- refused, as undos of story facts are by a release that doesn't know those
-- (20270302000000_story_facts). This release sets loreum.script_tracks on every
-- connection. Drop the trigger once no running version lacks it.
CREATE FUNCTION script_tracks_refuse_undo() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'The previous release can''t undo changes to voice scripts and translations'
    USING ERRCODE = 'lock_not_available';
END
$$;
CREATE TRIGGER "ledger_entries_script_tracks_undo" BEFORE INSERT ON "ledger_entries"
  FOR EACH ROW WHEN (
    NEW."operation" = 'UNDO' AND NEW."targetModel" = 'ScriptTrack'
    AND current_setting('loreum.script_tracks', TRUE) IS DISTINCT FROM 'on'
  ) EXECUTE FUNCTION script_tracks_refuse_undo();

COMMIT;
