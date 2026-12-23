import type {
  Quest,
  QuestFlowChange,
  QuestSummary,
  UpdateQuestRequest,
} from "@loreum/types";
import { applyFlowChange, dependsOn, type FlowLookups } from "./flow";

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

/**
 * The waiting changes that can still be saved after one failed: all but
 * those that use a card or path only the failed change, or another change
 * that is dropped, would have created.
 */
export function stillPossible<T extends { change: QuestChange }>(
  waiting: T[],
  failed: QuestChange,
  saved: Quest,
): T[] {
  const lost = failed.kind === "flow" ? [failed.flow] : [];
  return waiting.filter(({ change }) => {
    if (change.kind !== "flow") return true;
    const { flow } = change;
    if (!lost.some((other) => dependsOn(flow, other, saved))) return true;
    lost.push(flow);
    return false;
  });
}
