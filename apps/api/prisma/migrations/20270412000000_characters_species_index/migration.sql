-- Alone in its migration, since it can't run in a transaction. A hash index
-- takes a value of any length: a world can have a text field with this key.
CREATE INDEX CONCURRENTLY "characters_species_idx" ON "characters" USING HASH (("customFields" ->> 'species'));
