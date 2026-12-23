import { describe, expect, it } from "vitest";
import type { ConversationLineChange } from "@loreum/types";
import { applyLineChange, type TreeLine } from "./line-rules";

const NEW_ID = "newnewnewnewnewnewnewnew";
const OTHER_NEW_ID = "othernewothernewothernew";

const line = {
  parentId: null,
  sortOrder: 0,
  text: "",
  speakerId: null,
  direction: null,
  onlyIf: [],
  makesTrue: [],
  goesToId: null,
};

/**
 * greeting: "Who goes there?"
 *   friend: "A friend."
 *     welcome: "Then come in."
 *       inside: the ending "Let in"
 *   silence: "Say nothing."
 *     again: a jump back to the greeting
 */
const LINES: TreeLine[] = [
  { ...line, id: "greeting", kind: "LINE", text: "Who goes there?" },
  {
    ...line,
    id: "friend",
    kind: "REPLY",
    parentId: "greeting",
    text: "A friend.",
  },
  {
    ...line,
    id: "welcome",
    kind: "LINE",
    parentId: "friend",
    text: "Then come in.",
  },
  {
    ...line,
    id: "inside",
    kind: "ENDING",
    parentId: "welcome",
    text: "Let in",
  },
  {
    ...line,
    id: "silence",
    kind: "REPLY",
    parentId: "greeting",
    sortOrder: 1,
    text: "Say nothing.",
  },
  {
    ...line,
    id: "again",
    kind: "JUMP",
    parentId: "silence",
    goesToId: "greeting",
  },
];

const apply = (change: ConversationLineChange) =>
  applyLineChange(LINES, change);
const idsAfter = (change: ConversationLineChange) =>
  apply(change).map(({ id }) => id);

describe("changing a conversation's lines", () => {
  it("deletes everything under a deleted line", () => {
    expect(idsAfter({ deleteLineIds: ["friend"] })).toEqual([
      "greeting",
      "silence",
      "again",
    ]);
  });

  it("deletes the jumps to a deleted line", () => {
    const lines = applyLineChange(
      LINES.map((l) => (l.id === "again" ? { ...l, goesToId: "welcome" } : l)),
      { deleteLineIds: ["welcome"] },
    );

    expect(lines.map(({ id }) => id)).toEqual([
      "greeting",
      "friend",
      "silence",
    ]);
  });

  it("keeps a line moved out from under a line the same change deletes", () => {
    expect(
      idsAfter({
        lines: [{ id: "welcome", parentId: null }],
        deleteLineIds: ["friend"],
      }),
    ).toEqual(["greeting", "silence", "again", "welcome", "inside"]);
  });

  it("puts a new reply after the others", () => {
    const lines = apply({
      lines: [
        { id: NEW_ID, kind: "REPLY", parentId: "greeting", text: "Your king." },
      ],
    });

    expect(lines.at(-1)).toEqual({
      ...line,
      id: NEW_ID,
      kind: "REPLY",
      parentId: "greeting",
      sortOrder: 2,
      text: "Your king.",
    });
  });

  it("accepts new lines listed before the lines they follow", () => {
    expect(
      idsAfter({
        lines: [
          { id: OTHER_NEW_ID, kind: "ENDING", parentId: NEW_ID },
          { id: NEW_ID, kind: "REPLY", parentId: "greeting" },
        ],
      }).slice(-2),
    ).toEqual([NEW_ID, OTHER_NEW_ID]);
  });

  it.each<[string, ConversationLineChange, string]>([
    [
      "a reply as a first line",
      { lines: [{ id: NEW_ID, kind: "REPLY" }] },
      `A conversation starts with a LINE, so the REPLY "${NEW_ID}" needs a parentId.`,
    ],
    [
      "a line beside a line's replies",
      { lines: [{ id: NEW_ID, kind: "LINE", parentId: "greeting" }] },
      'The LINE "greeting" can be followed by replies, or by one LINE, ENDING, or JUMP.',
    ],
    [
      "a second line after a reply",
      { lines: [{ id: NEW_ID, kind: "LINE", parentId: "friend" }] },
      'The REPLY "friend" can be followed by one LINE, ENDING, or JUMP.',
    ],
    [
      "a reply to a reply",
      {
        lines: [{ id: NEW_ID, kind: "REPLY", parentId: "silence" }],
        deleteLineIds: ["again"],
      },
      'The REPLY "silence" can be followed by one LINE, ENDING, or JUMP.',
    ],
    [
      "a line after an ending",
      { lines: [{ id: NEW_ID, kind: "LINE", parentId: "inside" }] },
      'Nothing can follow the ENDING "inside".',
    ],
    [
      "a line after a jump",
      { lines: [{ id: NEW_ID, kind: "LINE", parentId: "again" }] },
      'Nothing can follow the JUMP "again".',
    ],
    [
      "a jump to a reply",
      { lines: [{ id: "again", goesToId: "friend" }] },
      'The JUMP "again" needs a goesToId that is a LINE of this conversation.',
    ],
    [
      "a jump that goes nowhere",
      { lines: [{ id: "again", goesToId: null }] },
      'The JUMP "again" needs a goesToId that is a LINE of this conversation.',
    ],
    [
      "a goesToId on a line",
      { lines: [{ id: "welcome", goesToId: "greeting" }] },
      'The LINE "welcome" can\'t have a goesToId; only a JUMP continues at another line.',
    ],
    [
      "text on a jump",
      { lines: [{ id: "again", text: "Again" }] },
      'The JUMP "again" can\'t have text.',
    ],
    [
      "a speaker on a reply",
      { lines: [{ id: "friend", speakerId: "mira" }] },
      'The REPLY "friend" can\'t have a speaker; only a LINE is spoken by a character.',
    ],
    [
      "a direction on an ending",
      { lines: [{ id: "inside", direction: "softly" }] },
      'The ENDING "inside" can\'t have a direction; nobody says it.',
    ],
    [
      "a line moved under a line that follows it",
      { lines: [{ id: "greeting", parentId: "welcome" }] },
      "can't come under a line that follows it.",
    ],
    [
      "a line that follows one in another conversation",
      { lines: [{ id: NEW_ID, kind: "LINE", parentId: "elsewhere" }] },
      `The line "${NEW_ID}" follows "elsewhere", which is not in this conversation.`,
    ],
    [
      "another kind for an existing line",
      { lines: [{ id: "friend", kind: "LINE" }] },
      'The line "friend" is a REPLY and keeps its kind.',
    ],
    [
      "a new line with a badly formed id",
      { lines: [{ id: "line_1", kind: "LINE" }] },
      '"line_1" can\'t be the id of a new line: use 20 to 32 lower-case letters and digits.',
    ],
  ])("refuses %s", (_what, change, message) => {
    expect(() => apply(change)).toThrow(message);
  });

  it("refuses a 1,001st line", () => {
    const full = Array.from({ length: 1000 }, (_, n) => ({
      ...line,
      id: `line${n}`,
      kind: "LINE" as const,
      sortOrder: n,
    }));

    expect(() =>
      applyLineChange(full, { lines: [{ id: NEW_ID, kind: "LINE" }] }),
    ).toThrow("A conversation holds at most 1,000 lines.");
  });
});
