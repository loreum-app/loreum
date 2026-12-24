import { describe, expect, it } from "vitest";
import type { QuestPhrase, QuestPhraseUse } from "@loreum/types";
import {
  currentPhrases,
  endingDestinations,
  madeTrueElsewhere,
  phraseNamed,
} from "./conversations-links";
import {
  conversationFixture,
  lineFixture,
  questFixture,
} from "./conversations-test-fixtures";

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

describe("phrases", () => {
  const signal: QuestPhraseUse = {
    kind: "quest",
    id: "quest-1",
    name: "The Quiet Relay",
    slug: "the-quiet-relay",
    part: { id: "p-signal", text: "Answer the signal" },
  };
  const conversation = conversationFixture({
    lines: [
      lineFixture("LINE", "a", null, "Here.", {
        makesTrue: ["Has the cipher"],
      }),
    ],
  });
  const here = (id: string, text: string): QuestPhraseUse => ({
    kind: "conversation",
    id: "conversation-1",
    name: "Fenn asks for help",
    slug: "fenn-asks-for-help",
    part: { id, text },
  });
  const loaded: QuestPhrase[] = [
    {
      text: "has the cipher",
      madeTrueBy: [here("deleted-line", "Old")],
      neededBy: [signal],
    },
    {
      text: "Old news",
      madeTrueBy: [here("deleted-line", "Old")],
      neededBy: [],
    },
  ];

  it("takes this conversation's part from its lines as they are now", () => {
    expect(currentPhrases(loaded, conversation)).toEqual([
      {
        text: "has the cipher",
        madeTrueBy: [here("a", "Here.")],
        neededBy: [signal],
      },
    ]);
  });

  it("finds a phrase whatever its case", () => {
    expect(phraseNamed(loaded, " HAS the cipher")).toBe(loaded[0]);
  });

  it("lists phrases made true outside what is being tried", () => {
    expect(madeTrueElsewhere(loaded, ["quest-1"])).toEqual([
      "has the cipher",
      "Old news",
    ]);
    expect(madeTrueElsewhere(loaded, ["conversation-1"])).toEqual([]);
  });
});
