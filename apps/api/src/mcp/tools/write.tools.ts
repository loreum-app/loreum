import { HttpException, Logger } from "@nestjs/common";
import { z } from "zod";
import { readerNotFound } from "../../world-access/visibility";
import { AuditLedgerService } from "../../audit/audit-ledger.service";
import { auditContextFromMcp } from "../../audit/audit.types";
import { isRetryableConflict } from "../../common/database-conflicts";
import { McpAuthContext } from "../../oauth/oauth.types";
import {
  Operation,
  REFERENCE_SYNTAX,
  ToolRegistrar,
  errorResult,
  isToolResult,
  referenceable,
  toolErrorMessage,
} from "../tool-utils";

/** The most changes one write or delete call makes, across all its lists. */
export const MAX_ITEMS = 100;

/**
 * Kinds of record a call can rename and then refer to again. A call that
 * renames one refuses a later reference by the old slug or name, which would
 * otherwise fail or, for lore categories, create a second category.
 */
type RenamedKind =
  | "entity"
  | "era"
  | "work"
  | "plotline"
  | "lore_article"
  | "lore_category"
  | "tag"
  | "entity_type"
  | "map"
  | "quest"
  | "conversation";

const RENAMED_LABEL: Record<RenamedKind, string> = {
  entity: "Entity",
  era: "Era",
  work: "Work",
  plotline: "Plotline",
  lore_article: "Lore article",
  lore_category: "Lore category",
  tag: "Tag",
  entity_type: "Entity type",
  map: "Map",
  quest: "Quest",
  conversation: "Conversation",
};

/** Lore categories match ignoring case; slugs and tag names match exactly. */
const matchKey = (kind: RenamedKind, value: string) =>
  kind === "lore_category" ? value.trim().toLowerCase() : value;

/**
 * One property of a resource tool: a list of items for an operation, or, for
 * a record a world has only one of, a single object.
 */
interface Step {
  key: string;
  operation: string;
  single?: boolean;
  /**
   * The item field that renames a record whose references are rewritten
   * (Entity, LoreArticle, TimelineEvent, ItemType, Quest). A call with one
   * takes the world's rename lock.
   */
  renameField?: string;
  /** The item renames a record: its old slug or name, and the new one. */
  renames?: {
    kind: RenamedKind;
    from: string;
    to: { result: string } | { arg: string };
  };
  /** Item fields that refer to records of a kind (a string or a list). */
  refers?: { kind: RenamedKind; fields: string[] }[];
}

interface ResourceTool {
  name: string;
  title: string;
  /** What the tool manages and when to use it. */
  description: string;
  /** The description a player's connection gets, for tools players use. */
  playerDescription?: string;
  /** The tool's properties, in the order a call runs them. */
  steps: Step[];
}

const SLUG_SOURCES =
  "Take slugs and ids from list, search, and get results, or from the results of an earlier call; don't guess them.";

/**
 * The write tools, one per kind of record people edit together. Each runs a
 * call's lists in the order given here, so a container comes before what it
 * holds (an era before events, a work before its chapters).
 */
