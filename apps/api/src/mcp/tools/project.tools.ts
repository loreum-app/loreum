import { z } from "zod";
import { PROJECT_THEMES } from "../../projects/dto/project-theme";
import { WORLD_KINDS } from "../../projects/dto/update-project.dto";
import { ProjectsService } from "../../projects/projects.service";
import { searchKinds, SearchService } from "../../search/search.service";
import type { McpSearchLimit } from "../mcp-search-limit";
import { EntityTypesService } from "../../entity-types/entity-types.service";
import { READY_MADE_TYPES } from "@loreum/types";
import { ReadyMadeService } from "../../templates/ready-made.service";
import { BuiltInTypesService } from "../../built-in-types/built-in-types.service";
import { BUILT_IN_ENTITY_TYPES } from "../../common/utils/built-in-entity-type";
import {
  TYPE_COLOR_MESSAGE,
  TYPE_COLOR_PATTERN,
} from "../../common/validation/type-color";
import {
  actsAsCharacterArg,
  fieldDefinitionSchema,
  showSheetOnWikiArg,
} from "./entity.tools";
import { TagsService } from "../../tags/tags.service";
import { McpAuthContext } from "../../oauth/oauth.types";
import { auditContextFromMcp } from "../../audit/audit.types";
import { isURL } from "class-validator";
import {
  CREDIT_NAME_MAX,
  HTTP_URL,
  URL_MAX,
} from "../../profiles/profile-rules";
import {
  ToolRegistrar,
  limitArg,
  textResult,
  typeName,
  mcpViewer,
} from "../tool-utils";
import { WorldAccessService } from "../../world-access/world-access.service";

export function registerProjectTools(
  reg: ToolRegistrar,
  ctx: McpAuthContext,
  deps: {
    projects: ProjectsService;
    search: SearchService;
    searchLimit: McpSearchLimit;
    entityTypes: EntityTypesService;
    builtInTypes: BuiltInTypesService;
    tags: TagsService;
    questsEnabled: boolean;
    worldAccess: WorldAccessService;
  },
) {
  const kinds = searchKinds(deps.questsEnabled);
  reg.tool(
    "get_project",
    {
      title: "Get project overview",
      description:
        "Overview of the connected world: name, description, timeline settings, and how much content exists of each kind. Call this first to orient yourself.",
      access: "read",
      input: z.object({}),
    },
    async () => deps.projects.getSummary(ctx.projectId, await reg.visibility()),
  );

  reg.tool(
    "search_project",
    {
      title: "Search the world",
      description: `Search the names and texts of every kind of record: characters/locations/organizations/items (entities) with their other names and custom fields, lore articles, timeline events and eras, works, chapters, and scenes with their manuscript, plotlines and plot points, ${deps.questsEnabled ? "quests, conversations, " : ""}maps, relationships, notes, and tags. Matches names first, then text; the beginning of a word is enough, and accents and small typing mistakes in names don't matter. A record is found when it has every word of the query. Returns slugs/ids you can pass to the get_* tools. Prefer this over listing everything when you know what you are looking for.`,
      access: "read",
      input: z.object({
        query: z
          .string()
          .min(1)
          .max(200)
          .describe("Words to search for (case-insensitive)"),
        types: z
          .array(z.enum(kinds))
          .optional()
          .describe(
            `Restrict to content kinds. Default: all of ${kinds.join(", ")}`,
          ),
        limit: limitArg(25, 100),
      }),
    },
    async ({ query, types, limit }) => {
      await deps.searchLimit.count(ctx.userId);
      const { results, total, preparing } = await deps.search.search(
        ctx.projectId,
        { q: query, types, limit },
        await reg.visibility(),
        await mcpViewer(deps.worldAccess, ctx, "member"),
      );
      return {
        // Offsets of the matched words are for drawing them on a page.
        results: results.map((result) => ({ ...result, marks: undefined })),
        total,
        ...(preparing && {
          note: "Records from before search was updated are still being added, so some may be missing.",
        }),
      };
    },
  );

  reg.tool(
    "get_entity_types",
    {
      title: "List custom entity types",
      description:
        "Custom item types defined for this world (beyond the built-in CHARACTER, LOCATION, ORGANIZATION) with their field schemas. Use the returned slug or id as item.itemTypeId when creating ITEM entities.",
      access: "read",
      input: z.object({}),
    },
    async () =>
      deps.entityTypes.findAllByProject(ctx.projectId, await reg.visibility()),
  );

  reg.tool(
    "get_built_in_types",
    {
      title: "List the built-in entity types",
      description:
        "The built-in CHARACTER, LOCATION, and ORGANIZATION types with the icon color chosen for each in this world. A type listed without a color has the default look.",
      access: "read",
      input: z.object({}),
    },
    async () => deps.builtInTypes.findAll(ctx.projectId),
  );

  reg.tool(
    "list_tags",
    {
      title: "List tags",
      description:
        "All tags in the world. Tags can be attached to entities and lore articles by name.",
      access: "read",
      input: z.object({}),
    },
    async () =>
      deps.tags.findAllByProject(ctx.projectId, await reg.visibility()),
  );
}

