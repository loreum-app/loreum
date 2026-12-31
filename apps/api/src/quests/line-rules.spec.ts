import { describe, expect, it } from "vitest";
import {
  applyLineChange,
  openLineIn,
  takesOutcomes,
  type LineChange,
  type TreeLine,
} from "./line-rules";

const NEW_ID = "newnewnewnewnewnewnewnew";
const OTHER_NEW_ID = "othernewothernewothernew";

const line = {
  parentId: null,
  sortOrder: 0,
  text: "",
  speakerId: null,
  direction: null,
  conditions: [],
  outcomes: [],
  goesToId: null,
  difficulty: null,
  outcome: null,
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

const apply = (change: LineChange) => applyLineChange(LINES, change);
const idsAfter = (change: LineChange) => apply(change).map(({ id }) => id);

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

  it("puts a check between a reply and its answer", () => {
    const lines = apply({
      lines: [
        {
          id: NEW_ID,
          kind: "CHECK",
          parentId: "friend",
          text: "Persuasion",
          difficulty: " 14 ",
        },
        { id: "welcome", parentId: NEW_ID, outcome: "PASS" },
      ],
    });

    expect(lines.filter(({ id }) => id === NEW_ID || id === "welcome")).toEqual(
      [
        {
          ...line,
          id: NEW_ID,
          kind: "CHECK",
          parentId: "friend",
          sortOrder: 0,
          text: "Persuasion",
          difficulty: "14",
        },
        {
          ...line,
          id: "welcome",
          kind: "LINE",
          parentId: NEW_ID,
          text: "Then come in.",
          outcome: "PASS",
        },
      ],
    );
  });

  it("forgets the outcome of a line that is moved away from its check", () => {
    const checked = apply({
      lines: [
        { id: NEW_ID, kind: "CHECK", parentId: "friend" },
        { id: "welcome", parentId: NEW_ID, outcome: "PASS" },
      ],
    });
    const lines = applyLineChange(checked, {
      lines: [{ id: "welcome", parentId: "friend" }],
      deleteLineIds: [NEW_ID],
    });

    expect(lines.find(({ id }) => id === "welcome")).toMatchObject({
      parentId: "friend",
      outcome: null,
    });
  });

  it("moves the opening line into a section, and lets jumps go to the section", () => {
    const lines = apply({
      lines: [
        { id: NEW_ID, kind: "SECTION", text: "At the gate" },
        { id: "greeting", parentId: NEW_ID },
        { id: "again", goesToId: NEW_ID },
      ],
    });

    expect(lines[0]).toMatchObject({ id: NEW_ID, kind: "SECTION" });
    expect(lines[1]).toMatchObject({ id: "greeting", parentId: NEW_ID });
    expect(lines.find(({ id }) => id === "again")?.goesToId).toBe(NEW_ID);
  });

  it.each<[string, LineChange, string]>([
    [
      "a reply as a first line",
      { lines: [{ id: NEW_ID, kind: "REPLY" }] },
      `A conversation starts with a LINE or a SECTION, so the REPLY "${NEW_ID}" needs a parentId.`,
    ],
    [
      "a line beside a line's replies",
      { lines: [{ id: NEW_ID, kind: "LINE", parentId: "greeting" }] },
      'The LINE "greeting" can be followed by replies, or by one LINE, ENDING, JUMP, or CHECK.',
    ],
    [
      "a second line after a reply",
      { lines: [{ id: NEW_ID, kind: "LINE", parentId: "friend" }] },
      'The REPLY "friend" can be followed by one LINE, ENDING, JUMP, or CHECK.',
    ],
    [
      "a reply to a reply",
      {
        lines: [{ id: NEW_ID, kind: "REPLY", parentId: "silence" }],
        deleteLineIds: ["again"],
      },
      'The REPLY "silence" can be followed by one LINE, ENDING, JUMP, or CHECK.',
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
      'The JUMP "again" needs a goesToId that is a LINE or SECTION of this conversation.',
    ],
    [
      "a jump that goes nowhere",
      { lines: [{ id: "again", goesToId: null }] },
      'The JUMP "again" needs a goesToId that is a LINE or SECTION of this conversation.',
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
      "a line after a check that doesn't say which outcome it follows",
      {
        lines: [
          { id: NEW_ID, kind: "CHECK", parentId: "friend" },
          { id: "welcome", parentId: NEW_ID },
        ],
      },
      'The LINE "welcome" follows a CHECK, so it needs an outcome.',
    ],
    [
      "two lines for one outcome",
      {
        lines: [
          { id: NEW_ID, kind: "CHECK", parentId: "friend" },
          { id: "welcome", parentId: NEW_ID, outcome: "PASS" },
          {
            id: OTHER_NEW_ID,
            kind: "LINE",
            parentId: NEW_ID,
            outcome: "PASS",
          },
        ],
      },
      `The CHECK "${NEW_ID}" can be followed by one LINE, ENDING, JUMP, or CHECK for a pass, and one for a fail.`,
    ],
    [
      "an outcome on a line that follows no check",
      { lines: [{ id: "welcome", outcome: "PASS" }] },
      'The LINE "welcome" can\'t have an outcome; only a line that follows a CHECK does.',
    ],
    [
      "a difficulty on a reply",
      { lines: [{ id: "friend", difficulty: "13" }] },
      'The REPLY "friend" can\'t have a difficulty; only a CHECK does.',
    ],
    [
      "a section under a line",
      { lines: [{ id: NEW_ID, kind: "SECTION", parentId: "inside" }] },
      `The SECTION "${NEW_ID}" only has a name, so it can't have a parentId or conditions.`,
    ],
    [
      "a reply right under a section",
      {
        lines: [
          { id: NEW_ID, kind: "SECTION" },
          { id: OTHER_NEW_ID, kind: "REPLY", parentId: NEW_ID },
        ],
      },
      `The SECTION "${NEW_ID}" can only be followed by a LINE, or by several that are alternatives.`,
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

describe("adding outcomes from a quest's card", () => {
  const first: TreeLine = { ...line, id: "first", kind: "LINE" };
  const outcome = (name: string): TreeLine[] => [
    { ...line, id: `${name}-reply`, kind: "REPLY", parentId: "first" },
    { ...line, id: name, kind: "ENDING", parentId: `${name}-reply` },
  ];

  it.each<[string, TreeLine[], boolean]>([
    ["an empty conversation", [], true],
    [
      "one line whose replies each lead to an ending",
      [first, ...outcome("agrees"), ...outcome("refuses")],
      true,
    ],
    ["one line that nothing follows", [first], false],
    ["a reply that leads nowhere", [first, outcome("agrees")[0]!], false],
    ["a reply that is answered first", LINES, false],
    [
      "several first lines",
      [first, ...outcome("agrees"), { ...first, id: "second", sortOrder: 1 }],
      false,
    ],
    [
      "a line that ends by itself",
      [first, { ...line, id: "end", kind: "ENDING", parentId: "first" }],
      false,
    ],
  ])("decides whether %s takes one", (_, lines, takes) => {
    expect(takesOutcomes(lines)).toBe(takes);
  });

  it("finds the first reply that nothing follows, before a line that ends a branch", () => {
    const quiet: TreeLine[] = [
      { ...line, id: "first", kind: "LINE" },
      { ...line, id: "ask", kind: "REPLY", parentId: "first" },
      { ...line, id: "answer", kind: "LINE", parentId: "ask" },
    ];
    const leave: TreeLine = {
      ...line,
      id: "leave",
      kind: "REPLY",
      parentId: "first",
      sortOrder: 1,
    };
    expect(openLineIn(quiet)).toBe("answer");
    expect(openLineIn([...quiet, leave])).toBe("leave");
    expect(openLineIn(LINES)).toBeNull();
  });
});