export const RESOURCE_TOOLS: ResourceTool[] = [
  {
    name: "entities",
    title: "Create and edit entities",
    playerDescription:
      "Change the characters assigned to you: their name, summary, description, backstory, secrets, other names, and custom field values. Status changes, relationships, and timeline appearances stay with the GM.",
    description:
      "Create and edit the characters, locations, organizations, and items of this world, including their other names, statuses over time, a character's gender and pronouns (pronouns need the world setting Use pronouns, and a gender change returns relationships you may want to relabel), tags, custom field values, and organization memberships (add_members creates membership relationships). Check with search_project before creating, to avoid duplicates. To remove an entity or a membership, use the delete tool.",
    steps: [
      { key: "create", operation: "create_entity" },
      {
        key: "update",
        operation: "update_entity",
        renameField: "name",
        renames: { kind: "entity", from: "entitySlug", to: { result: "slug" } },
        refers: [{ kind: "entity", fields: ["entitySlug"] }],
      },
      {
        key: "add_members",
        operation: "add_org_member",
        refers: [
          { kind: "entity", fields: ["organizationSlug", "characterSlug"] },
        ],
      },
    ],
  },
  {
    name: "relationships",
    title: "Create and edit relationships",
    description:
      "Create and edit the relationships between entities (the knowledge graph's edges): label and targetLabel, the label read from each side, both required (the same text in each when it reads the same both ways); kind, general or membership; meaning, needs or strong_against, for skill trees, technology trees, and what beats what; family, what the source is to the target in the family tree when the labels aren't the usual words; and start and end, the period it holds for. arrange_tree sets which way a skill tree or tech tree reads and where its cards are; without it, the app arranges them. Entities are addressed by slug; list_relationships gives relationship ids. To remove a relationship, use the delete tool.",
    steps: [
      { key: "create", operation: "create_relationship" },
      { key: "update", operation: "update_relationship" },
      { key: "arrange_tree", operation: "arrange_tree", single: true },
    ],
  },
  {
    name: "timeline",
    title: "Create and edit timeline events and eras",
    description:
      "Create and edit timeline events and the eras that group them, and move an era with its events. Read get_project's timeline.dateGuide for the date fields this world's calendar uses. To remove an event or era, use the delete tool.",
    steps: [
      { key: "create_eras", operation: "create_era" },
      {
        key: "update_eras",
        operation: "update_era",
        renames: { kind: "era", from: "eraSlug", to: { result: "slug" } },
        refers: [{ kind: "era", fields: ["eraSlug"] }],
      },
      {
        key: "shift_eras",
        operation: "shift_era",
        refers: [{ kind: "era", fields: ["eraSlug"] }],
      },
      {
        key: "create_events",
        operation: "create_timeline_event",
        refers: [{ kind: "era", fields: ["eraSlug"] }],
      },
      {
        key: "update_events",
        operation: "update_timeline_event",
        renameField: "name",
        refers: [{ kind: "era", fields: ["eraSlug"] }],
      },
    ],
  },
  {
    name: "lore",
    title: "Create and edit lore",
    description:
      "Create and edit lore articles and the categories that file them in the lore index. To remove an article or category, use the delete tool.",
    steps: [
      { key: "create_categories", operation: "create_lore_category" },
      {
        key: "update_categories",
        operation: "update_lore_category",
        renames: {
          kind: "lore_category",
          from: "category",
          to: { arg: "name" },
        },
        refers: [{ kind: "lore_category", fields: ["category"] }],
      },
      {
        key: "reorder_categories",
        operation: "reorder_lore_categories",
        single: true,
        refers: [{ kind: "lore_category", fields: ["categories"] }],
      },
      {
        key: "create_articles",
        operation: "create_lore_article",
        refers: [
          { kind: "lore_category", fields: ["category"] },
          { kind: "lore_article", fields: ["parentArticleSlug"] },
        ],
      },
      {
        key: "update_articles",
        operation: "update_lore_article",
        renameField: "title",
        renames: {
          kind: "lore_article",
          from: "articleSlug",
          to: { result: "slug" },
        },
        refers: [
          { kind: "lore_category", fields: ["category"] },
          {
            kind: "lore_article",
            fields: ["articleSlug", "parentArticleSlug"],
          },
        ],
      },
    ],
  },
  {
    name: "story",
    title: "Create and edit the storyboard",
    description:
      "Create and edit the storyboard: plotlines and their plot points, the structures plotlines can start from, and works with their chapters, scenes, and scene prose (the manuscript). Works and plotlines run before what they contain. Chapters and scenes are addressed by id, so add scenes to a new chapter in a later call, once you have its id. To remove any of these, use the delete tool.",
    steps: [
      { key: "create_plotlines", operation: "create_plotline" },
      {
        key: "update_plotlines",
        operation: "update_plotline",
        renames: {
          kind: "plotline",
          from: "plotlineSlug",
          to: { result: "slug" },
        },
        refers: [{ kind: "plotline", fields: ["plotlineSlug"] }],
      },
      { key: "create_works", operation: "create_work" },
      {
        key: "update_works",
        operation: "update_work",
        renames: { kind: "work", from: "workSlug", to: { result: "slug" } },
        refers: [{ kind: "work", fields: ["workSlug"] }],
      },
      {
        key: "create_chapters",
        operation: "create_chapter",
        refers: [{ kind: "work", fields: ["workSlug"] }],
      },
      { key: "update_chapters", operation: "update_chapter" },
      {
        key: "reorder_chapters",
        operation: "reorder_chapters",
        refers: [{ kind: "work", fields: ["workSlug"] }],
      },
      {
        key: "create_scenes",
        operation: "create_scene",
        refers: [{ kind: "plotline", fields: ["plotlineSlug"] }],
      },
      {
        key: "update_scenes",
        operation: "update_scene",
        refers: [{ kind: "plotline", fields: ["plotlineSlug"] }],
      },
      { key: "reorder_scenes", operation: "reorder_scenes" },
      { key: "write_manuscripts", operation: "write_scene_manuscript" },
      {
        key: "create_plot_points",
        operation: "create_plot_point",
        refers: [{ kind: "plotline", fields: ["plotlineSlug"] }],
      },
      { key: "update_plot_points", operation: "update_plot_point" },
      {
        key: "reorder_plot_points",
        operation: "reorder_plot_points",
        refers: [{ kind: "plotline", fields: ["plotlineSlug"] }],
      },
      // After the plot points, so a call can finish a plotline and save it.
      {
        key: "save_plot_structures",
        operation: "save_plot_structure",
        refers: [{ kind: "plotline", fields: ["plotlineSlug"] }],
      },
      { key: "update_plot_structures", operation: "update_plot_structure" },
    ],
  },
  {
    name: "tags",
    title: "Create and edit tags",
    description:
      "Create tags and rename or recolor them. Entities and lore articles also create missing tags when you name them in their tags field, so you only need this tool for a tag nothing has yet or to change one. To remove a tag, use the delete tool.",
    steps: [
      { key: "create", operation: "create_tag" },
      {
        key: "update",
        operation: "update_tag",
        renames: { kind: "tag", from: "tag", to: { arg: "name" } },
        refers: [{ kind: "tag", fields: ["tag"] }],
      },
    ],
  },
  {
    name: "entity_types",
    title: "Create and edit entity types",
    description:
      "Create and edit custom entity types (kinds of item, such as Weapons or Starships, with their own fields), add ready-made ones for species, cultures, languages, magic systems, spells, and technologies, and set the color and custom fields of the built-in CHARACTER, LOCATION, and ORGANIZATION types. Every type has showSheetOnWiki, which hides its sheet from the public wiki when false, and a custom type has actsAsCharacter, which lets its records speak in conversations and give quests. To remove a custom type, use the delete tool.",
    steps: [
      {
        key: "add_ready_made",
        operation: "add_ready_made_types",
        single: true,
      },
      { key: "create", operation: "create_entity_type" },
      {
        key: "update",
        operation: "update_entity_type",
        renameField: "name",
        renames: { kind: "entity_type", from: "slug", to: { result: "slug" } },
        refers: [{ kind: "entity_type", fields: ["slug"] }],
      },
      {
        key: "set_built_in_colors",
        operation: "update_built_in_type_color",
      },
      {
        key: "set_built_in_fields",
        operation: "update_entity_field_schema",
      },
    ],
  },
  {
    name: "gallery",
    title: "Edit entity galleries",
    playerDescription:
      "Add uploaded images (ids from upload_image) to the galleries of the characters assigned to you, change their label, caption, crop, or profile image, and reorder a gallery.",
    description:
      "Add uploaded images (ids from upload_image) to entities' galleries, change their label, caption, crop, or profile image, and reorder a gallery. To take an image out of a gallery, use the delete tool.",
    steps: [
      { key: "add", operation: "add_gallery_image" },
      { key: "update", operation: "update_gallery_image" },
      { key: "reorder", operation: "reorder_gallery" },
    ],
  },
  {
    name: "maps",
    title: "Create and edit maps",
    description:
      "Create maps from uploaded images (upload_image first), rename them, replace their image, set the place a map shows and its scale, pin location entities on them, draw routes between pins (roads that travel paths follow, and journeys' own routes), draw regions such as a kingdom's borders, which can change over the story, and group pins, routes, and regions on layers, which can be secret. Timeline events and scenes set at pinned locations show on the map over time, and journeys (timeline events with travelledFromSlug) move their travelers along the way. To remove a map or a pin, route, region, or layer of one, use the delete tool.",
    steps: [
      { key: "create", operation: "create_map" },
      {
        key: "update",
        operation: "update_map",
        renames: { kind: "map", from: "mapSlug", to: { result: "slug" } },
        refers: [{ kind: "map", fields: ["mapSlug"] }],
      },
      // Before what can be put on a layer.
      {
        key: "set_layers",
        operation: "set_map_layers",
        refers: [{ kind: "map", fields: ["mapSlug"] }],
      },
      {
        key: "place_pins",
        operation: "place_map_pins",
        refers: [{ kind: "map", fields: ["mapSlug"] }],
      },
      {
        key: "set_routes",
        operation: "set_map_routes",
        refers: [{ kind: "map", fields: ["mapSlug"] }],
      },
      {
        key: "set_regions",
        operation: "set_map_regions",
        refers: [{ kind: "map", fields: ["mapSlug"] }],
      },
    ],
  },
  {
    name: "story_facts",
    title: "Create and edit story facts",
    description:
      "Create, rename, and merge story facts: what the story remembers, such as whether the party met someone, a companion's approval, or the faction they joined. Quests and conversations check facts in conditions and change them with outcomes, so create a number or a text here before a quest or conversation uses it. list_story_facts has the ids. To remove a fact that nothing uses, use the delete tool.",
    steps: [
      { key: "create", operation: "create_story_fact" },
      { key: "update", operation: "update_story_fact" },
      { key: "merge", operation: "merge_story_facts" },
    ],
  },
  {
    name: "conversations",
    title: "Create and edit conversations",
    description:
      "Create and edit written conversations: trees of lines said by characters and replies of the party or player, with named endings. Quests use them as cards on their flowcharts, so create a conversation before the quest card that shows it. To remove one, use the delete tool.",
    steps: [
      { key: "create", operation: "create_conversation" },
      {
        key: "update",
        operation: "update_conversation",
        renames: {
          kind: "conversation",
          from: "conversationSlug",
          to: { result: "slug" },
        },
        refers: [{ kind: "conversation", fields: ["conversationSlug"] }],
      },
      {
        key: "edit_lines",
        operation: "edit_conversation_lines",
        refers: [{ kind: "conversation", fields: ["conversationSlug"] }],
      },
    ],
  },
  {
    name: "quests",
    title: "Create and edit quests",
    description:
      "Create and edit quests: what they are about, who gives them, and the flowchart of steps, choices, conversations, and endings that the GM or designer prepares. Players see only the name, summary, status, giver, and reward, and only once shownToPlayers is on. To remove a quest, use the delete tool.",
    steps: [
      { key: "create", operation: "create_quest" },
      {
        key: "update",
        operation: "update_quest",
        renameField: "name",
        renames: { kind: "quest", from: "questSlug", to: { result: "slug" } },
        refers: [{ kind: "quest", fields: ["questSlug"] }],
      },
      {
        key: "edit_flow",
        operation: "edit_quest_flow",
        refers: [{ kind: "quest", fields: ["questSlug"] }],
      },
    ],
  },
  {
    name: "knowledge",
    title: "Reveal and hide secrets",
    description:
      "Reveal something hidden from players to a character, one player, or all players, from an event of the story or from the start, or hide it from them again; and move the players' present, which says how far they are in the story. get_knowledge shows who knows something now, and get_character_knowledge what a character knows. Neither ever changes the public wiki.",
    steps: [
      { key: "change", operation: "change_knowledge" },
      { key: "players_now", operation: "set_players_now", single: true },
    ],
  },
  {
    name: "world",
    title: "Edit world settings",
    description:
      "Change this world's settings: its name, description, visibility, theme, and whether characters use pronouns, the writing style guide, the timeline calendar, and the credit on its public pages. Each is one object, not a list.",
    steps: [
      { key: "project", operation: "update_project", single: true },
      { key: "style_guide", operation: "update_style_guide", single: true },
      {
        key: "timeline_config",
        operation: "update_timeline_config",
        single: true,
      },
      { key: "credit", operation: "update_world_credit", single: true },
    ],
  },
];

