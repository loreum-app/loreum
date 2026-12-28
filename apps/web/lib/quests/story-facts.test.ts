import { describe, expect, it } from "vitest";
import type { StoryFactOutcomeUse } from "@loreum/types";
import {
  conversationFixture,
  lineFixture,
} from "./conversations-test-fixtures";
import {
  changedElsewhere,
  conversationUser,
  FACT_OPERATORS,
  questUser,
  readTypedUse,
  withCurrentUses,
} from "./story-facts";
import {
  APPROVAL,
  card,
  holds,
  listedFact,
  makes,
  path,
  questOf,
  yesNo,
} from "./test-fixtures";

const inConversation = (id: string, text: string): StoryFactOutcomeUse => ({
  kind: "conversation",
  id: "conversation-1",
  name: "Fenn asks for help",
  slug: "fenn-asks-for-help",
  part: { id, text },
  operator: "SET",
  value: true,
});

describe("where facts are used while a record is edited", () => {
  it("takes a conversation's part from its lines as they are now", () => {
    const cipher = yesNo("Has the cipher");
    const signal = {
      ...inConversation("p-signal", "Answer the signal"),
      kind: "quest" as const,
      id: "quest-1",
      operator: "EQUALS" as const,
    };
    const conversation = conversationFixture({
      lines: [
        lineFixture("LINE", "a", null, "Here.", {
          outcomes: [makes("Has the cipher")],
        }),
      ],
    });
    expect(
      withCurrentUses(
        [
          listedFact(cipher, {
            changedBy: [inConversation("deleted-line", "Old")],
            checkedBy: [signal],
          }),
        ],
        conversationUser(conversation),
      ),
    ).toEqual([
      listedFact(cipher, {
        changedBy: [inConversation("a", "Here.")],
        checkedBy: [signal],
      }),
    ]);
  });

  it("leaves a conversation's endings to the conversation", () => {
    const quest = questOf(
      [
        card("fly", "STEP", "Fly out", undefined, {
          outcomes: [makes("Left")],
        }),
      ],
      [
        path("ending", "talk", null, {
          endingLineId: "line",
          conditions: [holds("Left")],
        }),
        path("answer", "fly", null, {
          label: "Answer",
          conditions: [holds("Left")],
        }),
      ],
    );
    const [left] = withCurrentUses(
      [listedFact(yesNo("Left"))],
      questUser(quest),
    );
    expect(left?.changedBy.map((use) => use.part)).toEqual([
      { id: "fly", text: "Fly out" },
    ]);
    expect(left?.checkedBy.map((use) => use.part)).toEqual([
      { id: "answer", text: "Answer" },
    ]);
  });

  it("lists the facts changed outside what is being tried", () => {
    const facts = [
      listedFact(yesNo("Has the cipher"), {
        changedBy: [inConversation("a", "Here.")],
      }),
      listedFact(yesNo("Never changed")),
    ];
    expect(changedElsewhere(facts, ["quest-1"])).toEqual(["Has the cipher"]);
    expect(changedElsewhere(facts, ["conversation-1"])).toEqual([]);
  });
});

describe("typed words", () => {
  const facts = [listedFact(APPROVAL), listedFact(yesNo("Met the ferryman"))];
  const read = (words: string) =>
    readTypedUse(facts, words, "conditions", FACT_OPERATORS.conditions);

  it("are read as a condition on a fact the world has", () => {
    expect(read("approval is at least 5")).toEqual({
      fact: facts[0],
      operator: "AT_LEAST",
      value: 5,
    });
    expect(read("Met the ferryman: no")).toEqual({
      fact: facts[1],
      operator: "EQUALS",
      value: false,
    });
  });

  it("name nothing when the world has no such fact", () => {
    expect(read("Trust is at least 5")).toBeNull();
  });
});
