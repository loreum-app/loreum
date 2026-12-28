-- Expand: a card's own link to its world. Deleting a world deletes its quests
-- and its conversations, and a conversation that a card shows can't be deleted
-- before the card. Without this key, the cards went first only if the key of
-- quests was created before the key of conversations, which a restored backup
-- doesn't guarantee.
--
-- It locks projects and quest_nodes for a moment. On a timeout nothing is
-- changed. The next migration checks the cards that exist.

BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE "quest_nodes" ADD CONSTRAINT "quest_nodes_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;

COMMIT;
