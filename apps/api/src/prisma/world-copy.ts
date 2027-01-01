/**
 * Models whose rows hold a copy of their world's projectId. Composite foreign
 * keys on it keep every link inside one world (see the
 * 20261218000000_join_table_project_scope and
 * 20261218000100_story_and_gallery_project_scope migrations). The copy
 * repeats the world of the record the row belongs to, so PrismaService omits
 * it from query results unless a query asks for it with
 * `omit: { projectId: false }`. API responses keep the shape they had before
 * the column existed.
 */
export const WORLD_COPY_MODELS = [
  "chapter",
  "scene",
  "plotPoint",
  "entityTag",
  "loreArticleTag",
  "timelineEventEntity",
  "loreArticleEntity",
  "sceneCharacter",
  "sceneSetting",
  "sceneArc",
  "plotPointEntity",
  "entityImage",
  "mapPlacement",
  "treePlace",
  "treeLevel",
] as const;
