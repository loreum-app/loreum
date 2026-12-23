-- Custom types whose records are characters, such as droids or creatures.
-- Expand only: a constant default, which rewrites no rows.

ALTER TABLE "item_types"
  ADD COLUMN "actsAsCharacter" BOOLEAN NOT NULL DEFAULT false;
