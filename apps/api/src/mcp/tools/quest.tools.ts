import { randomUUID } from "node:crypto";
import { HttpException, NotFoundException } from "@nestjs/common";
import { z } from "zod";
import { FACT_LIMITS } from "@loreum/references";
import {
  CLIENT_ID_PATTERN,
  QUEST_LIMITS,
  type Conversation,
  type Quest,
} from "@loreum/types";
import { omit } from "../../common/utils/omit";
import {
  CheckOutcome,
  ConversationLineKind,
  QuestNodeKind,
  QuestStatus,
  StoryFactType,
} from "../../../generated/prisma/client";
import { auditContextFromMcp } from "../../audit/audit.types";
import { PROSE_MAX } from "../../common/prose-limits";
import {
  resolveEntitySlug,
  resolveEntitySlugs,
} from "../../common/utils/resolve-slugs";
import { McpAuthContext } from "../../oauth/oauth.types";
import { PrismaService } from "../../prisma/prisma.service";
import { ConversationsService } from "../../quests/conversations.service";
import {
  QUEST_FIELD_LIMITS,
  QUEST_POSITION_LIMIT,
} from "../../quests/field-limits";
import { QuestsService } from "../../quests/quests.service";
import { STORY_FACT_DESCRIPTION_MAX } from "../../story-facts/dto/story-fact.dto";
import { StoryCheckService } from "../../story-facts/story-check.service";
import type { CallLimits } from "../../throttle/call-limits";
import { StoryFactsService } from "../../story-facts/story-facts.service";
import {
  ToolRegistrar,
  idArg,
  referenceSafeName,
  slugArg,
  textResult,
} from "../tool-utils";

const FACTS_NOTE = `at most ${QUEST_LIMITS.phrases}. Use the names list_story_facts gives; words that name no fact make a new yes/no fact.`;

const factValue = z.union([z.boolean(), z.number(), z.string()]);

const usesById = <const Operators extends [string, ...string[]]>(
  operators: Operators,
) =>
  z
    .array(
      z.object({
        factId: idArg("story fact"),
        operator: z.enum(operators),
        value: factValue,
      }),
    )
    .max(100)
    .optional();

const conditionsById = usesById([
  "EQUALS",
  "NOT_EQUALS",
  "AT_LEAST",
  "AT_MOST",
  "MORE_THAN",
  "LESS_THAN",
]).describe(
  "The same as onlyIf with facts by id, which still name them after a rename. Send one of the two. EQUALS takes true, false, a number, or a text; the others are for numbers, and NOT_EQUALS also for texts.",
);

const outcomesById = usesById(["SET", "ADD", "SUBTRACT"]).describe(
  "The same as makesTrue with facts by id, which still name them after a rename. Send one of the two. ADD and SUBTRACT are for numbers.",
);

const conditions = (what: string) =>
  z
    .array(z.string())
    .max(100)
    .optional()
    .describe(
      `${what}, as a list that replaces the current one. All must hold. Write each about a story fact: its name alone for a yes/no fact ("Has the lamp"), or the name with ": no" for the opposite; "Approval is at least 5" for a number, with is, is not, is at least, is at most, is more than, or is less than; and 'Faction is "Guild"' for a text, with is or is not. ${FACTS_NOTE}`,
    );

const outcomes = (what: string) =>
  z
    .array(z.string())
    .max(100)
    .optional()
    .describe(
      `${what}, as a list that replaces the current one and applies in order. Write each about a story fact: its name alone to make a yes/no fact true ("Has the lamp"), or the name with ": no" to make it false; "Approval goes up by 5", "Approval goes down by 5", or "Approval becomes 0" for a number; and 'Faction becomes "Guild"' for a text. ${FACTS_NOTE}`,
    );

const factDescription = z
  .string()
  .max(STORY_FACT_DESCRIPTION_MAX)
  .nullable()
  .optional()
  .describe("Plain text, for authors only");

const prose = z.string().max(PROSE_MAX).nullable().optional();

const position = (edge: string) =>
  z
    .number()
    .int()
    .min(-QUEST_POSITION_LIMIT)
    .max(QUEST_POSITION_LIMIT)
    .optional()
    .describe(`The card's ${edge} edge on the flowchart, in pixels`);

