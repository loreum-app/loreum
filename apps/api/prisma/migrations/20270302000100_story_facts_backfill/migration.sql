-- Migrate: makes the facts and uses that existing conditions name, a batch of
-- rows at a time. It commits after each batch, so it is alone in its
-- migration. Operators can run it again at any time.
CALL story_facts_backfill();
