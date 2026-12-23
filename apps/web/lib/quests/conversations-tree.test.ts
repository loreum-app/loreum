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
  kindsAllowedAfter,
  kindsInPlaceOf,
  likelySpeaker,
  lineTree,
  moveLineChange,
  newLineId,
  quoted,
  speakersIn,
  stepAfter,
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
) => applyLineChange(lines, change, (id) => people.get(id) ?? null);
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
    const rules = (id: string | null) => kindsAllowedAfter(lineTree(lines), id);
    expect(rules(null)).toEqual(["LINE"]);
    expect(rules("relay")).toEqual(["REPLY", "LINE"]);
    expect(rules("last")).toEqual(["REPLY", "LINE", "ENDING", "JUMP"]);
    expect(rules("half")).toEqual(["LINE"]);
    expect(rules("open-reply")).toEqual(["LINE", "ENDING", "JUMP"]);
    expect(rules("ask")).toEqual(["LINE"]);
    expect(rules("takes")).toEqual([]);
    expect(rules("back")).toEqual([]);
  });

  it("lets an empty new line become what its place allows", () => {
    const kinds = (lines: ConversationLine[], id: string) => {
      const result = lineTree(lines);
      return kindsInPlaceOf(result, result.byId.get(id)!);
    };
    const only = [
      lineFixture("LINE", "a", null, "Hello"),
      lineFixture("REPLY", "new", "a"),
    ];
    expect(kinds(only, "new")).toEqual(["REPLY", "LINE", "ENDING", "JUMP"]);
    expect(kinds(FENN_LINES, "go")).toEqual(["REPLY"]);
    expect(kinds(FENN_LINES, "sable-line")).toEqual(["LINE"]);
    expect(kinds(FENN_LINES, "relay")).toEqual(["LINE"]);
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

describe("where typing goes next", () => {
  it("goes to what already follows a line", () => {
    expect(stepAfter(tree, "relay")).toEqual({ kind: "go", lineId: "ask" });
    expect(stepAfter(tree, "ask")).toEqual({
      kind: "go",
      lineId: "sable-line",
    });
  });

  it("starts a reply after a line and an answer after a reply", () => {
    const lines = [
      lineFixture("LINE", "a", null, "Hello"),
      lineFixture("LINE", "b", null, "Hi", { sortOrder: 1 }),
      lineFixture("REPLY", "r", "b", "Hm"),
    ];
    expect(stepAfter(lineTree(lines), "a")).toEqual({
      kind: "add",
      line: "REPLY",
      place: { parentId: "a" },
    });
    expect(stepAfter(lineTree(lines), "r")).toEqual({
      kind: "add",
      line: "LINE",
      place: { parentId: "r" },
    });
  });

  it("goes from an ending to the next reply, and starts one after the last", () => {
    expect(stepAfter(tree, "takes")).toEqual({ kind: "go", lineId: "refuse" });
    expect(stepAfter(tree, "walks")).toEqual({
      kind: "add",
      line: "REPLY",
      place: { parentId: "relay", afterId: "refuse" },
    });
  });

  it("starts another reply beside the one a line belongs to", () => {
    expect(anotherReply(tree, "dock")).toEqual({
      kind: "add",
      line: "REPLY",
      place: { parentId: "relay", afterId: "go" },
    });
    expect(anotherReply(tree, "relay")).toEqual({
      kind: "add",
      line: "REPLY",
      place: { parentId: "relay" },
    });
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
    expect(deletion.under).toEqual({ LINE: 1, REPLY: 0, ENDING: 1, JUMP: 0 });
    expect(deletion.jumpsHere).toBe(1);
  });

  it("doesn't count a jump inside the branch as one from elsewhere", () => {
    expect(deletionOf(tree, "relay").jumpsHere).toBe(0);
  });

  it("names the counts in a sentence", () => {
    expect(countLines({ LINE: 2, REPLY: 1, ENDING: 1, JUMP: 0 })).toBe(
      "1 reply, 2 lines, and 1 ending",
    );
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
