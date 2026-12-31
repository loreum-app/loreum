import { describe, expect, it } from "vitest";
import {
  CLIENT_ID_PATTERN,
  type ConversationLine,
  type ConversationLineChange,
} from "@loreum/types";
import {
  addLineChange,
  anotherReply,
  applyLineChange,
  branchOf,
  countLines,
  deletionOf,
  joinWords,
  kindsAllowedAt,
  likelySpeaker,
  lineTree,
  makeSectionChange,
  moveBesideChange,
  moveLineChange,
  nameStartChange,
  newLineId,
  repliesAbove,
  quoted,
  speakersIn,
  stepAfter,
  stepLineChange,
} from "./conversations-tree";
import {
  FENN,
  FENN_LINES,
  SABLE,
  lineFixture,
} from "./conversations-test-fixtures";

const tree = lineTree(FENN_LINES);
const people = new Map([FENN, SABLE].map((person) => [person.id, person]));
const apply = (
  change: ConversationLineChange,
  lines: ConversationLine[] = FENN_LINES,
) =>
  applyLineChange(lines, change, {
    speakerOf: (id) => people.get(id) ?? null,
    factOf: () => null,
  });
/** Each line's id under its parent, in reading order. */
const outline = (lines: ConversationLine[]) => {
  const result = lineTree(lines);
  return (result.children.get(null) ?? [])
    .flatMap((opening) => branchOf(result, opening.id))
    .map((line) => `${line.parentId ?? ""}>${line.id}`);
};

describe("adding a line", () => {
  it("adds a reply after another and moves the later ones down", () => {
    const change = addLineChange(
      tree,
      { id: "new", kind: "REPLY", text: "Who are you?" },
      { parentId: "relay", afterId: "ask" },
    );
    expect(change).toEqual({
      lines: [
        {
          id: "new",
          kind: "REPLY",
          text: "Who are you?",
          parentId: "relay",
          sortOrder: 1,
        },
        { id: "double", sortOrder: 2 },
        { id: "go", sortOrder: 3 },
        { id: "refuse", sortOrder: 4 },
      ],
    });
  });

  it("adds a reply last when no sibling is named", () => {
    expect(
      addLineChange(tree, { id: "new", kind: "REPLY" }, { parentId: "relay" }),
    ).toEqual({
      lines: [{ id: "new", kind: "REPLY", parentId: "relay", sortOrder: 4 }],
    });
  });

  it("puts a line between a line and the replies that followed it", () => {
    const lines = apply(
      addLineChange(tree, { id: "new", kind: "LINE" }, { parentId: "relay" }),
    );
    const children = lineTree(lines).children;
    expect(children.get("relay")?.map((l) => l.id)).toEqual(["new"]);
    expect(children.get("new")?.map((l) => l.id)).toEqual([
      "ask",
      "double",
      "go",
      "refuse",
    ]);
  });

  it("adds an opening line after the others", () => {
    expect(
      addLineChange(tree, { id: "new", kind: "LINE" }, { parentId: null }),
    ).toEqual({
      lines: [{ id: "new", kind: "LINE", parentId: null, sortOrder: 1 }],
    });
  });

  it("allows only what the tree rules allow after each line", () => {
    const lines = [
      ...FENN_LINES,
      lineFixture("REPLY", "open-reply", "relay", "", { sortOrder: 4 }),
      lineFixture("LINE", "last", null, "", { sortOrder: 1 }),
    ];
    const rules = (parentId: string | null) =>
      kindsAllowedAt(lineTree(lines), { parentId });
    expect(rules(null)).toEqual(["LINE"]);
    expect(rules("relay")).toEqual(["REPLY", "LINE"]);
    expect(rules("last")).toEqual(["REPLY", "LINE", "CHECK", "JUMP", "ENDING"]);
    expect(rules("half")).toEqual(["LINE", "CHECK"]);
    expect(rules("open-reply")).toEqual(["LINE", "CHECK", "JUMP", "ENDING"]);
    expect(rules("ask")).toEqual(["LINE", "CHECK"]);
    expect(rules("takes")).toEqual([]);
    expect(rules("back")).toEqual([]);
  });

  it("makes ids the API accepts", () => {
    const ids = Array.from({ length: 200 }, newLineId);
    expect(ids.every((id) => CLIENT_ID_PATTERN.test(id))).toBe(true);
    expect(new Set(ids).size).toBe(200);
  });
});

