import { BadRequestException, Logger } from "@nestjs/common";
import { z } from "zod";
import { AuditLedgerService } from "../../audit/audit-ledger.service";
import { auditContextFromMcp } from "../../audit/audit.types";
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

/** The most items one list in a write tool call, or the delete tool, takes. */
export const MAX_ITEMS = 100;

/**
 * One property of a resource tool: a list of items for an operation, or, for
 * a record a world has only one of, a single object.
 */
interface Step {
  key: string;
  operation: string;
  single?: boolean;
}

interface ResourceTool {
  name: string;
  title: string;
  /** What the tool manages and when to use it. */
  description: string;
  /** The tool's properties, in the order a call runs them. */
  steps: Step[];
}

/**
 * The write tools, one per kind of record people edit together. Each runs a
 * call's lists in the order given here, so a call can create a record and
 * then use it (an era before the events placed in it, a work before its
 * chapters).
 */
export const RESOURCE_TOOLS: ResourceTool[] = [
  {
    name: "entities",
    title: "Create and edit entities",
    description:
      "Create and edit the characters, locations, organizations, and items of this world, including their other names, statuses over time, tags, custom field values, and organization memberships. Check with search_project before creating, to avoid duplicates. To remove an entity or a membership, use the delete tool.",
    steps: [
      { key: "create", operation: "create_entity" },
      { key: "update", operation: "update_entity" },
      { key: "add_members", operation: "add_org_member" },
    ],
  },
  {
    name: "relationships",
    title: "Create and edit relationships",
    description:
      "Create and edit the labelled relationships between entities (the knowledge graph's edges). Entities are addressed by slug; list_relationships gives relationship ids. To remove a relationship, use the delete tool.",
    steps: [
      { key: "create", operation: "create_relationship" },
      { key: "update", operation: "update_relationship" },
    ],
  },
  {
    name: "timeline",
    title: "Create and edit timeline events and eras",
    description:
      "Create and edit timeline events and the eras that group them, and move an era with its events. Eras run first, so one call can create an era and place events in it by its slug (the era's name in lowercase with hyphens, which create_eras returns). Read get_project's timeline.dateGuide for the date fields this world's calendar uses. To remove an event or era, use the delete tool.",
    steps: [
      { key: "create_eras", operation: "create_era" },
      { key: "update_eras", operation: "update_era" },
      { key: "shift_eras", operation: "shift_era" },
      { key: "create_events", operation: "create_timeline_event" },
      { key: "update_events", operation: "update_timeline_event" },
    ],
  },
  {
    name: "lore",
    title: "Create and edit lore",
    description:
      "Create and edit lore articles and the categories that file them in the lore index. To remove an article or category, use the delete tool.",
    steps: [
      { key: "create_categories", operation: "create_lore_category" },
      { key: "update_categories", operation: "update_lore_category" },
      {
        key: "reorder_categories",
        operation: "reorder_lore_categories",
        single: true,
      },
      { key: "create_articles", operation: "create_lore_article" },
      { key: "update_articles", operation: "update_lore_article" },
    ],
  },
  {
    name: "story",
    title: "Create and edit the storyboard",
    description:
      "Create and edit the storyboard: plotlines and their plot points, and works with their chapters, scenes, and scene prose (the manuscript). Works and plotlines run before what they contain, so one call can create a work and its chapters by the work's slug (its title in lowercase with hyphens). Chapters and scenes need ids, so create a chapter before adding its scenes in a later call. To remove any of these, use the delete tool.",
    steps: [
      { key: "create_plotlines", operation: "create_plotline" },
      { key: "update_plotlines", operation: "update_plotline" },
      { key: "create_works", operation: "create_work" },
      { key: "update_works", operation: "update_work" },
      { key: "create_chapters", operation: "create_chapter" },
      { key: "update_chapters", operation: "update_chapter" },
      { key: "reorder_chapters", operation: "reorder_chapters" },
      { key: "create_scenes", operation: "create_scene" },
      { key: "update_scenes", operation: "update_scene" },
      { key: "reorder_scenes", operation: "reorder_scenes" },
      { key: "write_manuscripts", operation: "write_scene_manuscript" },
      { key: "create_plot_points", operation: "create_plot_point" },
      { key: "update_plot_points", operation: "update_plot_point" },
      { key: "reorder_plot_points", operation: "reorder_plot_points" },
    ],
  },
  {
    name: "tags",
    title: "Create and edit tags",
    description:
      "Create tags and rename or recolor them. Entities and lore articles also create missing tags when you name them in their tags field, so you only need this tool for a tag nothing has yet or to change one. To remove a tag, use the delete tool.",
    steps: [
      { key: "create", operation: "create_tag" },
      { key: "update", operation: "update_tag" },
    ],
  },
  {
    name: "entity_types",
    title: "Create and edit entity types",
    description:
      "Create and edit custom entity types (kinds of item, such as Weapons or Starships, with their own fields), and set the color and custom fields of the built-in CHARACTER, LOCATION, and ORGANIZATION types. To remove a custom type, use the delete tool.",
    steps: [
      { key: "create", operation: "create_entity_type" },
      { key: "update", operation: "update_entity_type" },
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
    description:
      "Add uploaded images (ids from upload_image) to entities' galleries, change their label, caption, crop, or profile image, and reorder a gallery. To take an image out of a gallery, use the delete tool.",
    steps: [
      { key: "add", operation: "add_gallery_image" },
      { key: "update", operation: "update_gallery_image" },
      { key: "reorder", operation: "reorder_gallery" },
    ],
  },
  {
    name: "world",
    title: "Edit world settings",
    description:
      "Change this world's settings: its name, description, and visibility, the writing style guide, the timeline calendar, and the credit on its public pages. Each is one object, not a list.",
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
type Address = "slug" | "id" | "name" | "characterSlug";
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
 * organization is here too: it discards the membership and its role, and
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
};

const ITEM_FIELDS: (keyof DeleteItem)[] = [
  "slug",
  "id",
  "name",
  "characterSlug",
  "entities",
  "moveTo",
];

const DELETE_DESCRIPTION = `Delete records of any kind, 1 to ${MAX_ITEMS} in one call. Confirm with the user before deleting. Each item names its kind and the record:
- entity (slug): also removes its relationships, tag links, gallery, other names, memberships, and links to events, lore, plot points, and scenes; child organizations become top-level.
- entity_type (slug): a custom type. If it still holds entities, set entities to "move" with moveTo (another type's slug), or to "delete" to delete them too; check get_entity_type_deletion_impact first.
- tag (name): removed from every entity and article that has it.
- relationship (id).
- org_member (slug of the organization, characterSlug): takes a character out of an organization; both entities are kept.
- gallery_image (slug of the entity, id of the image): the first remaining image becomes the profile image if this was it.
- timeline_event (id): linked scenes and plot points are kept but unlinked.
- era (slug): its events are kept with their dates.
- lore_article (slug): sub-articles become top-level.
- lore_category (name): its articles become uncategorized.
- plotline (slug): with its plot points.
- plot_point (id).
- work (slug): with its chapters, scenes, and their prose.
- chapter (id): with its scenes and their prose.
- scene (id): with its prose.
Either every item is deleted or, when one fails, nothing is; the error names the item's index (from 0). The call is one entry in the world's history, so undo_change with the returned historyEntryId restores everything it deleted, with its links. Returns {historyEntryId, results}.`;

/** A failed item; the call's transaction rolls back when it's thrown. */
class ItemFailed extends Error {
  constructor(
    /** Where the item is, such as "update[2]" or "project". */
    readonly at: string,
    readonly reason: string,
    readonly position: { list: string; index?: number },
  ) {
    super(reason);
  }
}

/** One list of a call; each item names the operation that runs it. */
interface Planned {
  list: string;
  single: boolean;
  items: { operation: Operation; args: Record<string, unknown> }[];
}

/**
 * Runs a call's items in order as one ledger batch: one transaction, one
 * history operation that undo_change reverses whole, and the ledger's
 * limits on batches. Nothing is saved when an item fails.
 */
async function runPlan(
  plan: Planned[],
  ledger: AuditLedgerService,
  ctx: McpAuthContext,
  logger: Logger,
) {
  const { result: outputs, historyEntryId } = await ledger.batch(
    ctx.projectId,
    auditContextFromMcp(ctx),
    async () => {
      const done: unknown[][] = [];
      for (const step of plan) {
        const results: unknown[] = [];
        for (const [index, item] of step.items.entries()) {
          try {
            results.push(await item.operation.run(item.args));
          } catch (err) {
            throw failure(step, index, toolErrorMessage(err, logger));
          }
        }
        done.push(results);
      }
      return done;
    },
  );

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

function failure(step: Planned, index: number, reason: string): ItemFailed {
  return step.single
    ? new ItemFailed(step.list, reason, { list: step.list })
    : new ItemFailed(`${step.list}[${index}]`, reason, {
        list: step.list,
        index,
      });
}

function failedResult(err: ItemFailed) {
  return errorResult({
    error: `${err.at} failed, so nothing was saved: ${err.reason}`,
    failed: err.position,
  });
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
    const operations = tool.steps.map((step) => ({
      ...step,
      operation: reg.operationNamed(step.operation),
    }));
    const shape = Object.fromEntries(
      operations.map(({ key, single, operation }) => [
        key,
        (single
          ? operation.input
          : z.array(operation.input).min(1).max(MAX_ITEMS)
        )
          .optional()
          .describe(operation.description),
      ]),
    );
    const keys = operations.map((o) => o.key);
    const writesText = operations.some((o) => o.operation.references);

    reg.tool(
      tool.name,
      {
        title: tool.title,
        description: `${tool.description} Send only the lists you need. They run in this order: ${keys.join(", ")}. Everything in one call is one change: either all of it is saved or, when an item fails, none of it is, and it is one entry in the world's history, so undo_change with the returned historyEntryId undoes all of it. Returns {historyEntryId, results}, with results under the same keys and in the same order as your items. An error names the failing list and item index (from 0).${writesText ? REFERENCE_SYNTAX : ""}`,
        access: "write",
        input: z.object(shape),
      },
      async (args) => {
        const plan: Planned[] = operations
          .filter(({ key }) => args[key] !== undefined)
          .map(({ key, single, operation }) => ({
            list: key,
            single: Boolean(single),
            items: (single
              ? [args[key] as Record<string, unknown>]
              : (args[key] as Record<string, unknown>[])
            ).map((item) => ({ operation, args: item })),
          }));
        if (!plan.length) {
          throw new BadRequestException(
            `Send at least one of: ${keys.join(", ")}.`,
          );
        }
        try {
          return await runPlan(plan, ledger, ctx, logger);
        } catch (err) {
          if (err instanceof ItemFailed) return failedResult(err);
          throw err;
        }
      },
    );
  }

  const kinds = Object.keys(DELETE_KINDS) as [string, ...string[]];
  reg.tool(
    "delete",
    {
      title: "Delete records",
      description: DELETE_DESCRIPTION,
      access: "write",
      destructive: true,
      input: z.object({
        items: z
          .array(
            z.object({
              kind: z.enum(kinds).describe("What kind of record to delete"),
              slug: z
                .string()
                .min(1)
                .max(200)
                .optional()
                .describe(
                  "Slug, for entity, entity_type, era, lore_article, plotline, and work; the entity's slug for gallery_image and the organization's for org_member",
                ),
              id: z
                .string()
                .min(1)
                .max(64)
                .optional()
                .describe(
                  "Id, for relationship, timeline_event, plot_point, chapter, and scene; the image's id for gallery_image",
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
              entities: z
                .enum(["move", "delete"])
                .optional()
                .describe(
                  "entity_type only: what happens to the entities it holds",
                ),
              moveTo: z
                .string()
                .optional()
                .describe("entity_type only: the type slug to move them to"),
            }),
          )
          .min(1)
          .max(MAX_ITEMS),
      }),
    },
    async ({ items }) => {
      try {
        const planned = items.map((item, index) => {
          const kind = DELETE_KINDS[item.kind]!;
          const allowed = new Set([...kind.needs, ...(kind.accepts ?? [])]);
          const missing = kind.needs.filter((field) => !item[field]);
          const extra = ITEM_FIELDS.filter(
            (field) => item[field] !== undefined && !allowed.has(field),
          );
          if (missing.length || extra.length) {
            throw new ItemFailed(
              `items[${index}]`,
              [
                `${item.kind} items take ${[...allowed].join(", ")}`,
                ...(missing.length ? [`missing ${missing.join(", ")}`] : []),
                ...(extra.length
                  ? [`${item.kind} items don't take ${extra.join(", ")}`]
                  : []),
              ].join("; "),
              { list: "items", index },
            );
          }
          return {
            operation: reg.operationNamed(kind.operation),
            args: kind.args(item),
          };
        });
        const { historyEntryId, results } = await runPlan(
          [{ list: "items", single: false, items: planned }],
          ledger,
          ctx,
          logger,
        );
        return { historyEntryId, results: results.items };
      } catch (err) {
        if (err instanceof ItemFailed) return failedResult(err);
        throw err;
      }
    },
  );
}