const iconArg = z
  .string()
  .max(64)
  .optional()
  .describe(
    "Lucide icon name in kebab case, e.g. rocket, swords, shield, crown. Names outside the web app's icon set show a box.",
  );

const typeColorArg = z
  .string()
  .regex(TYPE_COLOR_PATTERN, TYPE_COLOR_MESSAGE)
  .describe("Icon color as a hex color, e.g. #3b82f6");

const typeFieldSchemaArg = z
  .array(fieldDefinitionSchema)
  .optional()
  .describe(
    "The type's fields, in display order. Replaces the whole schema when given.",
  );

const tagName = z.string().min(1).max(50);

const tagColorArg = z
  .string()
  .regex(TYPE_COLOR_PATTERN, TYPE_COLOR_MESSAGE)
  .describe("Hex color, e.g. #3b82f6");

/** A credit string as UpdateWorldCreditDto stores it: trimmed, blank as null. */
const trimToNull = (value: string | null | undefined) => value?.trim() || null;

/** Mirrors UpdateWorldCreditDto's rules. */
const worldCreditInput = z
  .object({
    kind: z.enum(["NONE", "PROFILE", "CUSTOM"]),
    name: z
      .string()
      .nullable()
      .optional()
      .describe(
        `The credited name, required for CUSTOM (at most ${CREDIT_NAME_MAX} characters)`,
      ),
    url: z
      .string()
      .nullable()
      .optional()
      .describe("Optional http or https link for a CUSTOM credit"),
  })
  .superRefine((credit, issues) => {
    if (credit.kind !== "CUSTOM") return;
    const name = trimToNull(credit.name);
    const url = trimToNull(credit.url);
    if (!name) {
      issues.addIssue({
        code: "custom",
        path: ["name"],
        message: "A custom credit needs a name",
      });
    } else if (name.length > CREDIT_NAME_MAX) {
      issues.addIssue({
        code: "custom",
        path: ["name"],
        message: `A credit name can be at most ${CREDIT_NAME_MAX} characters`,
      });
    }
    if (url && (url.length > URL_MAX || !isURL(url, HTTP_URL))) {
      issues.addIssue({
        code: "custom",
        path: ["url"],
        message: "The credit link must be an http or https URL",
      });
    }
  });

/**
 * World-settings writes. Registered after the ChatGPT connector tools so that
 * `search`/`fetch` keep their place right behind the orientation tools.
 */
