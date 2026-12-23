import { describe, expect, it } from "vitest";
import type { PlayerQuest, QuestStatus } from "@loreum/types";
import { flowSummary, groupQuests } from "./list";

const quest = (name: string, status: QuestStatus): PlayerQuest => ({
  id: name,
  name,
  slug: name,
  summary: null,
  status,
  giver: null,
  reward: null,
});

describe("the quest list", () => {
  it("groups quests as active, planned, and finished", () => {
    const relay = quest("relay", "PLANNED");
    const air = quest("air", "ACTIVE");
    const berth = quest("berth", "COMPLETED");
    const debt = quest("debt", "FAILED");
    const signal = quest("signal", "ABANDONED");
    expect(groupQuests([relay, air, berth, debt, signal])).toEqual([
      { title: "Active", quests: [air] },
      { title: "Planned", quests: [relay] },
      { title: "Finished", quests: [berth, debt, signal] },
    ]);
  });

  it("leaves out a group with no quests", () => {
    const air = quest("air", "ACTIVE");
    expect(groupQuests([air])).toEqual([{ title: "Active", quests: [air] }]);
  });

  it("counts steps and endings in words", () => {
    expect(
      [
        { stepCount: 9, endingCount: 3 },
        { stepCount: 1, endingCount: 1 },
        { stepCount: 3, endingCount: 0 },
        { stepCount: 0, endingCount: 0 },
      ].map(flowSummary),
    ).toEqual([
      "9 steps, 3 endings",
      "1 step, 1 ending",
      "3 steps, no endings",
      "No steps yet",
    ]);
  });
});
