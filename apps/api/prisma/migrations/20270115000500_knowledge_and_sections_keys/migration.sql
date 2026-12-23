-- Every row holds nulls or the default here, whichever release wrote it. Validating doesn't
-- block reads or writes.
ALTER TABLE "projects" VALIDATE CONSTRAINT "projects_players_now_set_check";
ALTER TABLE "projects" VALIDATE CONSTRAINT "projects_playersNowEventId_fkey";
ALTER TABLE "content_references" VALIDATE CONSTRAINT "content_references_projectId_sectionId_fkey";
