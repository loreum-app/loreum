-- Expand: the writer's role on each comment, and the history entry that
-- recorded a note's copy into the world. Nullable columns on tables no
-- released version writes.

-- AlterTable
ALTER TABLE "comments" ADD COLUMN "authorRole" TEXT;

-- AlterTable
ALTER TABLE "member_notes" ADD COLUMN "promotedEntryId" TEXT;

ALTER TABLE "comments" ADD CONSTRAINT "comments_authorRole_check" CHECK ("authorRole" IS NULL OR "authorRole" IN ('OWNER', 'AUTHOR', 'PLAYER'));

-- Deleting an account deletes its private notes: nobody else can read them,
-- and the writer can't come back to them. Their shared notes and comments
-- stay, with a null writer (the foreign keys set it). A trigger, so every
-- way an account row is deleted, including an operator's SQL, does this;
-- the app has no account deletion route of its own.
CREATE FUNCTION "member_notes_delete_private_of_user"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM "member_notes"
   WHERE "authorUserId" = OLD."id" AND "audience" = 'PRIVATE';
  RETURN OLD;
END;
$$;

CREATE TRIGGER "users_delete_private_member_notes"
BEFORE DELETE ON "users"
FOR EACH ROW EXECUTE FUNCTION "member_notes_delete_private_of_user"();