/** The fields a delete item can carry, besides kind. */
type Address = "slug" | "id" | "name" | "characterSlug" | "locationSlug";
type DeleteItem = { kind: string } & Partial<Record<Address, string>> & {
    entities?: "move" | "delete";
    moveTo?: string;
  };

interface DeleteKind {
  operation: string;
  /** The item fields this kind requires. */
  needs: Address[];
  /** Extra item fields this kind accepts. */
  accepts?: (keyof DeleteItem)[];
  /** The operation's arguments for an item. */
  args: (item: DeleteItem) => Record<string, unknown>;
}

/**
 * Everything the delete tool removes. Taking a character out of an
 * organization is here too: it deletes a membership relationship, and
 * keeping every removal in this one destructive tool means a client that
 * confirms destructive calls confirms all of them.
 */
export const DELETE_KINDS: Record<string, DeleteKind> = {
  entity: {
    operation: "delete_entity",
    needs: ["slug"],
    args: (i) => ({ entitySlug: i.slug }),
  },
  entity_type: {
    operation: "delete_entity_type",
    needs: ["slug"],
    accepts: ["entities", "moveTo"],
    args: (i) => ({ slug: i.slug, entities: i.entities, moveTo: i.moveTo }),
  },
  tag: {
    operation: "delete_tag",
    needs: ["name"],
    args: (i) => ({ tag: i.name }),
  },
  relationship: {
    operation: "delete_relationship",
    needs: ["id"],
    args: (i) => ({ relationshipId: i.id }),
  },
  org_member: {
    operation: "remove_org_member",
    needs: ["slug", "characterSlug"],
    args: (i) => ({
      organizationSlug: i.slug,
      characterSlug: i.characterSlug,
    }),
  },
  gallery_image: {
    operation: "remove_gallery_image",
    needs: ["slug", "id"],
    args: (i) => ({ entitySlug: i.slug, imageId: i.id }),
  },
  timeline_event: {
    operation: "delete_timeline_event",
    needs: ["id"],
    args: (i) => ({ eventId: i.id }),
  },
  era: {
    operation: "delete_era",
    needs: ["slug"],
    args: (i) => ({ eraSlug: i.slug }),
  },
  lore_article: {
    operation: "delete_lore_article",
    needs: ["slug"],
    args: (i) => ({ articleSlug: i.slug }),
  },
  lore_category: {
    operation: "delete_lore_category",
    needs: ["name"],
    args: (i) => ({ category: i.name }),
  },
  plotline: {
    operation: "delete_plotline",
    needs: ["slug"],
    args: (i) => ({ plotlineSlug: i.slug }),
  },
  plot_point: {
    operation: "delete_plot_point",
    needs: ["id"],
    args: (i) => ({ plotPointId: i.id }),
  },
  plot_structure: {
    operation: "delete_plot_structure",
    needs: ["id"],
    args: (i) => ({ structureId: i.id }),
  },
  work: {
    operation: "delete_work",
    needs: ["slug"],
    args: (i) => ({ workSlug: i.slug }),
  },
  chapter: {
    operation: "delete_chapter",
    needs: ["id"],
    args: (i) => ({ chapterId: i.id }),
  },
  scene: {
    operation: "delete_scene",
    needs: ["id"],
    args: (i) => ({ sceneId: i.id }),
  },
  map: {
    operation: "delete_map",
    needs: ["slug"],
    args: (i) => ({ mapSlug: i.slug }),
  },
  map_pin: {
    operation: "remove_map_pin",
    needs: ["slug", "locationSlug"],
    args: (i) => ({ mapSlug: i.slug, locationSlug: i.locationSlug }),
  },
  map_route: {
    operation: "remove_map_route",
    needs: ["slug", "id"],
    args: (i) => ({ mapSlug: i.slug, routeId: i.id }),
  },
  map_region: {
    operation: "remove_map_region",
    needs: ["slug", "id"],
    args: (i) => ({ mapSlug: i.slug, regionId: i.id }),
  },
  map_layer: {
    operation: "remove_map_layer",
    needs: ["slug", "id"],
    args: (i) => ({ mapSlug: i.slug, layerId: i.id }),
  },
  quest: {
    operation: "delete_quest",
    needs: ["slug"],
    args: (i) => ({ questSlug: i.slug }),
  },
  conversation: {
    operation: "delete_conversation",
    needs: ["slug"],
    args: (i) => ({ conversationSlug: i.slug }),
  },
  story_fact: {
    operation: "delete_story_fact",
    needs: ["id"],
    args: (i) => ({ factId: i.id }),
  },
};