describe("showing a change before it is saved", () => {
  it("changes only the fields sent and keeps every other line as it was", () => {
    const lines = apply({ lines: [{ id: "dock", speakerId: "sable" }] });
    expect(lines.find((l) => l.id === "dock")).toEqual({
      ...FENN_LINES.find((l) => l.id === "dock"),
      speaker: SABLE,
    });
    expect(lines.filter((l) => FENN_LINES.includes(l))).toHaveLength(
      FENN_LINES.length - 1,
    );
  });

  it("removes a deleted line with everything under it and every jump to them", () => {
    expect(outline(apply({ deleteLineIds: ["double"] }))).toEqual([
      ">relay",
      "relay>ask",
      "ask>sable-line",
      "sable-line>back",
      "relay>go",
      "go>dock",
      "dock>takes",
      "relay>refuse",
      "refuse>walks",
    ]);
    const jumping = [
      ...FENN_LINES,
      lineFixture("REPLY", "again", "dock", "Say that again?"),
      lineFixture("JUMP", "to-half", "again", "", { goesToId: "half" }),
    ];
    expect(
      apply({ deleteLineIds: ["double"] }, jumping).some(
        (l) => l.id === "to-half",
      ),
    ).toBe(false);
  });

  it("ignores a change to a line that is gone", () => {
    expect(apply({ lines: [{ id: "gone", text: "Hello" }] })).toEqual(
      FENN_LINES,
    );
  });
});

describe("reordering replies", () => {
  it("renumbers only the replies whose place changes", () => {
    expect(moveLineChange(tree, "go", 1)).toEqual({
      lines: [
        { id: "go", sortOrder: 1 },
        { id: "double", sortOrder: 2 },
      ],
    });
  });

  it("does nothing when the reply stays where it is or would leave the list", () => {
    expect(moveLineChange(tree, "ask", 0)).toBeNull();
    expect(moveLineChange(tree, "ask", -1)).toBeNull();
    expect(moveLineChange(tree, "refuse", 4)).toBeNull();
  });
});

describe("moving a reply beside another", () => {
  it("takes what follows it to the replies of another line", () => {
    const lines = [
      ...FENN_LINES,
      lineFixture("REPLY", "when", "dock", "When?"),
    ].filter((line) => line.id !== "takes");
    const change = moveBesideChange(lineTree(lines), "ask", "when", "before");
    expect(change).toEqual({
      lines: [
        { id: "ask", parentId: "dock", sortOrder: 0 },
        { id: "when", sortOrder: 1 },
      ],
    });
    expect(outline(apply(change!, lines)).slice(-8)).toEqual([
      "relay>go",
      "go>dock",
      "dock>ask",
      "ask>sable-line",
      "sable-line>back",
      "dock>when",
      "relay>refuse",
      "refuse>walks",
    ]);
  });

  it("moves it within its own list from either side", () => {
    expect(moveBesideChange(tree, "refuse", "ask", "after")).toEqual({
      lines: [
        { id: "refuse", sortOrder: 1 },
        { id: "double", sortOrder: 2 },
        { id: "go", sortOrder: 3 },
      ],
    });
    expect(moveBesideChange(tree, "ask", "double", "before")).toBeNull();
  });

  it("refuses to put a reply under itself or beside a line", () => {
    const lines = [
      ...FENN_LINES,
      lineFixture("REPLY", "why", "half", "Why?"),
    ].filter((line) => line.id !== "asks-double");
    expect(
      moveBesideChange(lineTree(lines), "double", "why", "after"),
    ).toBeNull();
    expect(moveBesideChange(tree, "ask", "relay", "after")).toBeNull();
  });
});

