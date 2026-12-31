import { BadRequestException } from "@nestjs/common";
import { z } from "zod";
import {
  RELATIONSHIP_MEANINGS,
  TREE_DIRECTIONS,
  TREE_LIMITS,
  type TreeView,
} from "@loreum/types";
import {
  TreeLayoutsService,
  type SavedLayout,
} from "../../relationships/tree-layouts.service";
import { RelationshipsService } from "../../relationships/relationships.service";
import { CreateRelationshipDto } from "../../relationships/dto/create-relationship.dto";
import { UpdateRelationshipDto } from "../../relationships/dto/update-relationship.dto";
import { McpAuthContext } from "../../oauth/oauth.types";
import { auditContextFromMcp } from "../../audit/audit.types";
import {
  ToolRegistrar,
  idArg,
  periodBound,
  secretArg,
  slugArg,
  textResult,
} from "../tool-utils";

const RELATIONSHIP_PERIOD = "the relationship holds for";

const kindArg = z
  .enum(["general", "membership"])
  .describe(
    "membership for a character's membership in an organization (source the character, target the organization); general, the default, for everything else",
  );

const meaningArg = z
  .enum(RELATIONSHIP_MEANINGS)
  .nullable()
  .optional()
  .describe(
    "Puts the relationship in the skill or tech tree, and in the game data export: needs when the source needs the target first (a spell needs a simpler spell, a technology needs another), strong_against when the source beats the target. The labels stay your own, such as 'Needs' and 'Needed by'. Not for a membership; null removes it",
  );

// Label lengths are checked by the service, which counts the trimmed text and
// accepts an unchanged stored label longer than the limit.
const TARGET_LABEL_TEXT =
  "The label read from the target side, up to 100 characters, e.g. 'Child of' for 'Parent of'. Every relationship needs both labels; when it reads the same both ways ('Married to', 'Ally of'), send the label again here";

const MEMBERSHIP_OVERLAP_RULE =
  "Two memberships of the same character and organization can't overlap in time; touching ends are allowed, so a character can leave and rejoin at the same event.";

const treeArgs = {
  typeSlug: slugArg("entity type")
    .optional()
    .describe(
      "The tree of one custom type, from get_entity_types; leave out for the tree of everything that needs something or is strong against something",
    ),
  link: z
    .object({
      field: z
        .string()
        .max(200)
        .describe("Key of a link field of the type, such as school"),
      entityId: idArg("entity that the field holds"),
    })
    .optional()
    .describe("Only the type's entries with this link"),
};

const treeOf = ({
  typeSlug,
  link,
}: {
  typeSlug?: string;
  link?: { field: string; entityId: string };
}): TreeView => ({ type: typeSlug ?? null, link: link ?? null });

const treePosition = (axis: string) =>
  z
    .number()
    .int()
    .min(-TREE_LIMITS.position)
    .max(TREE_LIMITS.position)
    .describe(axis);

const TREE_AXES =
  "A place is the same whichever way the tree reads: forward counts pixels from what is needed first towards what comes later, and side counts pixels to the right, or downwards in a tree that reads across. A card is 144 by 144";