const ITEM_FIELDS: (keyof DeleteItem)[] = [
  "slug",
  "id",
  "name",
  "characterSlug",
  "locationSlug",
  "entities",
  "moveTo",
];

const RUN_NOTE = `Everything in one call is one change: either all of it is saved or, when anything fails, none of it is, and it is one entry in the world's history, so undo_change with the returned historyEntryId undoes all of it. One call makes at most ${MAX_ITEMS} changes across all its lists.`;

const ERROR_NOTE =
  'A refused call returns {error, failed}. error reads "<where> failed, so nothing was saved: <reason>". For one item, <where> is "<list>[<index>]" and failed is {list, index}, with index from 0. For a whole list (such as one with too many items) or a single object, <where> is the list\'s name and failed is {list}. For the call as a whole, <where> is the tool\'s name and failed is left out.';

const deleteDescription = (
  withQuests: boolean,
) => `Delete records of any kind, 1 to ${MAX_ITEMS} in one call. Confirm with the user before deleting. Each item names its kind and the record:
- entity (slug): also removes its relationships, tag links, gallery, other names, memberships, and links to events, lore, plot points, and scenes; child organizations become top-level.
- entity_type (slug): a custom type. If it still holds entities, set entities to "move" with moveTo (another type's slug), or to "delete" to delete them too; check get_entity_type_deletion_impact first.
- tag (name): removed from every entity and article that has it.
- relationship (id).
- org_member (slug of the organization, characterSlug): deletes the character's membership in the organization; both entities are kept. Refused when the pair has more than one membership: the error lists their relationship ids, and you delete one as a relationship (id) instead.
- gallery_image (slug of the entity, id of the image): the first remaining image becomes the profile image if this was it.
- timeline_event (id): linked scenes and plot points are kept but unlinked; other names, statuses, and relationships whose period starts or ends at it, and shapes of map regions that start at it, keep its date and are marked needsEvent until they get a new event, and undoing the delete links them to it again. Deleting an event that is secret or after the story cutoff can show players or the public what it was hiding; check get_timeline_event_deletion_impact first, and tell the user what it lists.
- era (slug): its events are kept with their dates.
- lore_article (slug): sub-articles become top-level.
- lore_category (name): its articles become uncategorized.
- plotline (slug): with its plot points.
- plot_point (id).
- plot_structure (id): one of the world's own; plotlines made from it stay as they are.
- work (slug): with its chapters, scenes, and their prose.
- chapter (id): with its scenes and their prose.
- scene (id): with its prose.
- map (slug): with its layers, pins, routes, and regions; the locations stay.
- map_pin (slug of the map, locationSlug): takes the location's pin off the map, with the routes that end there.
- map_route (slug of the map, id of the route from get_map): takes the route off the map; its pins stay.
- map_region (slug of the map, id of the region from get_map): takes the region off the map; its place or organization stays.
- map_layer (slug of the map, id of the layer from get_map): what is on it moves to the base layer, so players then see what was on a secret layer; tell the user before deleting one.${
  withQuests
    ? `