describe("checks", () => {
  const rolled = [
    lineFixture("LINE", "a", null, "I need help."),
    lineFixture("REPLY", "truth", "a", "Tell me the truth."),
    lineFixture("CHECK", "roll", "truth", "Charisma", { difficulty: "13" }),
    lineFixture("LINE", "fine", "roll", "Fine.", { outcome: "PASS" }),
  ];

  it("gives each outcome a line of its own", () => {
    const at = (outcome: "PASS" | "FAIL") =>
      kindsAllowedAt(lineTree(rolled), { parentId: "roll", outcome });
    expect(at("PASS")).toEqual(["LINE", "CHECK"]);
    expect(at("FAIL")).toEqual(["LINE", "CHECK", "JUMP", "ENDING"]);
    expect(
      addLineChange(
        lineTree(rolled),
        { id: "new", kind: "LINE" },
        { parentId: "roll", outcome: "FAIL" },
      ),
    ).toEqual({
      lines: [
        {
          id: "new",
          kind: "LINE",
          parentId: "roll",
          sortOrder: 1,
          outcome: "FAIL",
        },
      ],
    });
  });

  it("puts what already followed a reply under the pass", () => {
    const lines = apply(
      addLineChange(tree, { id: "new", kind: "CHECK" }, { parentId: "go" }),
    );
    expect(lines.find((line) => line.id === "dock")).toMatchObject({
      parentId: "new",
      outcome: "PASS",
    });
  });

  it("puts a line in between without leaving an outcome on what follows it", () => {
    const lines = apply(
      addLineChange(
        lineTree(rolled),
        { id: "new", kind: "LINE" },
        { parentId: "roll", outcome: "PASS" },
      ),
      rolled,
    );
    const placed = (id: string) => {
      const { parentId, outcome } = lines.find((line) => line.id === id)!;
      return { parentId, outcome };
    };
    expect(placed("new")).toEqual({ parentId: "roll", outcome: "PASS" });
    expect(placed("fine")).toEqual({ parentId: "new", outcome: null });
  });

  it("goes back from either outcome to the replies above the check", () => {
    expect(repliesAbove(lineTree(rolled), "roll")?.id).toBe("a");
    expect(repliesAbove(lineTree(rolled), "a")).toBeNull();
  });
});

describe("sections", () => {
  it("puts the lines outside any section first, into one with a name", () => {
    const lines = [
      ...FENN_LINES,
      lineFixture("SECTION", "station", null, "The station", { sortOrder: 1 }),
      lineFixture("LINE", "dark", "station", "It went dark."),
    ];
    const named = apply(
      nameStartChange(lineTree(lines), "meeting", "First meeting"),
      lines,
    );
    const result = lineTree(named);
    expect(result.children.get(null)?.map((line) => line.text)).toEqual([
      "First meeting",
      "The station",
    ]);
    expect(result.children.get("meeting")?.map((l) => l.id)).toEqual(["relay"]);
  });

  it("moves an answer into its own section and goes there from its reply", () => {
    const lines = apply(
      makeSectionChange(tree, "half", { sectionId: "pay", jumpId: "to-pay" })!,
    );
    const branch = outline(lines);
    expect(branch).toContain("double>to-pay");
    expect(branch.slice(-3)).toEqual([">pay", "pay>half", "half>asks-double"]);
    expect(lines.find((line) => line.id === "to-pay")?.goesToId).toBe("pay");
  });

  it("can't make a section from a line that already starts one", () => {
    const ids = { sectionId: "s", jumpId: "j" };
    expect(makeSectionChange(tree, "relay", ids)).toBeNull();
    expect(makeSectionChange(tree, "ask", ids)).toBeNull();
  });

  it("pass each other when moved, whatever lines come between them", () => {
    const lines = lineTree([
      lineFixture("SECTION", "one", null, "One"),
      lineFixture("LINE", "open", null, "Hello", { sortOrder: 1 }),
      lineFixture("SECTION", "two", null, "Two", { sortOrder: 2 }),
    ]);
    const moved = apply(stepLineChange(lines, "two", -1)!, [
      ...lines.byId.values(),
    ]);
    expect(
      lineTree(moved)
        .children.get(null)
        ?.map((l) => l.id),
    ).toEqual(["two", "one", "open"]);
    expect(stepLineChange(lines, "one", -1)).toBeNull();
  });
});

