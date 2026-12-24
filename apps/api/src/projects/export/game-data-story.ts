import { playScript } from "@loreum/references";
import type { Prisma } from "../../../generated/prisma/client";
import type { ConversationOutline } from "../../quests/conversation-outlines";
import { inReadingOrder } from "../../quests/line-rules";
import { phraseKey } from "../../quests/phrases";
import { pathsFrom, questSelect } from "../../quests/quest-view";
import { factId, type GameRow } from "./game-data-tables";

/* Quests and conversations as rows of the game data tables. */

export const storyQuestSelect = questSelect;
export const storyConversationSelect = {
  id: true,
  name: true,
  notes: true,
  lines: true,
} satisfies Prisma.ConversationSelect;

type QuestRecord = Prisma.QuestGetPayload<{ select: typeof storyQuestSelect }>;
type ConversationRecord = Prisma.ConversationGetPayload<{
  select: typeof storyConversationSelect;
}>;

/** Rows by the name of their table. */
export type StoryRows = Partial<Record<string, GameRow[]>>;

export interface StoryContext {
  /** Whether notes and secret records are in the export. */
  secrets: boolean;
  isSecret: (entityId: string) => boolean;
  /** Text as the export shows it (see plainLinks). */
  text: (value: string | null) => string;
}

const STATUS = {
  PLANNED: "Planned",
  ACTIVE: "Active",
  COMPLETED: "Completed",
  FAILED: "Failed",
  ABANDONED: "Abandoned",
} as const;
const STEP_KIND = {
  STEP: "Step",
  CHOICE: "Choice",
  CONVERSATION: "Conversation",
  ENDING: "Ending",
} as const;
const LINE_KIND = {
  LINE: "Line",
  REPLY: "Reply",
  ENDING: "Ending",
  JUMP: "Jump",
  CHECK: "Check",
  SECTION: "Section",
} as const;

/** The facts the exported rows use, by id. */
export class FactsUsed {
  private readonly facts = new Map<string, { text: string; set: boolean }>();

  use(phrase: string, set: boolean): string {
    const id = factId(phrase);
    const known = this.facts.get(id);
    if (known) known.set ||= set;
    else this.facts.set(id, { text: phrase.trim(), set });
    return id;
  }

  rows(): GameRow[] {
    return [...this.facts]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([id, { text, set }]) => ({
        Name: id,
        DisplayName: text,
        Type: "Boolean",
        DefaultValue: "false",
        SetByStory: set,
      }));
  }
}

/** The condition and outcome rows of one step, path, or line. */
function factRows(
  owner: { table: string; id: string },
  phrases: { onlyIf?: readonly string[]; makesTrue: readonly string[] },
  facts: FactsUsed,
) {
  const rows = (
    list: readonly string[],
    use: "if" | "then",
    operator: string,
  ): GameRow[] => {
    const distinct = new Map(list.map((phrase) => [phraseKey(phrase), phrase]));
    distinct.delete("");
    return [...distinct.values()].map((phrase, index) => {
      const fact = facts.use(phrase, use === "then");
      return {
        Name: `${owner.id}_${use}_${fact}`,
        OwnerTable: owner.table,
        OwnerId: owner.id,
        SortOrder: index,
        FactId: fact,
        Operator: operator,
        Value: "true",
      };
    });
  };
  return {
    conditions: rows(phrases.onlyIf ?? [], "if", "Equals"),
    outcomes: rows(phrases.makesTrue, "then", "Set"),
  };
}

const namesOf = (rows: readonly GameRow[]) => rows.map((row) => row.Name);