const sortOrder = z
  .number()
  .int()
  .min(-QUEST_POSITION_LIMIT)
  .max(QUEST_POSITION_LIMIT)
  .optional();

const rowId = (what: string) =>
  z
    .string()
    .min(1)
    .max(64)
    .describe(
      `The ${what}'s id to change it, or a short name you make up, such as "arrive", to add one`,
    );

const NEW_ROWS_NOTE =
  "For a new row, make up a short name as its id and use the same name wherever the rest of this item refers to it; the result's ids gives the id each name was saved under.";

const questDetails = {
  summary: prose.describe("Players read it once the quest is shown to them"),
  notes: prose.describe("For authors only"),
  status: z.enum(QuestStatus).optional(),
  giverSlug: slugArg("character or organization that gives the quest")
    .nullable()
    .optional(),
  locationSlug: slugArg("location where it takes place").nullable().optional(),
  reward: z.string().max(QUEST_FIELD_LIMITS.reward).nullable().optional(),
  recommendedLevel: z
    .string()
    .max(QUEST_FIELD_LIMITS.recommendedLevel)
    .nullable()
    .optional()
    .describe("Such as 3-5"),
  chapterId: idArg("part of a work it belongs to, such as a mission")
    .nullable()
    .optional(),
  shownToPlayers: z
    .boolean()
    .optional()
    .describe(
      "Whether players see its name, summary, status, giver, and reward. Off for a new quest; ask the user before turning it on.",
    ),
};

/** The names a call made up for new rows, with the id each is saved under. */
function idsForNames(rows: readonly { id: string }[]): Map<string, string> {
  return new Map(
    rows
      .filter(({ id }) => !CLIENT_ID_PATTERN.test(id))
      .map(({ id }) => [id, randomUUID().replaceAll("-", "")]),
  );
}

/**
 * Runs a write whose rows got generated ids, and puts the names the call used
 * back into the reason it was refused.
 */
async function withNames<T>(
  ids: ReadonlyMap<string, string>,
  write: () => Promise<T>,
): Promise<T> {
  try {
    return await write();
  } catch (err) {
    if (!(err instanceof HttpException)) throw err;
    let { message } = err;
    for (const [name, id] of ids) message = message.replaceAll(id, name);
    throw new HttpException(message, err.getStatus(), { cause: err });
  }
}

/** A quest without its flowchart, for the result of a write. */
function questWritten(quest: Quest) {
  return omit(quest, "nodes", "paths");
}

/** A conversation without its lines, for the result of a write. */
function conversationWritten(conversation: Conversation) {
  return omit(conversation, "lines");
}

/**
 * Quest and conversation tools. Register them only when quests are on, as
 * their routes answer only then.
 */