describe("where typing goes next", () => {
  it("goes to what already follows a line", () => {
    expect(stepAfter(tree, "relay")).toEqual({ kind: "go", lineId: "ask" });
    expect(stepAfter(tree, "ask")).toEqual({
      kind: "go",
      lineId: "sable-line",
    });
  });

  it("starts a reply after a line and an answer after a reply or in a section", () => {
    const lines = lineTree([
      lineFixture("LINE", "a", null, "Hello"),
      lineFixture("REPLY", "r", "a", "Hm"),
      lineFixture("LINE", "b", "r", "Hi"),
      lineFixture("SECTION", "s", null, "Later", { sortOrder: 1 }),
      lineFixture("REPLY", "open", "a", "Well?", { sortOrder: 1 }),
    ]);
    const adds = (line: "LINE" | "REPLY", parentId: string) => ({
      kind: "add",
      line,
      place: { parentId },
    });
    expect(stepAfter(lines, "b")).toEqual(adds("REPLY", "b"));
    expect(stepAfter(lines, "open")).toEqual(adds("LINE", "open"));
    expect(stepAfter(lines, "s")).toEqual(adds("LINE", "s"));
  });

  it("adds a reply to a line that can have one, and otherwise beside the reply it belongs to", () => {
    const beside = (afterId: string) => ({
      kind: "add",
      line: "REPLY",
      place: { parentId: "relay", afterId },
    });
    expect(anotherReply(tree, "relay")).toEqual({
      kind: "add",
      line: "REPLY",
      place: { parentId: "relay" },
    });
    expect(anotherReply(tree, "go")).toEqual(beside("go"));
    // "dock" is followed by an ending, so it can't have replies.
    expect(anotherReply(tree, "dock")).toEqual(beside("go"));
    expect(anotherReply(tree, "takes")).toEqual(beside("go"));
  });

  it("gives an answer to whoever spoke before the reply", () => {
    expect(likelySpeaker(tree, "ask")).toEqual(FENN);
  });

  it("gives a line after another line to the other person speaking", () => {
    const lines = lineTree([
      lineFixture("LINE", "a", null, "Hello", { speaker: SABLE }),
      lineFixture("LINE", "b", "a", "Hi"),
    ]);
    expect(likelySpeaker(lines, "b")).toEqual(SABLE);
    expect(likelySpeaker(lines, "a")).toEqual(SABLE);
  });
});

describe("what a deletion takes with it", () => {
  it("counts everything under the line, and the jumps to it from elsewhere", () => {
    const lines = lineTree([
      ...FENN_LINES,
      lineFixture("REPLY", "again", "dock", "Say that again?"),
      lineFixture("JUMP", "to-half", "again", "", { goesToId: "half" }),
    ]);
    const deletion = deletionOf(lines, "double");
    expect([...deletion.ids].sort()).toEqual([
      "asks-double",
      "double",
      "half",
      "to-half",
    ]);
    expect(deletion.under).toEqual({
      LINE: 1,
      REPLY: 0,
      ENDING: 1,
      JUMP: 0,
      CHECK: 0,
      SECTION: 0,
    });
    expect(deletion.jumpsHere).toBe(1);
  });

  it("doesn't count a jump inside the branch as one from elsewhere", () => {
    expect(deletionOf(tree, "relay").jumpsHere).toBe(0);
  });

  it("names the counts in a sentence", () => {
    expect(
      countLines({
        LINE: 2,
        REPLY: 1,
        ENDING: 1,
        JUMP: 0,
        CHECK: 1,
        SECTION: 0,
      }),
    ).toBe("1 reply, 2 lines, 1 check, and 1 outcome");
    expect(joinWords(["a", "b"])).toBe("a and b");
  });
});

describe("reading a conversation", () => {
  it("lists its speakers in the order they first speak", () => {
    const lines = [
      ...FENN_LINES,
      lineFixture("LINE", "s", "takes", "", { speaker: SABLE }),
    ];
    expect(speakersIn(lineTree(lines))).toEqual([FENN, SABLE]);
  });

  it("follows a branch 1,000 lines deep", () => {
    const deep = Array.from({ length: 1000 }, (_, i) =>
      lineFixture("LINE", `l${i}`, i === 0 ? null : `l${i - 1}`),
    );
    expect(branchOf(lineTree(deep), "l0")).toHaveLength(1000);
  });

  it("puts spoken text in quotation marks once", () => {
    expect(quoted("We’ll go.")).toBe("“We’ll go.”");
    expect(quoted("“We’ll go.”")).toBe("“We’ll go.”");
  });
});
