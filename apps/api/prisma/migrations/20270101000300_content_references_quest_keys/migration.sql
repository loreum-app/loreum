-- Every row holds nulls here, whichever release wrote it. Validating doesn't
-- block reads or writes.
ALTER TABLE "content_references" VALIDATE CONSTRAINT "content_references_projectId_questId_fkey";
ALTER TABLE "content_references" VALIDATE CONSTRAINT "content_references_projectId_conversationId_fkey";