export function registerQuestTools(
  reg: ToolRegistrar,
  ctx: McpAuthContext,
  deps: {
    quests: QuestsService;
    conversations: ConversationsService;
    storyFacts: StoryFactsService;
    storyCheck: StoryCheckService;
    callLimits: CallLimits;
    prisma: PrismaService;
  },
) {
  const { quests, conversations, storyFacts, storyCheck, callLimits, prisma } =
    deps;

  const entityId = (
    slug: string | null | undefined,
    field: string,
    type?: "LOCATION",
  ) =>
    typeof slug === "string"
      ? resolveEntitySlug(prisma, ctx.projectId, slug, field, type)
      : Promise.resolve(slug);

  const conversationId = async (slug: string | null | undefined) => {
    if (typeof slug !== "string") return slug;
    const conversation = await prisma.conversation.findUnique({
      where: { projectId_slug: { projectId: ctx.projectId, slug } },
      select: { id: true },
    });
    if (!conversation) {
      throw new NotFoundException(`Conversation "${slug}" not found`);
    }
    return conversation.id;
  };

  const questRequest = async <
    T extends { giverSlug?: string | null; locationSlug?: string | null },
  >({
    giverSlug,
    locationSlug,
    ...rest
  }: T) => ({
    ...rest,
    giverId: await entityId(giverSlug, "giverSlug"),
    locationId: await entityId(locationSlug, "locationSlug", "LOCATION"),
  });

  reg.tool(
    "list_quests",
    {
      title: "List quests",
      description:
        "The world's quests: name, slug, summary, status, giver, reward, place, recommended level, whether players see it, the part of a work it belongs to, and how many steps and endings its flowchart has. A player gets only the quests shown to them, without the place, level, or counts.",
      access: "read",
      input: z.object({}),
    },
    async () => quests.list(ctx.projectId, await reg.visibility()),
  );

  reg.tool(
    "get_quest",
    {
      title: "Get quest",
      description:
        "One quest. Authors also get its notes and flowchart: nodes (cards: a STEP, a CHOICE, a CONVERSATION, or an ENDING, with its place, characters, event, and its outcomes, the story facts it changes) and paths (what leaves a card and the card it leads to; no toNodeId means it leads nowhere yet). A choice's paths are its options, with a label, and the conditions an option needs. onlyIf and makesTrue say the same conditions and outcomes in words. A conversation card has one path per ENDING of its conversation, with the text and conditions of that line; one without an id has never been connected.",
      access: "read",
      linkedFrom: "Quest",
      input: z.object({ questSlug: slugArg("quest") }),
    },
    async ({ questSlug }) =>
      quests.findBySlug(ctx.projectId, questSlug, await reg.visibility()),
  );

  reg.tool(
    "list_conversations",
    {
      title: "List conversations",
      description:
        "The world's written conversations: name, slug, who speaks, how many lines, and the quests that use each.",
      access: "read",
      roles: "authors",
      input: z.object({}),
    },
    async () => conversations.list(ctx.projectId),
  );

  reg.tool(
    "get_conversation",
    {
      title: "Get conversation",
      description:
        "One conversation with its notes and lines, parents before children. A LINE is said by a character, or by a narrator when it has no speaker; a REPLY is said by the party or player; an ENDING names a way the conversation ends; a JUMP continues at the LINE or SECTION goesToId; a CHECK is a skill check, and the lines after it have the outcome PASS or FAIL; a SECTION names a part of the conversation. Several lines without a parentId are alternatives: the first whose conditions hold is said. onlyIf and makesTrue say a line's conditions and outcomes in words.",
      access: "read",
      roles: "authors",
      input: z.object({ conversationSlug: slugArg("conversation") }),
    },
    async ({ conversationSlug }) =>
      conversations.findBySlug(ctx.projectId, conversationSlug),
  );

  reg.tool(
    "list_story_facts",
    {
      title: "List story facts",
      description:
        "Every story fact: what the story remembers, such as whether the party met someone (BOOLEAN), a companion's approval (NUMBER), or the faction they joined (TEXT). Each has its id, name, type, startValue, and description, and the cards, options, and lines that check it (checkedBy) and change it (changedBy). A fact nothing changes, such as Persuasion 14 or higher, is decided by the game or the GM.",
      access: "read",
      roles: "authors",
      input: z.object({}),
    },
    async () => storyFacts.list(ctx.projectId),
  );

  reg.tool(
    "check_story",
    {
      title: "Check the story for problems",
      description:
        "Look for problems in the world's quests and conversations: cards and lines nobody can reach, conditions that can never hold, places where play stops without an ending, loops with no way out, and facts that are checked but never changed or changed but never checked. Changes nothing. A problem with certain false may be intended, so ask before fixing it. cutShort says why the list may be incomplete: story when the world is too large to check in full, problems when there are more than the list holds.",
      access: "read",
      roles: "authors",
      input: z.object({}),
    },
    async () => {
      await callLimits.count("storyCheck", ctx.credentialId);
      return storyCheck.check(ctx.projectId);
    },
  );

  reg.operation(
    "create_story_fact",
    {
      description:
        "Create a story fact. Conditions and outcomes that use a number or a text need its fact to exist first; a yes/no fact is also made when a condition or outcome first names it.",
      input: z.object({
        name: z
          .string()
          .min(1)
          .max(FACT_LIMITS.name)
          .describe("Unique in the world, such as Has the lamp or Approval"),
        type: z
          .enum(StoryFactType)
          .optional()
          .describe("BOOLEAN (yes/no) when left out; it can't change later"),
        startValue: factValue
          .optional()
          .describe(
            "The value when the story starts, of the fact's type: false, 0, or no text when left out",
          ),
        description: factDescription,
      }),
    },
    async (input) =>
      (await storyFacts.create(ctx.projectId, input, auditContextFromMcp(ctx)))
        .fact,
  );

  reg.operation(
    "update_story_fact",
    {
      description:
        "Change a story fact's name, starting value, or description. A new name is used everywhere the fact is.",
      input: z.object({
        factId: idArg("story fact"),
        name: z.string().min(1).max(FACT_LIMITS.name).optional(),
        startValue: factValue.optional(),
        description: factDescription,
      }),
    },
    async ({ factId, ...updates }) =>
      (
        await storyFacts.update(
          ctx.projectId,
          factId,
          updates,
          auditContextFromMcp(ctx),
        )
      ).fact,
  );

  reg.operation(
    "merge_story_facts",
    {
      description:
        "Merge two story facts of the same type that mean the same: every condition and outcome on factId moves to intoFactId, and factId is deleted. Confirm with the user first.",
      input: z.object({
        factId: idArg("story fact that goes"),
        intoFactId: idArg("story fact that is kept"),
      }),
    },
    async ({ factId, intoFactId }) =>
      (
        await storyFacts.merge(
          ctx.projectId,
          factId,
          intoFactId,
          auditContextFromMcp(ctx),
        )
      ).fact,
  );

  reg.operation(
    "delete_story_fact",
    {
      description:
        "Delete a story fact. Refused while a condition or outcome uses it.",
      input: z.object({ factId: idArg("story fact") }),
    },
    async ({ factId }) => {
      await storyFacts.delete(ctx.projectId, factId, auditContextFromMcp(ctx));
      return textResult(`Deleted story fact "${factId}".`);
    },
  );

  reg.operation(
    "create_quest",
    {
      description:
        "Create a quest. It starts hidden from players and with an empty flowchart; add cards with edit_flow.",
      references: "Quest",
      input: z.object({
        name: referenceSafeName("name", QUEST_FIELD_LIMITS.name),
        ...questDetails,
      }),
    },
    async (input) => {
      const { quest } = await quests.create(
        ctx.projectId,
        await questRequest(input),
        auditContextFromMcp(ctx),
      );
      return questWritten(quest);
    },
  );

  reg.operation(
    "update_quest",
    {
      description:
        "Change a quest's details; fields left out keep their value and null clears one. A new name changes its slug (the response has the new one) and the links to it.",
      references: "Quest",
      input: z.object({
        questSlug: slugArg("quest"),
        name: referenceSafeName("name", QUEST_FIELD_LIMITS.name).optional(),
        ...questDetails,
      }),
    },
    async ({ questSlug, ...updates }) => {
      const { quest } = await quests.update(
        ctx.projectId,
        questSlug,
        await questRequest(updates),
        auditContextFromMcp(ctx),
      );
      return questWritten(quest);
    },
  );

  reg.operation(
    "edit_quest_flow",
    {
      description: `Add, change, and delete cards (nodes) and paths of a quest's flowchart together. Sent fields are changed and the rest stay. A STEP has at most one path; a CHOICE has a path per option, each with a label; an ENDING has none; a CONVERSATION card has conversationSlug and one path per ENDING line of that conversation (endingLineId), whose text and conditions are edited on the line, and may have one path without endingLineId for when it ends any other way. Paths may lead back to an earlier card. Deleting a card deletes the paths that leave it, and paths that led to it lead nowhere. Place cards so they don't overlap: about 320 pixels apart across and 200 down. ${NEW_ROWS_NOTE}`,
      references: "Quest",
      input: z.object({
        questSlug: slugArg("quest"),
        nodes: z
          .array(
            z.object({
              id: rowId("card"),
              kind: z
                .enum(QuestNodeKind)
                .optional()
                .describe("Required for a new card; it can't change later"),
              title: z
                .string()
                .max(QUEST_FIELD_LIMITS.name)
                .optional()
                .describe(
                  "Leave out for a CONVERSATION, which shows its conversation's name",
                ),
              description: prose,
              x: position("left"),
              y: position("top"),
              locationSlug: slugArg("location").nullable().optional(),
              timelineEventId: idArg("timeline event").nullable().optional(),
              conversationSlug: slugArg("conversation").nullable().optional(),
              characterSlugs: z
                .array(z.string())
                .max(100)
                .optional()
                .describe("Characters in it; replaces the whole list"),
              makesTrue: outcomes("What changes once the party gets here"),
              outcomes: outcomesById,
            }),
          )
          .max(QUEST_LIMITS.nodes)
          .optional(),
        paths: z
          .array(
            z.object({
              id: rowId("path"),
              fromNodeId: z
                .string()
                .min(1)
                .max(64)
                .optional()
                .describe(
                  "The card it leaves; required for a new path and fixed after",
                ),
              toNodeId: z
                .string()
                .min(1)
                .max(64)
                .nullable()
                .optional()
                .describe("The card it leads to; null while it leads nowhere"),
              label: z
                .string()
                .max(QUEST_FIELD_LIMITS.name)
                .optional()
                .describe("An option's text; only for paths from a CHOICE"),
              onlyIf: conditions("What an option needs"),
              conditions: conditionsById,
              makesTrue: outcomes("What choosing the option changes"),
              outcomes: outcomesById,
              sortOrder: sortOrder.describe(
                "Its place among the card's options; last when left out",
              ),
              points: z
                .array(
                  z.object({
                    x: position("left").unwrap(),
                    y: position("top").unwrap(),
                  }),
                )
                .max(QUEST_LIMITS.points)
                .optional()
                .describe(
                  "Points its line passes through, in order, to lead it around cards; replaces the whole list",
                ),
              endingLineId: idArg(
                "ENDING line a path from a CONVERSATION card continues",
              ).optional(),
            }),
          )
          .max(QUEST_LIMITS.paths)
          .optional(),
        deleteNodeIds: z.array(z.string()).max(QUEST_LIMITS.nodes).optional(),
        deletePathIds: z.array(z.string()).max(QUEST_LIMITS.paths).optional(),
      }),
    },
    async ({ questSlug, nodes = [], paths = [], ...deleted }) => {
      const ids = idsForNames([...nodes, ...paths]);
      const idOf = (id: string) => ids.get(id) ?? id;
      const change = {
        ...deleted,
        nodes: await Promise.all(
          nodes.map(
            async ({
              locationSlug,
              conversationSlug,
              characterSlugs,
              ...node
            }) => ({
              ...node,
              id: idOf(node.id),
              locationId: await entityId(
                locationSlug,
                "locationSlug",
                "LOCATION",
              ),
              conversationId: await conversationId(conversationSlug),
              characterIds:
                characterSlugs &&
                (await resolveEntitySlugs(
                  prisma,
                  ctx.projectId,
                  characterSlugs,
                  "characterSlugs",
                )),
            }),
          ),
        ),
        paths: paths.map(({ fromNodeId, toNodeId, ...path }) => ({
          ...path,
          id: idOf(path.id),
          fromNodeId: fromNodeId && idOf(fromNodeId),
          toNodeId: toNodeId && idOf(toNodeId),
        })),
      };
      const { quest } = await withNames(ids, () =>
        quests.changeFlow(
          ctx.projectId,
          questSlug,
          change,
          auditContextFromMcp(ctx),
        ),
      );
      return { ...questWritten(quest), ids: Object.fromEntries(ids) };
    },
  );

  reg.operation(
    "delete_quest",
    {
      description:
        "Delete a quest with its flowchart. Its conversations are kept.",
      input: z.object({ questSlug: slugArg("quest") }),
    },
    async ({ questSlug }) => {
      await quests.delete(ctx.projectId, questSlug, auditContextFromMcp(ctx));
      return textResult(`Deleted quest "${questSlug}".`);
    },
  );

  reg.operation(
    "create_conversation",
    {
      description: "Create a conversation; add its lines with edit_lines.",
      references: "Conversation",
      input: z.object({
        name: z.string().min(1).max(QUEST_FIELD_LIMITS.name),
        notes: prose.describe("For authors only"),
      }),
    },
    async (input) => {
      const { conversation } = await conversations.create(
        ctx.projectId,
        input,
        auditContextFromMcp(ctx),
      );
      return conversationWritten(conversation);
    },
  );

  reg.operation(
    "update_conversation",
    {
      description:
        "Change a conversation's name or notes. A new name changes its slug; the response has the new one.",
      references: "Conversation",
      input: z.object({
        conversationSlug: slugArg("conversation"),
        name: z.string().min(1).max(QUEST_FIELD_LIMITS.name).optional(),
        notes: prose.describe("For authors only"),
      }),
    },
    async ({ conversationSlug, ...updates }) => {
      const { conversation } = await conversations.update(
        ctx.projectId,
        conversationSlug,
        updates,
        auditContextFromMcp(ctx),
      );
      return conversationWritten(conversation);
    },
  );

  reg.operation(
    "edit_conversation_lines",
    {
      description: `Add, change, and delete a conversation's lines together. Sent fields are changed and the rest stay. The first line is a LINE without a parentId; several are alternatives, tried in order. A LINE is followed by any number of REPLY lines, or by one LINE, ENDING, JUMP, or CHECK. A REPLY is followed by one LINE, ENDING, JUMP, or CHECK. A CHECK is a skill check, with one line for a pass and one for a fail, told apart by their outcome. A SECTION has no parentId and names a part of the conversation that JUMPs go to; LINEs follow it. A conversation starts at its LINEs without a parentId, or at its first SECTION when it has none. After a LINE that nothing follows, the conversation goes back to the replies above it. Nothing follows an ENDING or a JUMP. Deleting a line deletes everything under it and every jump to it. ${NEW_ROWS_NOTE}`,
      references: "Conversation",
      input: z.object({
        conversationSlug: slugArg("conversation"),
        lines: z
          .array(
            z.object({
              id: rowId("line"),
              kind: z
                .enum(ConversationLineKind)
                .optional()
                .describe("Required for a new line; it can't change later"),
              parentId: z
                .string()
                .min(1)
                .max(64)
                .nullable()
                .optional()
                .describe("The line it follows; null for a first line"),
              sortOrder: sortOrder.describe(
                "Its place among the lines that follow the same line; last when left out of a new or moved line",
              ),
              text: z
                .string()
                .max(PROSE_MAX)
                .optional()
                .describe(
                  "What is said, the name of an ENDING or a SECTION, or what a CHECK tests, such as Charisma; none for a JUMP",
                ),
              speakerSlug: slugArg("character who says a LINE")
                .nullable()
                .optional(),
              direction: z
                .string()
                .max(QUEST_FIELD_LIMITS.direction)
                .nullable()
                .optional()
                .describe("How it's said, such as: lowering their voice"),
              onlyIf: conditions("What the line needs"),
              conditions: conditionsById,
              makesTrue: outcomes("What the line changes"),
              outcomes: outcomesById,
              goesToId: z
                .string()
                .min(1)
                .max(64)
                .nullable()
                .optional()
                .describe("The LINE or SECTION a JUMP continues at"),
              difficulty: z
                .string()
                .max(QUEST_FIELD_LIMITS.difficulty)
                .nullable()
                .optional()
                .describe("What a CHECK has to reach, such as 13"),
              outcome: z
                .enum(CheckOutcome)
                .nullable()
                .optional()
                .describe("PASS or FAIL, for a line that follows a CHECK"),
            }),
          )
          .max(QUEST_LIMITS.lines)
          .optional(),
        deleteLineIds: z.array(z.string()).max(QUEST_LIMITS.lines).optional(),
      }),
    },
    async ({ conversationSlug, lines = [], deleteLineIds }) => {
      const ids = idsForNames(lines);
      const idOf = (id: string) => ids.get(id) ?? id;
      const change = {
        deleteLineIds,
        lines: await Promise.all(
          lines.map(async ({ speakerSlug, parentId, goesToId, ...line }) => ({
            ...line,
            id: idOf(line.id),
            parentId: parentId && idOf(parentId),
            goesToId: goesToId && idOf(goesToId),
            speakerId: await entityId(speakerSlug, "speakerSlug"),
          })),
        ),
      };
      const { conversation } = await withNames(ids, () =>
        conversations.changeLines(
          ctx.projectId,
          conversationSlug,
          change,
          auditContextFromMcp(ctx),
        ),
      );
      return {
        ...conversationWritten(conversation),
        ids: Object.fromEntries(ids),
      };
    },
  );

  reg.operation(
    "delete_conversation",
    {
      description: "Delete a conversation. Refused while a quest uses it.",
      input: z.object({ conversationSlug: slugArg("conversation") }),
    },
    async ({ conversationSlug }) => {
      await conversations.delete(
        ctx.projectId,
        conversationSlug,
        auditContextFromMcp(ctx),
      );
      return textResult(`Deleted conversation "${conversationSlug}".`);
    },
  );
}