export function registerRelationshipTools(
  reg: ToolRegistrar,
  ctx: McpAuthContext,
  relationships: RelationshipsService,
  treeLayouts: TreeLayoutsService,
) {
  reg.tool(
    "get_tree",
    {
      title: "Get a tree's layout",
      description: `Which way a skill tree or tech tree reads (down, up, or across; null for the usual one) where authors put its cards, and its level lines (levels: a card whose middle, forward plus 72, is at or past a line needs its level or name). requirements lists what records need because of the lines of all trees; a record needs at least what the records it needs do. The app arranges a tree without places. ${TREE_AXES}. list_relationships with a meaning gives what needs what.`,
      access: "read",
      input: z.object(treeArgs),
    },
    async (input) =>
      treeLayouts.find(ctx.projectId, treeOf(input), await reg.visibility()),
  );

  reg.operation(
    "arrange_tree",
    {
      description: `Lay out one skill tree or tech tree: choose its direction, place cards, draw level lines, or let the app arrange the cards from the start (startOver). Leave it out unless the user asks for a layout; the app arranges new cards by itself. ${TREE_AXES}. Cards that follow each other are 228 apart in forward, and cards beside each other 184 or more apart in side.`,
      input: z.object({
        ...treeArgs,
        direction: z
          .enum(TREE_DIRECTIONS)
          .optional()
          .describe(
            "Turns the tree for everyone: what is needed first is at the top (down), at the bottom (up), or on the left (across). The cards keep their places to each other. Leave it out to keep the direction",
          ),
        startOver: z
          .boolean()
          .optional()
          .describe(
            "Removes every card's place first, and with it the shape that authors gave the tree. Refused in a tree with level lines",
          ),
        cards: z
          .array(
            z.object({
              entityId: idArg("entity"),
              forward: treePosition("Pixels in the direction the tree reads"),
              side: treePosition(
                "Pixels to the right, or downwards in a tree that reads across",
              ),
            }),
          )
          .max(TREE_LIMITS.cards)
          .optional()
          .describe(
            "Cards to place. The others keep the places authors gave them, and the app puts those without one around them. In a tree without places, place every card that has to stay where it is",
          ),
        levels: z
          .array(
            z.object({
              id: idArg("level line")
                .optional()
                .describe("A line from get_tree to change; leave out to add"),
              level: z
                .number()
                .int()
                .min(1)
                .max(TREE_LIMITS.level)
                .optional()
                .describe("The level that every card past the line needs"),
              name: z
                .string()
                .min(1)
                .max(TREE_LIMITS.levelName)
                .optional()
                .describe(
                  "What every card past the line needs, such as Bronze Age, in place of a level",
                ),
              forward: treePosition(
                "Where the line is; between two rows of cards, 42 before the next one",
              ).optional(),
              remove: z.boolean().optional().describe("Removes the line"),
            }),
          )
          .max(TREE_LIMITS.levels)
          .optional()
          .describe(
            "Level lines to add, change, or remove, in this order. Levels rise in the direction the tree reads. In a tree without places, place all its cards too",
          ),
      }),
    },
    async ({ direction, startOver, cards = [], levels = [], ...tree }) => {
      const { projectId } = ctx;
      const view = treeOf(tree);
      const audit = auditContextFromMcp(ctx);
      let saved: SavedLayout | undefined;
      if (startOver) {
        saved = await treeLayouts.clearPlaces(projectId, view, audit);
      }
      if (cards.length) {
        saved = await treeLayouts.arrange(
          projectId,
          { ...view, moved: cards, others: [] },
          audit,
        );
      }
      for (const { id, remove, forward, level, name } of levels) {
        if (!id) {
          if (remove || forward === undefined) {
            throw new BadRequestException(
              "A new level line needs forward, and a level or a name.",
            );
          }
          saved = await treeLayouts.addLevel(
            projectId,
            { ...view, level, name, forward, others: [] },
            audit,
          );
        } else if (remove) {
          saved = await treeLayouts.removeLevel(projectId, id, view, audit);
        } else {
          saved = await treeLayouts.updateLevel(
            projectId,
            id,
            { ...view, level, name, forward },
            audit,
          );
        }
      }
      if (direction) {
        saved = await treeLayouts.chooseDirection(
          projectId,
          { ...view, direction },
          audit,
        );
      }
      if (!saved) {
        throw new BadRequestException(
          "Send direction, cards, levels, or startOver: true.",
        );
      }
      return saved.layout;
    },
  );

  reg.tool(
    "list_relationships",
    {
      title: "List relationships",
      description:
        "Relationships between entities (the knowledge graph edges), optionally only those touching one entity. Each has a label read from the source side ('Parent of'), a targetLabel read from the target side ('Child of'; null on older relationships that were saved with only the source's label), a kind (general, or membership for a character in an organization), an optional meaning (needs, or strong_against, from the source to the target), an optional description, and a period: start and end as an event or a date, null when open, with period giving both as timeline positions. bidirectional is deprecated and true when both labels match.",
      access: "read",
      input: z.object({
        entitySlug: slugArg("entity")
          .optional()
          .describe("Only relationships involving this entity"),
        meaning: z
          .enum(["any", ...RELATIONSHIP_MEANINGS])
          .optional()
          .describe(
            "Only relationships with this meaning, such as needs for a skill or technology tree; any for all that have one",
          ),
      }),
    },
    async ({ entitySlug, meaning }) =>
      relationships.findAllByProject(
        ctx.projectId,
        { entity: entitySlug, meaning },
        await reg.visibility(),
      ),
  );

  reg.operation(
    "create_relationship",
    {
      description: `Connect two existing entities with a labelled relationship (source → target). label is read from the source side and targetLabel from the target side ('Parent of' and 'Child of'). Both are required; a relationship that reads the same both ways gets the same text in each. start and end give the period the relationship holds for; leave them out for one that holds throughout the story. ${MEMBERSHIP_OVERLAP_RULE}`,
      input: z.object({
        sourceEntitySlug: slugArg("source entity"),
        targetEntitySlug: slugArg("target entity"),
        label: z
          .string()
          .min(1)
          .max(100)
          .describe(
            "The label read from the source side, e.g. 'Mentor of', 'Rules', 'Member of'",
          ),
        // Optional here so the service's rule, and its message, apply to MCP
        // as to REST; the deprecated bidirectional can stand in for it.
        targetLabel: z.string().optional().describe(TARGET_LABEL_TEXT),
        kind: kindArg.optional(),
        meaning: meaningArg,
        description: z.string().optional(),
        start: periodBound("start", RELATIONSHIP_PERIOD),
        end: periodBound("end", RELATIONSHIP_PERIOD),
        bidirectional: z
          .boolean()
          .optional()
          .describe(
            "Deprecated; send targetLabel instead. true without a targetLabel gives both sides the same label",
          ),
        metadata: z
          .record(z.string(), z.unknown())
          .optional()
          .describe("Free-form structured data"),
        secret: secretArg,
      }),
    },
    async (input) => {
      const { relationship } = await relationships.create(
        ctx.projectId,
        input as CreateRelationshipDto,
        auditContextFromMcp(ctx),
      );
      return relationship;
    },
  );

  reg.operation(
    "update_relationship",
    {
      description: `Change the labels, kind, meaning, direction, period, description, or metadata of an existing relationship. Fields you leave out keep their values; null for start or end opens that end. A change to either label must leave both labels set, so on an older relationship whose targetLabel is null, send targetLabel with the new label. ${MEMBERSHIP_OVERLAP_RULE}`,
      input: z.object({
        relationshipId: idArg("relationship"),
        label: z
          .string()
          .min(1)
          .optional()
          .describe(
            "The label read from the source side, up to 100 characters",
          ),
        // Null is accepted only where the stored label is null too (an older
        // relationship); the service applies the rule, as for REST.
        targetLabel: z
          .string()
          .nullable()
          .optional()
          .describe(TARGET_LABEL_TEXT),
        kind: kindArg.optional(),
        meaning: meaningArg,
        swapEnds: z
          .boolean()
          .optional()
          .describe(
            "True makes the source the target and the target the source, and keeps the labels and the meaning, so 'Blaze needs Ember' becomes 'Ember needs Blaze'",
          ),
        description: z.string().nullable().optional(),
        start: periodBound("start", RELATIONSHIP_PERIOD),
        end: periodBound("end", RELATIONSHIP_PERIOD),
        bidirectional: z
          .boolean()
          .optional()
          .describe("Deprecated; send targetLabel instead"),
        metadata: z.record(z.string(), z.unknown()).optional(),
        secret: secretArg,
      }),
    },
    async ({ relationshipId, ...updates }) =>
      relationships.update(
        ctx.projectId,
        relationshipId,
        updates as UpdateRelationshipDto,
        auditContextFromMcp(ctx),
      ),
  );

  reg.operation(
    "delete_relationship",
    {
      description:
        "Delete a relationship. The entities themselves are kept. The delete is recorded in the world's history, and undo_change restores the relationship. Confirm with the user before deleting.",
      input: z.object({ relationshipId: idArg("relationship") }),
    },
    async ({ relationshipId }) => {
      await relationships.delete(
        ctx.projectId,
        relationshipId,
        auditContextFromMcp(ctx),
      );
      return textResult(`Deleted relationship ${relationshipId}.`);
    },
  );

  reg.operation(
    "add_org_member",
    {
      description: `Make a character a member of an organization. This creates a membership relationship from the character to the organization, labelled with the role as typed ('Member of' without one) and 'Has member' on the organization's side, with an optional start and end. Both are addressed by entity slug (list_entities with type ORGANIZATION or CHARACTER). A character can have several memberships in one organization, and the only refusal is one that would overlap another membership of the same pair in time; touching ends are allowed. Returns the membership relationship.`,
      input: z.object({
        organizationSlug: slugArg("organization"),
        characterSlug: slugArg("character"),
        role: z
          .string()
          .optional()
          .describe(
            "The membership's label on the character's side, up to 100 characters, e.g. 'Leader of', 'Spy in'",
          ),
        start: periodBound("start", "the membership holds for"),
        end: periodBound("end", "the membership holds for"),
      }),
    },
    async (input) =>
      relationships.addMembership(
        ctx.projectId,
        input,
        auditContextFromMcp(ctx),
      ),
  );

  reg.operation(
    "remove_org_member",
    {
      description:
        "Delete a character's membership in an organization. Both entities are kept. Refused when the pair has more than one membership: the error lists their relationship ids, and you delete one by its relationship id instead. The delete is recorded in the world's history, and undo_change restores the membership. Confirm with the user before deleting.",
      input: z.object({
        organizationSlug: slugArg("organization"),
        characterSlug: slugArg("character"),
      }),
    },
    async ({ organizationSlug, characterSlug }) => {
      await relationships.removeMembership(
        ctx.projectId,
        organizationSlug,
        characterSlug,
        auditContextFromMcp(ctx),
      );
      return textResult(
        `Deleted the membership of "${characterSlug}" in "${organizationSlug}".`,
      );
    },
  );
}
