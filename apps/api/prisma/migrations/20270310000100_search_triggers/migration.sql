-- Expand: from here on every change to these tables updates the search index
-- in the same transaction, whichever release makes it. An update runs the
-- trigger when it sets a column that search_parts reads (search-index.spec.ts
-- compares the two). Each trigger locks its table against writes for a moment;
-- on a lock timeout nothing is changed.

BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE TRIGGER "search_sync" AFTER INSERT OR DELETE OR UPDATE OF
  "name", "summary", "description", "backstory", "notes", "secrets", "secret"
  ON "entities" FOR EACH ROW EXECUTE FUNCTION search_sync();
CREATE TRIGGER "search_sync" AFTER INSERT OR DELETE OR UPDATE OF
  "entityId", "name", "secret"
  ON "entity_names" FOR EACH ROW EXECUTE FUNCTION search_sync();
CREATE TRIGGER "search_sync" AFTER INSERT OR DELETE OR UPDATE OF
  "entityId", "status", "secret"
  ON "entity_statuses" FOR EACH ROW EXECUTE FUNCTION search_sync();
CREATE TRIGGER "search_sync" AFTER INSERT OR DELETE OR UPDATE OF
  "species", "role", "voiceNotes", "customFields"
  ON "characters" FOR EACH ROW EXECUTE FUNCTION search_sync();
CREATE TRIGGER "search_sync" AFTER INSERT OR DELETE OR UPDATE OF
  "region", "condition", "customFields"
  ON "locations" FOR EACH ROW EXECUTE FUNCTION search_sync();
CREATE TRIGGER "search_sync" AFTER INSERT OR DELETE OR UPDATE OF
  "ideology", "territory", "customFields"
  ON "organizations" FOR EACH ROW EXECUTE FUNCTION search_sync();
CREATE TRIGGER "search_sync" AFTER INSERT OR DELETE OR UPDATE OF
  "fields"
  ON "items" FOR EACH ROW EXECUTE FUNCTION search_sync();
CREATE TRIGGER "search_sync" AFTER INSERT OR DELETE OR UPDATE OF
  "title", "content", "infobox", "secret"
  ON "lore_articles" FOR EACH ROW EXECUTE FUNCTION search_sync();
CREATE TRIGGER "search_sync" AFTER INSERT OR DELETE OR UPDATE OF
  "entityId", "loreArticleId", "timelineEventId", "body"
  ON "text_sections" FOR EACH ROW EXECUTE FUNCTION search_sync();
CREATE TRIGGER "search_sync" AFTER INSERT OR DELETE OR UPDATE OF
  "name", "description", "secret"
  ON "timeline_events" FOR EACH ROW EXECUTE FUNCTION search_sync();
CREATE TRIGGER "search_sync" AFTER INSERT OR DELETE OR UPDATE OF
  "name", "description", "secret"
  ON "eras" FOR EACH ROW EXECUTE FUNCTION search_sync();
CREATE TRIGGER "search_sync" AFTER INSERT OR DELETE OR UPDATE OF
  "title", "synopsis"
  ON "works" FOR EACH ROW EXECUTE FUNCTION search_sync();
CREATE TRIGGER "search_sync" AFTER INSERT OR DELETE OR UPDATE OF
  "title", "notes"
  ON "chapters" FOR EACH ROW EXECUTE FUNCTION search_sync();
CREATE TRIGGER "search_sync" AFTER INSERT OR DELETE OR UPDATE OF
  "title", "description", "content", "styleNotes"
  ON "scenes" FOR EACH ROW EXECUTE FUNCTION search_sync();
CREATE TRIGGER "search_sync" AFTER INSERT OR DELETE OR UPDATE OF
  "name", "description", "thematicStatement"
  ON "plotlines" FOR EACH ROW EXECUTE FUNCTION search_sync();
CREATE TRIGGER "search_sync" AFTER INSERT OR DELETE OR UPDATE OF
  "title", "label", "description", "guidance"
  ON "plot_points" FOR EACH ROW EXECUTE FUNCTION search_sync();
CREATE TRIGGER "search_sync" AFTER INSERT OR DELETE OR UPDATE OF
  "name", "description", "beats"
  ON "plot_structures" FOR EACH ROW EXECUTE FUNCTION search_sync();
CREATE TRIGGER "search_sync" AFTER INSERT OR DELETE OR UPDATE OF
  "name", "summary", "reward", "notes", "recommendedLevel", "shownToPlayers"
  ON "quests" FOR EACH ROW EXECUTE FUNCTION search_sync();
CREATE TRIGGER "search_sync" AFTER INSERT OR DELETE OR UPDATE OF
  "questId", "title", "description"
  ON "quest_nodes" FOR EACH ROW EXECUTE FUNCTION search_sync();
CREATE TRIGGER "search_sync" AFTER INSERT OR DELETE OR UPDATE OF
  "questId", "label"
  ON "quest_paths" FOR EACH ROW EXECUTE FUNCTION search_sync();
CREATE TRIGGER "search_sync" AFTER INSERT OR DELETE OR UPDATE OF
  "name", "notes"
  ON "conversations" FOR EACH ROW EXECUTE FUNCTION search_sync();
CREATE TRIGGER "search_sync" AFTER INSERT OR DELETE OR UPDATE OF
  "conversationId", "text", "direction"
  ON "conversation_lines" FOR EACH ROW EXECUTE FUNCTION search_sync();
CREATE TRIGGER "search_sync" AFTER INSERT OR DELETE OR UPDATE OF
  "name", "locationId"
  ON "maps" FOR EACH ROW EXECUTE FUNCTION search_sync();
CREATE TRIGGER "search_sync" AFTER INSERT OR DELETE OR UPDATE OF
  "mapId", "name", "secret"
  ON "map_layers" FOR EACH ROW EXECUTE FUNCTION search_sync();
CREATE TRIGGER "search_sync" AFTER INSERT OR DELETE OR UPDATE OF
  "mapId", "entityId", "layerId", "name"
  ON "map_regions" FOR EACH ROW EXECUTE FUNCTION search_sync();
CREATE TRIGGER "search_sync" AFTER INSERT OR DELETE OR UPDATE OF
  "mapId", "fromEntityId", "toEntityId", "eventId", "layerId", "name"
  ON "map_routes" FOR EACH ROW EXECUTE FUNCTION search_sync();
CREATE TRIGGER "search_sync" AFTER INSERT OR DELETE OR UPDATE OF
  "sourceEntityId", "targetEntityId", "label", "targetLabel", "description",
  "secret"
  ON "relationships" FOR EACH ROW EXECUTE FUNCTION search_sync();
CREATE TRIGGER "search_sync" AFTER INSERT OR DELETE OR UPDATE OF
  "name"
  ON "tags" FOR EACH ROW EXECUTE FUNCTION search_sync();
CREATE TRIGGER "search_sync" AFTER INSERT OR DELETE OR UPDATE OF
  "pov", "tense", "voice", "tone", "pacing", "dialogueRules", "proseStyle",
  "vocabulary", "customRules"
  ON "style_guides" FOR EACH ROW EXECUTE FUNCTION search_sync();
CREATE TRIGGER "search_sync" AFTER INSERT OR DELETE OR UPDATE OF
  "title", "body", "deletedAt"
  ON "member_notes" FOR EACH ROW EXECUTE FUNCTION search_sync();
CREATE TRIGGER "search_forget_world" AFTER DELETE
  ON "projects" FOR EACH ROW EXECUTE FUNCTION search_forget_world();

COMMIT;
