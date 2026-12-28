-- Every card has the world of its quest. Validating doesn't block reads or
-- writes.
ALTER TABLE "quest_nodes" VALIDATE CONSTRAINT "quest_nodes_projectId_fkey";