export function questRows(
  quest: QuestRecord,
  outlines: ReadonlyMap<string, ConversationOutline>,
  facts: FactsUsed,
  context: StoryContext,
): StoryRows {
  const shown = (entity: { id: string } | null) =>
    entity && (context.secrets || !context.isSecret(entity.id))
      ? entity.id
      : "";
  const conditions: GameRow[] = [];
  const outcomes: GameRow[] = [];
  const paths = quest.nodes.flatMap((node) =>
    pathsFrom(node, quest.paths, outlines),
  );
  const { startNodeIds } = playScript({
    quest: { nodes: quest.nodes, paths },
    conversations: [],
  });
  const steps = quest.nodes.map((node): GameRow => {
    const used = factRows({ table: "QuestSteps", id: node.id }, node, facts);
    outcomes.push(...used.outcomes);
    return {
      Name: node.id,
      QuestId: quest.id,
      Kind: STEP_KIND[node.kind],
      DisplayName: node.conversation?.name ?? node.title,
      Description: context.text(node.description),
      LocationId: shown(node.location),
      CharacterIds: node.characters.flatMap(
        ({ entity }) => shown(entity) || [],
      ),
      ConversationId: node.conversation?.id ?? "",
      OutcomeIds: namesOf(used.outcomes),
    };
  });
  const conversationSteps = new Set(
    quest.nodes.flatMap((node) => (node.conversation ? [node.id] : [])),
  );
  const nextPlace = new Map<string, number>();
  const pathRows = paths.map((path): GameRow => {
    // An ending the writer hasn't connected has no path of its own yet, so
    // paths out of a conversation are named by what they continue.
    const id = conversationSteps.has(path.fromNodeId)
      ? `${path.fromNodeId}_${path.endingLineId ?? "otherwise"}`
      : path.id!;
    const place = nextPlace.get(path.fromNodeId) ?? 0;
    nextPlace.set(path.fromNodeId, place + 1);
    const used = factRows({ table: "QuestPaths", id }, path, facts);
    conditions.push(...used.conditions);
    outcomes.push(...used.outcomes);
    return {
      Name: id,
      QuestId: quest.id,
      FromStepId: path.fromNodeId,
      ToStepId: path.toNodeId ?? "",
      SortOrder: place,
      Label: context.text(path.label),
      EndingLineId: path.endingLineId ?? "",
      ConditionIds: namesOf(used.conditions),
      OutcomeIds: namesOf(used.outcomes),
    };
  });
  return {
    Quests: [
      {
        Name: quest.id,
        DisplayName: quest.name,
        Summary: context.text(quest.summary),
        Status: STATUS[quest.status],
        GiverId: shown(quest.giver),
        LocationId: shown(quest.location),
        Reward: context.text(quest.reward),
        RecommendedLevel: quest.recommendedLevel ?? "",
        StartStepIds: [...startNodeIds],
        Notes: context.secrets ? context.text(quest.notes) : "",
      },
    ],
    QuestSteps: steps,
    QuestPaths: pathRows,
    Conditions: conditions,
    Outcomes: outcomes,
  };
}

export function conversationRows(
  conversation: ConversationRecord,
  facts: FactsUsed,
  context: StoryContext,
): StoryRows {
  const conditions: GameRow[] = [];
  const outcomes: GameRow[] = [];
  const lines = inReadingOrder(conversation.lines);
  const next = new Map<string | null, typeof lines>();
  for (const line of lines) {
    next.set(line.parentId, [...(next.get(line.parentId) ?? []), line]);
  }
  const roots = next.get(null) ?? [];
  const opening = roots.filter((line) => line.kind !== "SECTION");
  const place = new Map(
    [...next.values()].flatMap((siblings) =>
      siblings.map((line, index) => [line.id, index] as const),
    ),
  );
  const rows = lines.map((line): GameRow => {
    const used = factRows(
      { table: "ConversationLines", id: line.id },
      line,
      facts,
    );
    conditions.push(...used.conditions);
    outcomes.push(...used.outcomes);
    const leftOut =
      line.speakerId !== null &&
      !context.secrets &&
      context.isSecret(line.speakerId);
    return {
      Name: line.id,
      ConversationId: conversation.id,
      ParentId: line.parentId ?? "",
      SortOrder: place.get(line.id)!,
      Kind: LINE_KIND[line.kind],
      Text: context.text(line.text),
      SpeakerId: leftOut ? "" : (line.speakerId ?? ""),
      SpeakerLeftOut: leftOut,
      Direction: context.text(line.direction),
      GoesToId: line.goesToId ?? "",
      Difficulty: line.difficulty ?? "",
      Outcome:
        line.outcome === null
          ? "None"
          : line.outcome === "PASS"
            ? "Pass"
            : "Fail",
      NextLineIds: (next.get(line.id) ?? []).map((child) => child.id),
      ConditionIds: namesOf(used.conditions),
      OutcomeIds: namesOf(used.outcomes),
    };
  });
  return {
    Conversations: [
      {
        Name: conversation.id,
        DisplayName: conversation.name,
        StartLineIds: (opening.length ? opening : roots.slice(0, 1)).map(
          (line) => line.id,
        ),
        Notes: context.secrets ? context.text(conversation.notes) : "",
      },
    ],
    ConversationLines: rows,
    Conditions: conditions,
    Outcomes: outcomes,
  };
}
