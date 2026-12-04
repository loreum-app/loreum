-- The slug form of each other name, so an address that no entity has now is
-- looked up by index instead of by reading every name in the world. The slug
-- form is computed by the app's slugify, which SQL cannot reproduce exactly,
-- so existing rows are filled in by `pnpm db:backfill-name-slugs --apply`.
ALTER TABLE "entity_names" ADD COLUMN "slug" TEXT;
CREATE INDEX "entity_names_slug_idx" ON "entity_names"("slug");

-- The name an entity had while it had a former slug, so the public wiki can
-- stop following the slug while that name is secret. Existing rows take the
-- name from the newest history entry that shows the entity with that slug;
-- rows whose history was pruned stay null.
ALTER TABLE "entity_former_slugs" ADD COLUMN "name" TEXT;

UPDATE "entity_former_slugs" AS f
SET "name" = (
    SELECT state->>'name'
    FROM "ledger_entries" AS l,
        LATERAL (VALUES (l."beforeData"), (l."afterData")) AS s(state)
    WHERE l."projectId" = f."projectId"
      AND l."targetModel" = 'Entity'
      AND l."targetId" = f."entityId"
      AND state->>'slug' = f."slug"
      AND state->>'name' IS NOT NULL
    ORDER BY l."createdAt" DESC, l."sequence" DESC
    LIMIT 1
);
