import { describe, expect, it } from "vitest";
import type { QuestPhrase } from "@loreum/types";
import { addPhrase, findPhrase, withQuestPhrases } from "./phrases";
import { card, path, questOf } from "./test-fixtures";

const talk = {
  kind: "conversation" as const,
  id: "talk-fenn",
  name: "Fenn asks for help",
  slug: "fenn-asks-for-help",
  part: { id: "line-1", text: "Take my cipher." },
};

const world: QuestPhrase[] = [
  { text: "The party has the cipher", madeTrueBy: [talk], neededBy: [] },
];

describe("a quest's phrases", () => {
  it("are added to the world's as the quest is edited", () => {
    const quest = questOf(
      [
        card(
          "fly",
          "STEP",
          "Fly out",
          { x: 0, y: 0 },
          { makesTrue: ["The ship is damaged"] },
        ),
        card("door", "CHOICE", "The door"),
      ],
      [
        path("answer", "door", null, {
          label: "Answer",
          onlyIf: ["the party has the cipher "],
        }),
      ],
    );
    const use = {
      kind: "quest",
      id: quest.id,
      name: quest.name,
      slug: quest.slug,
    };
    expect(withQuestPhrases(world, quest)).toEqual([
      {
        text: "The party has the cipher",
        madeTrueBy: [talk],
        neededBy: [{ ...use, part: { id: "answer", text: "Answer" } }],
      },
      {
        text: "The ship is damaged",
        madeTrueBy: [{ ...use, part: { id: "fly", text: "Fly out" } }],
        neededBy: [],
      },
    ]);
  });

  it("replace what the world's list last said about the quest", () => {
    const quest = questOf([], []);
    const stale: QuestPhrase = {
      text: "Removed since",
      madeTrueBy: [
        {
          kind: "quest",
          id: quest.id,
          name: quest.name,
          slug: quest.slug,
          part: { id: "gone", text: "Gone" },
        },
      ],
      neededBy: [],
    };
    expect(withQuestPhrases([...world, stale], quest)).toEqual(world);
  });

  it("leave out a conversation card's conditions, which belong to the conversation", () => {
    const quest = questOf(
      [card("talk", "CONVERSATION", "Fenn asks for help")],
      [
        path("p", "talk", null, {
          onlyIf: ["Persuasion 14 or higher"],
          endingLineId: "line-9",
        }),
      ],
    );
    expect(withQuestPhrases([], quest)).toEqual([]);
  });
});

describe("looking a phrase up", () => {
  it("ignores case and surrounding spaces", () => {
    expect(findPhrase(world, " THE PARTY has the cipher")).toBe(world[0]);
    expect(findPhrase(world, "The party has a cipher")).toBeUndefined();
  });
});

describe("adding a phrase to a list", () => {
  it("trims it and keeps the order", () => {
    expect(addPhrase(["One"], "  Two ")).toEqual(["One", "Two"]);
  });

  it("leaves the list alone for a blank or repeated phrase", () => {
    const list = ["One"];
    expect(addPhrase(list, "  ")).toBe(list);
    expect(addPhrase(list, "one")).toBe(list);
  });

  it("stops at the number of phrases the API accepts", () => {
    const full = Array.from({ length: 20 }, (_, i) => `Phrase ${i}`);
    expect(addPhrase(full, "One more")).toBe(full);
  });
});
