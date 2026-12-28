import { describe, expect, it } from "vitest";
import { endingDestinations } from "./conversations-links";
import { questFixture } from "./conversations-test-fixtures";

const quest = questFixture();
const inQuest = { name: "The Quiet Relay", slug: "the-quiet-relay" };

describe("what follows an ending", () => {
  it("names the card the quest connects it to", () => {
    expect(endingDestinations([quest], "conversation-1", "walks")).toEqual([
      {
        quest: inQuest,
        cardId: "talk",
        node: { id: "refused", kind: "ENDING", title: "Job refused" },
      },
    ]);
  });

  it("says a new ending isn't connected in each quest that uses the conversation", () => {
    const other = questFixture({ id: "quest-2", name: "Echo", slug: "echo" });
    expect(
      endingDestinations([quest, other], "conversation-1", "new-ending"),
    ).toEqual([
      { quest: inQuest, cardId: "talk", node: null },
      { quest: { name: "Echo", slug: "echo" }, cardId: "talk", node: null },
    ]);
  });
});
