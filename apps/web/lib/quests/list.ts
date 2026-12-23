import type {
  PlayerQuest,
  Quest,
  QuestStatus,
  QuestSummary,
} from "@loreum/types";

export const QUEST_STATUS_LABELS: Record<QuestStatus, string> = {
  PLANNED: "Planned",
  ACTIVE: "Active",
  COMPLETED: "Completed",
  FAILED: "Failed",
  ABANDONED: "Abandoned",
};

/** The statuses in the order pickers list them. */
export const QUEST_STATUSES = Object.keys(QUEST_STATUS_LABELS) as QuestStatus[];

const GROUPS: { title: string; statuses: QuestStatus[] }[] = [
  { title: "Active", statuses: ["ACTIVE"] },
  { title: "Planned", statuses: ["PLANNED"] },
  { title: "Finished", statuses: ["COMPLETED", "FAILED", "ABANDONED"] },
];

export interface QuestGroup<T> {
  title: string;
  quests: T[];
}

/** Quests by how far along they are, without the groups that have none. */
export function groupQuests<T extends { status: QuestStatus }>(
  quests: T[],
): QuestGroup<T>[] {
  return GROUPS.map(({ title, statuses }) => ({
    title,
    quests: quests.filter((quest) => statuses.includes(quest.status)),
  })).filter((group) => group.quests.length > 0);
}

/** Whether a quest is over. The list labels these with how they ended. */
export function isFinished(status: QuestStatus): boolean {
  return status !== "ACTIVE" && status !== "PLANNED";
}

/** A count with its noun, such as "1 step" or "3 steps". */
export function counted(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

export function flowSummary({
  stepCount,
  endingCount,
}: Pick<QuestSummary, "stepCount" | "endingCount">): string {
  if (stepCount === 0 && endingCount === 0) return "No steps yet";
  const steps = stepCount === 0 ? "No steps" : counted(stepCount, "step");
  const endings =
    endingCount === 0 ? "no endings" : counted(endingCount, "ending");
  return `${steps}, ${endings}`;
}

/**
 * Whether the API answered with everything an author sees. Players, readers,
 * and an author viewing the world as one get a PlayerQuest.
 */
export function isAuthorSummary(
  quest: PlayerQuest | QuestSummary,
): quest is QuestSummary {
  return "shownToPlayers" in quest;
}

export function isAuthorQuest(quest: PlayerQuest | Quest): quest is Quest {
  return "nodes" in quest;
}