export function registerProjectWriteTools(
  reg: ToolRegistrar,
  ctx: McpAuthContext,
  deps: {
    projects: ProjectsService;
    entityTypes: EntityTypesService;
    builtInTypes: BuiltInTypesService;
    readyMade: ReadyMadeService;
    tags: TagsService;
    worldAccess: WorldAccessService;
  },
) {
  reg.tool(
    "get_ready_made_types",
    {
      title: "List the ready-made types",
      description:
        "The types Loreum can add to this world with their fields already made: species, cultures, languages, magic systems, spells and abilities, and technologies. added is the world's type that is this one already, and uses is a type of the author's own that adding it would use. speciesAsText counts the characters whose species is only text, and skipped those whose text can't name a record. Add them with entity_types.",
      access: "read",
      // It reads the species of hidden characters.
      roles: "authors",
      input: z.object({}),
    },
    async () => deps.readyMade.list(ctx.projectId),
  );

  reg.operation(
    "add_ready_made_types",
    {
      description:
        "Add ready-made types (see get_ready_made_types) with their fields and the links between them. Species and cultures also give characters a link field. A type the world has already is left as it is. linkSpecies turns the species written as text on characters into species records and links them, up to 200 characters at a time; remainingCharacters says how many are left for another call, and skippedCharacters how many keep their text because it can't name a record. To say what needs what between their entities, such as a spell that needs another, use relationships with a meaning.",
      input: z.object({
        types: z.array(z.enum(READY_MADE_TYPES)).describe("The types to add"),
        linkSpecies: z.boolean().optional(),
      }),
    },
    async (input) =>
      deps.readyMade.addInBatch(ctx.projectId, input, auditContextFromMcp(ctx)),
  );

  reg.operation(
    "create_entity_type",
    {
      description:
        "Define a new custom item type for this world (e.g. Weapons, Starships). Optionally give it typed fields, such as numbers with units and ranges grouped into sections for a game stat block. Returns the type, whose slug or id is used as item.itemTypeId when creating ITEM entities.",
      input: z.object({
        name: typeName(50).describe("Display name, e.g. Weapons"),
        description: z
          .string()
          .max(500)
          .optional()
          .describe("What this type covers, shown under its heading"),
        icon: iconArg,
        color: typeColorArg.optional(),
        fieldSchema: typeFieldSchemaArg,
        showSheetOnWiki: showSheetOnWikiArg,
        actsAsCharacter: actsAsCharacterArg,
      }),
    },
    async (input) =>
      deps.entityTypes.create(ctx.projectId, input, auditContextFromMcp(ctx)),
  );

  reg.operation(
    "update_entity_type",
    {
      description:
        "Rename a custom entity type or change its description, icon, color, field schema, whether the public wiki shows its sheet, or whether its records are characters. Renaming changes the type's slug. Only the fields you pass are changed; fieldSchema replaces the whole schema, and values of removed fields stay on entities until cleared.",
      input: z.object({
        slug: z.string().describe("Current slug of the type to update"),
        name: z.string().min(1).max(50).optional(),
        description: z
          .string()
          .max(500)
          .optional()
          .describe("Pass an empty string to clear it"),
        icon: iconArg,
        color: typeColorArg.optional(),
        fieldSchema: typeFieldSchemaArg,
        showSheetOnWiki: showSheetOnWikiArg,
        actsAsCharacter: actsAsCharacterArg,
      }),
    },
    async ({ slug, ...dto }) =>
      deps.entityTypes.update(
        ctx.projectId,
        slug,
        dto,
        auditContextFromMcp(ctx),
      ),
  );

  reg.operation(
    "update_built_in_type_color",
    {
      description:
        "Choose the icon color of the built-in CHARACTER, LOCATION, or ORGANIZATION type in this world, as custom types have. Pass null to restore the default look.",
      input: z.object({
        entityType: z
          .enum(BUILT_IN_ENTITY_TYPES)
          .describe("The built-in entity type"),
        color: typeColorArg.nullable(),
      }),
    },
    async ({ entityType, color }) =>
      deps.builtInTypes.setColor(
        ctx.projectId,
        entityType,
        color,
        auditContextFromMcp(ctx),
      ),
  );

  reg.tool(
    "get_entity_type_deletion_impact",
    {
      title: "Check what deleting an entity type would remove",
      description:
        "How many entities a custom type holds, and how many relationships, timeline links, lore mentions, scene appearances, and tags would be destroyed if those entities were deleted with it. Call this before deleting the type with entities='delete'.",
      access: "read",
      // It counts hidden records, as its REST route ("read-all") does.
      roles: "authors",
      input: z.object({
        slug: z.string().describe("Slug of the type to inspect"),
      }),
    },
    async ({ slug }) => deps.entityTypes.deletionImpact(ctx.projectId, slug),
  );

  reg.operation(
    "delete_entity_type",
    {
      description:
        "Delete a custom entity type. If it still holds entities you must say what happens to them: entities='move' with moveTo=<slug> reassigns them, entities='delete' deletes them along with their relationships, timeline links, lore mentions, scene appearances, and tags. Without it the call is refused, because an entity with no type cannot be reached in the web app. The delete is recorded in the world's history, and undo_change restores the type with its entities, whether they were moved or deleted, and the deleted entities' links. Confirm with the user before deleting, and check get_entity_type_deletion_impact before deleting entities.",
      input: z.object({
        slug: z.string().describe("Slug of the type to delete"),
        entities: z
          .enum(["move", "delete"])
          .optional()
          .describe("Required when the type still holds entities"),
        moveTo: z
          .string()
          .optional()
          .describe("Destination type slug, required when entities='move'"),
      }),
    },
    async ({ slug, entities, moveTo }) => {
      await deps.entityTypes.delete(
        ctx.projectId,
        slug,
        {
          entities,
          to: moveTo,
        },
        auditContextFromMcp(ctx),
      );
      return { deleted: slug };
    },
  );

  reg.operation(
    "create_tag",
    {
      description:
        "Create a tag. Tag names are unique and match exactly, including case. Entities and lore articles also create missing tags when you name them in their tags field.",
      input: z.object({
        name: tagName,
        color: tagColorArg.optional(),
      }),
    },
    async (input) =>
      deps.tags.create(ctx.projectId, input, auditContextFromMcp(ctx)),
  );

  reg.operation(
    "update_tag",
    {
      description:
        "Rename a tag or change its color. Entities and lore articles that have the tag keep it under the new name.",
      input: z.object({
        tag: z.string().min(1).describe("Current tag name, matched exactly"),
        name: tagName.optional().describe("New name"),
        color: tagColorArg.optional(),
      }),
    },
    async ({ tag, ...dto }) =>
      deps.tags.update(ctx.projectId, tag, dto, auditContextFromMcp(ctx)),
  );

  reg.operation(
    "delete_tag",
    {
      description:
        "Delete a tag. It is removed from every entity and lore article that has it; those records are kept. The delete is recorded in the world's history, and undo_change restores the tag on all of them. Confirm with the user before deleting.",
      input: z.object({
        tag: z.string().min(1).describe("Tag name, matched exactly"),
      }),
    },
    async ({ tag }) => {
      await deps.tags.delete(ctx.projectId, tag, auditContextFromMcp(ctx));
      return textResult(`Deleted tag "${tag}".`);
    },
  );

  reg.operation(
    "update_project",
    {
      description:
        "Change this world's name, description, visibility, theme, type, or whether characters use pronouns. Renaming changes the project slug and therefore its URLs. Visibility PUBLIC publishes the world's wiki to anyone, UNLISTED shares it by direct link, PRIVATE keeps it to the owner — confirm with the user before making a world public. Theme changes the world's look and is not recorded in history.",
      input: z.object({
        name: z.string().min(1).max(100).optional(),
        description: z
          .string()
          .max(2000)
          .optional()
          .describe("Pass an empty string to clear it"),
        visibility: z.enum(["PRIVATE", "PUBLIC", "UNLISTED"]).optional(),
        theme: z
          .enum(PROJECT_THEMES)
          .optional()
          .describe(
            "The look of the workspace and the public wiki: loreum (the default), flat, fantasy (always light), or console (always dark). A plain setting: not recorded in history and not undoable; set it back to change it.",
          ),
        usePronouns: z
          .boolean()
          .optional()
          .describe(
            "Whether characters have pronouns. Off by default; while off, pronouns can't be written or read. Turning it off keeps saved pronouns. It's a plain setting with no history entry.",
          ),
        kind: z
          .enum(WORLD_KINDS)
          .optional()
          .describe(
            "The world's type: STORY (the default, with Authors and Readers), TABLETOP for a game played at a table (GMs and Players), or VIDEO_GAME (Designers and Readers). A plain setting with no history entry.",
          ),
        playersSeePartySheets: z
          .boolean()
          .optional()
          .describe(
            "In a TABLETOP world, whether players see the whole sheet of each other's characters. On by default. A player always sees their own characters' sheets. A plain setting with no history entry.",
          ),
        playersSeeNpcSheets: z
          .boolean()
          .optional()
          .describe(
            "In a TABLETOP world, whether players see the whole sheet of characters no player has (NPCs). Off by default; while off they see only the summary fields. To hide an NPC altogether, mark it secret. A plain setting with no history entry.",
          ),
        playersSeeStoryboard: z
          .boolean()
          .optional()
          .describe(
            "Whether the world's players or readers can open the storyboard. Off by default. While on, they read what the public wiki shows of the story: plotlines, works, chapters, and scene summaries, without anything secret or past the story cutoff, and a scene's text only where its work publishes the manuscript. A plain setting with no history entry.",
          ),
      }),
    },
    async (input) =>
      deps.projects.update(
        await mcpViewer(deps.worldAccess, ctx, "admin"),
        input,
        auditContextFromMcp(ctx),
      ),
  );

  reg.operation(
    "update_world_credit",
    {
      description: `Set who this world credits on its public pages. kind "PROFILE" credits the owner's public profile, shown only while that profile is published; "CUSTOM" credits the name you give, linked to url when you give one; "NONE" shows no credit. name and url are used only for CUSTOM and cleared otherwise. The credit is shown to everyone who can see the world, so confirm with the user before changing it.`,
      input: worldCreditInput,
    },
    async ({ kind, name, url }) =>
      deps.projects.saveCredit(
        await mcpViewer(deps.worldAccess, ctx, "admin"),
        { kind, name: trimToNull(name), url: trimToNull(url) },
        auditContextFromMcp(ctx),
      ),
  );
}