- quest (slug): with its flowchart; its conversations stay.
- conversation (slug): with its lines. Refused while a quest uses it.
- story_fact (id from list_story_facts). Refused while a condition or outcome uses it.`
    : ""
}
${SLUG_SOURCES} Either every item is deleted or, when one fails, nothing is. The call is one entry in the world's history, so undo_change with the returned historyEntryId restores everything it deleted, with its links. Returns {historyEntryId, results}. ${ERROR_NOTE}`;

/** Why a call was refused; nothing has been saved when it's thrown. */
class CallRefused extends Error {
  constructor(
    /** Where the problem is: "update[2]", "project", or the tool's name. */
    readonly at: string,
    readonly reason: string,
    readonly position?: { list: string; index?: number },
    /** The item that threw while it ran, and what it threw. */
    readonly thrown?: { item: PlannedItem; error: unknown },
  ) {
    super(reason);
  }
}

function refusedResult(err: CallRefused) {
  return errorResult({
    error: `${err.at} failed, so nothing was saved: ${err.reason}`,
    ...(err.position && { failed: err.position }),
  });
}

/** One item of a call: the operation that runs it and its arguments. */
interface PlannedItem {
  operation: Operation;
  args: Record<string, unknown>;
  step?: Step;
}

/** One list of a call. */
interface Planned {
  list: string;
  single: boolean;
  items: PlannedItem[];
}

/** A refusal naming an item of a call's list. */
function itemRefused(
  step: Planned,
  index: number,
  reason: string,
  thrown?: CallRefused["thrown"],
) {
  return step.single
    ? new CallRefused(step.list, reason, { list: step.list }, thrown)
    : new CallRefused(
        `${step.list}[${index}]`,
        reason,
        { list: step.list, index },
        thrown,
      );
}

/** The values of an item's fields that refer to records of a kind. */
function referencedValues(args: Record<string, unknown>, fields: string[]) {
  return fields.flatMap((field) => {
    const value = args[field];
    if (typeof value === "string") return [value];
    if (Array.isArray(value))
      return value.filter((v): v is string => typeof v === "string");
    return [];
  });
}

/**
 * Runs a call's items in order as one ledger batch: one transaction, one
 * history operation that undo_change reverses whole, and the ledger's limits
 * on batches. Nothing is saved when an item fails.
 *
 * A call that may rename a record whose references are rewritten takes the
 * world's rename lock, so renames run one at a time; other calls take no
 * lock. When the call collides with concurrent work, the ledger rolls it back
 * and runs it again (see AuditLedgerService.batch). What must happen once per
 * call, whatever the ledger rolls back or repeats, is in the operations'
 * beforeCall and afterRefusal, which run outside the batch.
 */
