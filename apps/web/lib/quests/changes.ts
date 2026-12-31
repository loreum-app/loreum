import {
  QUEST_LIMITS,
  type Quest,
  type QuestFlowChange,
  type QuestNodeInput,
  type QuestOutcomeInput,
  type QuestPathInput,
  type QuestSummary,
  type UpdateQuestRequest,
} from "@loreum/types";
import {
  DETAILS_ROW,
  isIdList,
  isInputList,
  isObject,
  rewriteDetails,
  rewriteInputs,
  type ChangeRows,
} from "./change-rows";
import { applyFlowChange, type FlowLookups } from "./flow";
import { factInputs } from "./story-facts";

/** One edit to a quest, saved with one request as one history entry. */
export type QuestChange =
  | { kind: "flow"; flow: QuestFlowChange }
  | { kind: "details"; details: UpdateQuestRequest };

export interface QuestLookups extends FlowLookups {
  /** Parts of works, by chapter id. */
  parts: ReadonlyMap<string, NonNullable<QuestSummary["part"]>>;
}

/** A linked record: unchanged when not sent, and none when sent as null. */
function linked<T>(
  id: string | null | undefined,
  current: T | null,
  records: ReadonlyMap<string, T>,
): T | null {
  if (id === undefined) return current;
  return id === null ? null : (records.get(id) ?? null);
}

/** The quest as it is once a change saves. */
export function applyChange(
  quest: Quest,
  change: QuestChange,
  lookups: QuestLookups,
): Quest {
  if (change.kind === "flow") {
    return applyFlowChange(quest, change.flow, lookups);
  }
  const { giverId, locationId, chapterId, ...fields } = change.details;
  return {
    ...quest,
    ...fields,
    giver: linked(giverId, quest.giver, lookups.entities),
    location: linked(locationId, quest.location, lookups.entities),
    part: linked(chapterId, quest.part, lookups.parts),
  };
}

type FlowInput = Partial<QuestNodeInput> &
  Partial<QuestPathInput> &
  Partial<QuestOutcomeInput>;

/** How a quest's changes are made of cards, paths, and its own fields. */
export const QUEST_ROWS: ChangeRows<Quest, QuestChange> = {
  rewrite: (change, onInput, keepsDeletion) => {
    if (change.kind === "details") {
      const details = rewriteDetails(change.details, onInput);
      return details && { kind: "details", details };
    }
    const newOutcomes = rewriteInputs(change.flow.newOutcomes, onInput);
    const nodes = rewriteInputs(change.flow.nodes, onInput);
    const paths = rewriteInputs(change.flow.paths, onInput);
    const deleteNodeIds = change.flow.deleteNodeIds?.filter(keepsDeletion);
    const deletePathIds = change.flow.deletePathIds?.filter(keepsDeletion);
    const flow: QuestFlowChange = {
      ...(newOutcomes.length > 0 && { newOutcomes }),
      ...(nodes.length > 0 && { nodes }),
      ...(paths.length > 0 && { paths }),
      ...(deleteNodeIds?.length && { deleteNodeIds }),
      ...(deletePathIds?.length && { deletePathIds }),
    };
    return Object.keys(flow).length > 0 ? { kind: "flow", flow } : null;
  },
  // Only a new card has a kind, only a new path says where it starts, and an
  // outcome is always new.
  creates: (input) =>
    "kind" in input || "fromNodeId" in input || "replyId" in input,
  savedRow: (quest, id) => {
    if (id === DETAILS_ROW) {
      return {
        ...quest,
        giverId: quest.giver?.id,
        locationId: quest.location?.id,
        chapterId: quest.part?.chapterId,
      };
    }
    const node = quest.nodes.find((other) => other.id === id);
    if (node) {
      return {
        ...node,
        locationId: node.location?.id,
        timelineEventId: node.timelineEvent?.id,
        conversationId: node.conversation?.id,
        characterIds: node.characters.map((character) => character.id),
        outcomes: factInputs(node.outcomes),
      };
    }
    // An outcome goes by the id of its ending, connected or not.
    const path = quest.paths.find(
      (other) => other.id === id || other.endingLineId === id,
    );
    return (
      path && {
        ...path,
        conditions: factInputs(path.conditions),
        outcomes: factInputs(path.outcomes),
      }
    );
  },
  refersTo: (input) => {
    const { fromNodeId, toNodeId, endingLineId, nodeId } = input as FlowInput;
    return [fromNodeId, toNodeId, endingLineId, nodeId];
  },
};

/** The text an author typed in a change, to show while it isn't saved. */
export function typedIn(change: QuestChange): string[] {
  const texts =
    change.kind === "details"
      ? [
          change.details.name,
          change.details.summary,
          change.details.notes,
          change.details.reward,
          change.details.recommendedLevel,
        ]
      : [
          ...(change.flow.newOutcomes ?? []).map((outcome) => outcome.name),
          ...(change.flow.nodes ?? []).flatMap((n) => [n.title, n.description]),
          ...(change.flow.paths ?? []).map((path) => path.label),
        ];
  return texts.filter((text) => !!text) as string[];
}

/** Why a change can't be made: it would pass a limit the API enforces. */
export function pastQuestLimit(before: Quest, after: Quest): string | null {
  // An ending that was never connected is listed without a stored path.
  const stored = (quest: Quest) =>
    quest.paths.filter((path) => path.id !== null).length;
  if (
    after.nodes.length > QUEST_LIMITS.nodes &&
    after.nodes.length > before.nodes.length
  ) {
    return `A quest holds at most ${QUEST_LIMITS.nodes} cards.`;
  }
  if (stored(after) > QUEST_LIMITS.paths && stored(after) > stored(before)) {
    return `A quest holds at most ${QUEST_LIMITS.paths.toLocaleString("en-US")} paths.`;
  }
  const mostPoints = (quest: Quest) =>
    Math.max(0, ...quest.paths.map((path) => path.points.length));
  if (
    mostPoints(after) > QUEST_LIMITS.points &&
    mostPoints(after) > mostPoints(before)
  ) {
    return `A line holds at most ${QUEST_LIMITS.points} points.`;
  }
  return null;
}

/** Whether a stored draft's change has the structure of a quest's change. */
export function isQuestChange(value: unknown): value is QuestChange {
  if (!isObject(value)) return false;
  if (value.kind === "details") return isObject(value.details);
  const { flow } = value;
  if (value.kind !== "flow" || !isObject(flow)) return false;
  const {
    newOutcomes = [],
    nodes = [],
    paths = [],
    deleteNodeIds = [],
    deletePathIds = [],
  } = flow;
  return (
    isInputList(newOutcomes) &&
    isInputList(nodes) &&
    isInputList(paths) &&
    isIdList(deleteNodeIds) &&
    isIdList(deletePathIds)
  );
}
