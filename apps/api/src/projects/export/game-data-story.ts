import { factValueText, playScript } from "@loreum/references";
import type { StoryCondition, StoryOutcome } from "@loreum/types";
import type { Prisma } from "../../../generated/prisma/client";
import type { ConversationOutline } from "../../quests/conversation-outlines";
import { inReadingOrder } from "../../quests/line-rules";
import { inWorld } from "../../quests/linked-records";
import { pathsFrom, questSelect, type QuestRow } from "../../quests/quest-view";
import {
  factUsesSelect,
  outcomesOf,
  usesView,
} from "../../story-facts/fact-uses";
import { factId, type GameRow } from "./game-data-tables";

/* Quests and conversations as rows of the game data tables. */

export const storyQuestSelect = questSelect;
export const storyConversationSelect = {
  id: true,
  projectId: true,
  name: true,
  notes: true,
  lines: {
    include: {
      factUses: factUsesSelect,
      speaker: { select: { id: true, projectId: true } },
    },
  },
} satisfies Prisma.ConversationSelect;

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

const FACT_TYPE = {
  BOOLEAN: "Boolean",
  NUMBER: "Number",
  TEXT: "Text",
} as const;
const OPERATOR = {
  EQUALS: "Equals",
  NOT_EQUALS: "NotEquals",
  AT_LEAST: "AtLeast",
  AT_MOST: "AtMost",
  MORE_THAN: "MoreThan",
  LESS_THAN: "LessThan",
  SET: "Set",
  ADD: "Add",
  SUBTRACT: "Subtract",
} as const;

export const storyFactSelect = {
  id: true,
  name: true,
  type: true,
  description: true,
  startValue: true,
  exportKey: true,
  mergedExportKeys: true,
} satisfies Prisma.StoryFactSelect;

type FactRecord = Prisma.StoryFactGetPayload<{
  select: typeof storyFactSelect;
}>;

/** The world's facts, and which of them the exported outcomes change. */
export class ExportedFacts {
  private readonly ids: ReadonlyMap<string, string>;
  private readonly changed = new Set<string>();

  constructor(private readonly facts: readonly FactRecord[]) {
    this.ids = new Map(facts.map((fact) => [fact.id, factId(fact.exportKey)]));
  }

  /** The fact's id in the export. */
  idOf(id: string): string {
    return this.ids.get(id)!;
  }

  markChanged(id: string): void {
    this.changed.add(id);
  }

  rows(context: StoryContext): GameRow[] {
    return this.facts
      .map((fact) => ({
        Name: this.idOf(fact.id),
        DisplayName: fact.name,
        Description: context.secrets ? (fact.description ?? "") : "",
        Type: FACT_TYPE[fact.type],
        DefaultValue: fact.startValue,
        SetByStory: this.changed.has(fact.id),
        MergedIds: fact.mergedExportKeys.map(factId),
      }))
      .sort((a, b) => (a.Name < b.Name ? -1 : 1));
  }
}

/** The condition and outcome rows of one step, path, or line. */
function factRows(
  owner: { table: string; id: string },
  uses: {
    conditions?: readonly StoryCondition[];
    outcomes: readonly StoryOutcome[];
  },
  facts: ExportedFacts,
) {
  const rows = (
    list: readonly (StoryCondition | StoryOutcome)[],
    use: "if" | "then",
  ): GameRow[] => {
    const timesUsed = new Map<string, number>();
    return list.map(({ fact, operator, value }, index) => {
      const id = facts.idOf(fact.id);
      const time = (timesUsed.get(id) ?? 0) + 1;
      timesUsed.set(id, time);
      return {
        // No fact's id has two underscores in a row, so a second use of one
        // fact can't get the name of another fact's row.
        Name: `${owner.id}_${use}_${id}${time > 1 ? `__${time}` : ""}`,
        OwnerTable: owner.table,
        OwnerId: owner.id,
        SortOrder: index,
        FactId: id,
        Operator: OPERATOR[operator],
        Value: factValueText(value),
      };
    });
  };
  for (const { fact } of uses.outcomes) facts.markChanged(fact.id);
  return {
    conditions: rows(uses.conditions ?? [], "if"),
    outcomes: rows(uses.outcomes, "then"),
  };
}

const namesOf = (rows: readonly GameRow[]) => rows.map((row) => row.Name);

export function questRows(
  quest: QuestRow,
  outlines: ReadonlyMap<string, ConversationOutline>,
  facts: ExportedFacts,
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
  const nodes = quest.nodes.map((node) => ({
    ...node,
    outcomes: outcomesOf(node.factUses),
  }));
  const { startNodeIds } = playScript({
    quest: { nodes, paths },
    conversations: [],
  });
  const steps = nodes.map((node): GameRow => {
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
  facts: ExportedFacts,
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
      usesView(line.factUses),
      facts,
    );
    conditions.push(...used.conditions);
    outcomes.push(...used.outcomes);
    const speaker = inWorld(conversation.projectId, line.speaker);
    const leftOut =
      speaker !== null && !context.secrets && context.isSecret(speaker.id);
    return {
      Name: line.id,
      ConversationId: conversation.id,
      ParentId: line.parentId ?? "",
      SortOrder: place.get(line.id)!,
      Kind: LINE_KIND[line.kind],
      Text: context.text(line.text),
      SpeakerId: leftOut ? "" : (speaker?.id ?? ""),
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