async function runPlan(
  reg: ToolRegistrar,
  tool: string,
  plan: Planned[],
  ledger: AuditLedgerService,
  ctx: McpAuthContext,
  logger: Logger,
) {
  const renames = plan.some((step) =>
    step.items.some(
      (item) =>
        item.step?.renameField !== undefined &&
        item.args[item.step.renameField] !== undefined,
    ),
  );

  const setsCalendar = plan.some((step) =>
    step.items.some(({ operation, args }) => operation.setsCalendar?.(args)),
  );

  const reasonFor = (err: unknown) =>
    // A player's item gets one "not found" for hidden and missing records
    // alike.
    toolErrorMessage(ctx.role === "PLAYER" ? readerNotFound(err) : err, logger);

  for (const step of plan) {
    for (const [index, { operation, args }] of step.items.entries()) {
      if (!operation.beforeCall) continue;
      const earlier = step.items.slice(0, index).map((item) => item.args);
      try {
        await operation.beforeCall(args, earlier);
      } catch (err) {
        throw itemRefused(step, index, reasonFor(err));
      }
    }
  }

  const { result: outputs, historyEntryId } = await ledger
    .batch(
      ctx.projectId,
      auditContextFromMcp(ctx),
      // The ledger runs this again when the database rolls it back because
      // of concurrent work, so everything it changes starts here.
      async () => {
        reg.forgetVisibility();
        // A slug or name a record had before an earlier item renamed it,
        // mapped to that record's current one, per kind.
        const renamed = new Map<string, string>();
        const recordRename = (kind: RenamedKind, from: string, to: string) => {
          const prefix = `${kind}:`;
          // The new name belongs to this record now, even if it was another
          // record's old name.
          renamed.delete(prefix + matchKey(kind, to));
          // Earlier names of this record now lead to its newest one.
          for (const [key, current] of renamed) {
            if (
              key.startsWith(prefix) &&
              matchKey(kind, current) === matchKey(kind, from)
            ) {
              renamed.set(key, to);
            }
          }
          renamed.set(prefix + matchKey(kind, from), to);
        };

        const done: unknown[][] = [];
        for (const step of plan) {
          const results: unknown[] = [];
          for (const [index, item] of step.items.entries()) {
            for (const { kind, fields } of item.step?.refers ?? []) {
              for (const value of referencedValues(item.args, fields)) {
                const now = renamed.get(`${kind}:${matchKey(kind, value)}`);
                if (now !== undefined) {
                  throw itemRefused(
                    step,
                    index,
                    `${RENAMED_LABEL[kind]} "${value}" was renamed to "${now}" earlier in this call; use "${now}".`,
                  );
                }
              }
            }
            let output: unknown;
            try {
              output = await item.operation.run(item.args);
            } catch (err) {
              // A collision with concurrent work rolls the whole call back;
              // the ledger runs it again rather than blaming this item.
              if (isRetryableConflict(err)) throw err;
              throw itemRefused(step, index, reasonFor(err), {
                item,
                error: err,
              });
            }
            results.push(output);
            const rename = item.step?.renames;
            if (rename) {
              const from = item.args[rename.from];
              const to =
                "result" in rename.to
                  ? (output as Record<string, unknown> | null)?.[
                      rename.to.result
                    ]
                  : item.args[rename.to.arg];
              if (
                typeof from === "string" &&
                typeof to === "string" &&
                matchKey(rename.kind, from) !== matchKey(rename.kind, to)
              ) {
                recordRename(rename.kind, from, to);
              }
            }
          }
          done.push(results);
        }
        return done;
      },
      { lockRenames: renames, setsCalendar },
    )
    .catch(async (err: unknown) => {
      if (err instanceof CallRefused && err.thrown) {
        const { item, error } = err.thrown;
        await item.operation.afterRefusal?.(item.args, error);
      }
      // The ledger refused the call as a whole: a world busy with a rename for
      // too long, more history than the plan keeps, or collisions with
      // concurrent work that outlasted its retries.
      if (err instanceof HttpException || isRetryableConflict(err)) {
        throw new CallRefused(tool, toolErrorMessage(err, logger));
      }
      throw err;
    });

  // Committed: add the reference report to each result that writes text.
  const results: Record<string, unknown> = {};
  for (const [position, step] of plan.entries()) {
    const shaped = [];
    for (const [index, output] of outputs[position]!.entries()) {
      const finished = await step.items[index]!.operation.finish(output);
      shaped.push(isToolResult(finished) ? referenceable(finished) : finished);
    }
    results[step.list] = step.single ? shaped[0] : shaped;
  }
  return { historyEntryId, results };
}

/** Readable zod problems, with paths relative to the item. */
function describeIssues(issues: z.core.$ZodIssue[], skip: number): string {
  return issues
    .map((issue) => {
      const path = issue.path.slice(skip).join(".");
      return path ? `${path}: ${issue.message}` : issue.message;
    })
    .join("; ");
}

/**
 * Validates a call's arguments against the tool's schema and reports the
 * first failing list item, or the problem with the call itself, in the
 * tools' error shape.
 */
function parseCall<S extends z.ZodType>(
  tool: string,
  schema: S,
  args: unknown,
  single: (list: string) => boolean,
): z.infer<S> {
  const raw = args ?? {};
  const parsed = schema.safeParse(raw);
  if (parsed.success) {
    // zod drops unknown keys of nested objects, such as an entry of an
    // entity's names; refuse them too rather than lose them silently.
    const dropped = droppedKey(raw, parsed.data, []);
    if (dropped) {
      const { path, key } = dropped;
      const problem = (skip: number) => {
        const at = path.slice(skip).join(".");
        return `${at ? `${at}: ` : ""}unknown field "${key}"`;
      };
      const [list, index] = path;
      if (typeof list !== "string") throw new CallRefused(tool, problem(0));
      if (single(list) || typeof index !== "number") {
        return refuse(list, { list }, problem(1));
      }
      return refuse(`${list}[${index}]`, { list, index }, problem(2));
    }
    return parsed.data;
  }
  const issues = parsed.error.issues;
  const first = issues[0]!;
  const [list, index] = first.path;
  if (typeof list !== "string") {
    throw new CallRefused(tool, describeIssues(issues, 0));
  }
  if (single(list) || typeof index !== "number") {
    const own = issues.filter((i) => i.path[0] === list);
    return refuse(list, { list }, describeIssues(own, 1));
  }
  const own = issues.filter((i) => i.path[0] === list && i.path[1] === index);
  return refuse(`${list}[${index}]`, { list, index }, describeIssues(own, 2));
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The first key that the raw arguments have and the parsed ones lost, with
 * the path to the object that held it. Schemas here don't transform values,
 * so a key missing after parsing is one the schema didn't know.
 */
function droppedKey(
  raw: unknown,
  parsed: unknown,
  path: (string | number)[],
): { path: (string | number)[]; key: string } | null {
  if (Array.isArray(raw) && Array.isArray(parsed)) {
    for (const [index, item] of raw.entries()) {
      const found = droppedKey(item, parsed[index], [...path, index]);
      if (found) return found;
    }
    return null;
  }
  if (!isPlainObject(raw) || !isPlainObject(parsed)) return null;
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined) continue;
    if (!(key in parsed)) return { path, key };
    const found = droppedKey(value, parsed[key], [...path, key]);
    if (found) return found;
  }
  return null;
}

function refuse(
  at: string,
  position: { list: string; index?: number },
  reason: string,
): never {
  throw new CallRefused(at, reason, position);
}

/** A strict object: an unknown key is refused, naming the known ones. */
function strictWithKeys<T extends z.ZodRawShape>(shape: T, what: string) {
  const known = Object.keys(shape).join(", ");
  return z.strictObject(shape, {
    error: (issue) =>
      issue.code === "unrecognized_keys"
        ? `unknown ${what} ${issue.keys.map((k) => `"${k}"`).join(", ")}; known: ${known}`
        : undefined,
  });
}

/** An operation's input as a list item: unknown fields are refused too. */
function strictItem(input: z.ZodObject<z.ZodRawShape>) {
  return input.strict();
}

/**
 * The write tools: one per resource kind (RESOURCE_TOOLS) and one delete
 * tool for every kind. Register them after every operation they run.
 */
export function registerWriteTools(
  reg: ToolRegistrar,
  ctx: McpAuthContext,
  ledger: AuditLedgerService,
  logger: Logger,
) {
  if (!reg.canWrite) return;

  // An operation no tool exposes would be unreachable over MCP.
  const exposed = new Set([
    ...RESOURCE_TOOLS.flatMap((tool) => tool.steps.map((s) => s.operation)),
    ...Object.values(DELETE_KINDS).map((kind) => kind.operation),
  ]);
  const unexposed = reg.operationNames.filter((name) => !exposed.has(name));
  if (unexposed.length) {
    throw new Error(`No MCP tool exposes ${unexposed.join(", ")}.`);
  }

  for (const tool of RESOURCE_TOOLS) {
    // A player's connection registers only the operations on their own
    // characters (see OperationOptions.forPlayers); a tool keeps the lists
    // its connection has.
    const steps = tool.steps
      .filter((step) => reg.hasOperation(step.operation))
      .map((step) => ({
        step,
        operation: reg.operationNamed(step.operation),
      }));
    if (!steps.length) continue;
    const shape = Object.fromEntries(
      steps.map(({ step, operation }) => [
        step.key,
        (step.single
          ? strictItem(operation.input)
          : z.array(strictItem(operation.input)).max(MAX_ITEMS)
        )
          .optional()
          .describe(operation.description),
      ]),
    );
    const input = strictWithKeys(shape, "list");
    const keys = steps.map(({ step }) => step.key);
    const isSingle = (list: string) =>
      steps.some(({ step }) => step.key === list && step.single);
    const writesText = steps.some(({ operation }) => operation.references);
    const renamesSomething = tool.steps.some((step) => step.renames);

    reg.tool(
      tool.name,
      {
        title: tool.title,
        description: `${(reg.isPlayer && tool.playerDescription) || tool.description} ${SLUG_SOURCES} Send only the lists you need. They run in this order: ${keys.join(", ")}.${renamesSomething ? " After a list renames a record, later items in the same call must use its new slug or name; the old one is refused." : ""} ${RUN_NOTE} Returns {historyEntryId, results}, with results under the same keys and in the same order as your items. ${ERROR_NOTE}${writesText ? REFERENCE_SYNTAX : ""}`,
        access: "write",
        // Offered to a player when one of their operations is in it.
        roles: "players",
        checksInput: true,
        input,
      },
      async (raw) => {
        try {
          const args = parseCall(tool.name, input, raw, isSingle) as Record<
            string,
            unknown
          >;
          const plan: Planned[] = steps
            // An empty list asks for nothing; clients often send every key.
            .filter(({ step }) => {
              const value = args[step.key];
              return Array.isArray(value)
                ? value.length > 0
                : value !== undefined;
            })
            .map(({ step, operation }) => ({
              list: step.key,
              single: Boolean(step.single),
              items: (step.single
                ? [args[step.key] as Record<string, unknown>]
                : (args[step.key] as Record<string, unknown>[])
              ).map((item) => ({ operation, args: item, step })),
            }));
          const empty = plan.find(
            (step) =>
              step.single &&
              Object.values(step.items[0]!.args).every((v) => v === undefined),
          );
          if (empty) {
            throw new CallRefused(empty.list, "send at least one field", {
              list: empty.list,
            });
          }
          if (!plan.length) {
            throw new CallRefused(
              tool.name,
              `send at least one of: ${keys.join(", ")}`,
            );
          }
          const total = plan.reduce((n, step) => n + step.items.length, 0);
          if (total > MAX_ITEMS) {
            throw new CallRefused(
              tool.name,
              `${total} changes is more than the ${MAX_ITEMS} one call can make; split them across calls`,
            );
          }
          return await runPlan(reg, tool.name, plan, ledger, ctx, logger);
        } catch (err) {
          if (err instanceof CallRefused) return refusedResult(err);
          throw err;
        }
      },
    );
  }

  // Quests and conversations are registered only while quests are on.
  const kinds = Object.keys(DELETE_KINDS).filter((kind) =>
    reg.hasOperation(DELETE_KINDS[kind]!.operation),
  ) as [string, ...string[]];
  const withQuests = kinds.includes("quest");
  const deleteItem = strictWithKeys(
    {
      kind: z.enum(kinds).describe("What kind of record to delete"),
      slug: z
        .string()
        .min(1)
        .max(200)
        .optional()
        .describe(
          `Slug, for entity, entity_type, era, lore_article, plotline, work, ${withQuests ? "map, quest, and conversation" : "and map"}; the entity's slug for gallery_image, the organization's for org_member, and the map's for map_pin, map_route, map_region, and map_layer`,
        ),
      id: z
        .string()
        .min(1)
        .max(64)
        .optional()
        .describe(
          `Id, for relationship, timeline_event, plot_point, plot_structure, chapter, ${withQuests ? "scene, and story_fact" : "and scene"}; the image's id for gallery_image; the route's, region's, or layer's for map_route, map_region, and map_layer`,
        ),
      name: z
        .string()
        .min(1)
        .max(200)
        .optional()
        .describe("Name, for tag (exact) and lore_category"),
      characterSlug: z
        .string()
        .min(1)
        .max(200)
        .optional()
        .describe("org_member only: the character's slug"),
      locationSlug: z
        .string()
        .min(1)
        .max(200)
        .optional()
        .describe("map_pin only: the pinned location's slug"),
      entities: z
        .enum(["move", "delete"])
        .optional()
        .describe("entity_type only: what happens to the entities it holds"),
      moveTo: z
        .string()
        .min(1)
        .max(200)
        .optional()
        .describe("entity_type only: the type slug to move them to"),
    },
    "field",
  );
  const deleteInput = strictWithKeys(
    { items: z.array(deleteItem).min(1).max(MAX_ITEMS) },
    "property",
  );

  reg.tool(
    "delete",
    {
      title: "Delete records",
      description: deleteDescription(withQuests),
      access: "write",
      destructive: true,
      checksInput: true,
      input: deleteInput,
    },
    async (raw) => {
      try {
        const { items } = parseCall("delete", deleteInput, raw, () => false);
        const planned = items.map((item, index): PlannedItem => {
          const at = (reason: string) =>
            refuse(`items[${index}]`, { list: "items", index }, reason);
          const kind = DELETE_KINDS[item.kind]!;
          const allowed = new Set([...kind.needs, ...(kind.accepts ?? [])]);
          const missing = kind.needs.filter((field) => !item[field]);
          const extra = ITEM_FIELDS.filter(
            (field) => item[field] !== undefined && !allowed.has(field),
          );
          if (missing.length || extra.length) {
            at(
              [
                `${item.kind} items take ${[...allowed].join(", ")}`,
                ...(missing.length ? [`missing ${missing.join(", ")}`] : []),
                ...(extra.length
                  ? [`${item.kind} items don't take ${extra.join(", ")}`]
                  : []),
              ].join("; "),
            );
          }
          const operation = reg.operationNamed(kind.operation);
          // The operation's own rules, such as tag name limits, apply too.
          const args = operation.input.safeParse(kind.args(item));
          if (!args.success) at(describeIssues(args.error.issues, 0));
          return { operation, args: args.data as Record<string, unknown> };
        });
        const { historyEntryId, results } = await runPlan(
          reg,
          "delete",
          [{ list: "items", single: false, items: planned }],
          ledger,
          ctx,
          logger,
        );
        return { historyEntryId, results: results.items };
      } catch (err) {
        if (err instanceof CallRefused) return refusedResult(err);
        throw err;
      }
    },
  );
}
