import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  choosePlayOption,
  playOptions,
  playScript,
  startPlay,
  type PlayLine,
  type PlayNode,
  type PlayPath,
} from "./quest-play";
import type { FactCondition, FactOutcome, FactRef } from "./story-facts";
import {
  checkStory,
  STORY_CHECK_LIMITS,
  type CheckedConversation,
  type CheckedQuest,
  type CheckedStory,
  type StoryCheck,
  type StoryFinding,
} from "./story-check";

const key: FactRef = {
  id: "key",
  name: "Has the vault key",
  type: "BOOLEAN",
  startValue: false,
};
const approval: FactRef = {
  id: "approval",
  name: "Approval",
  type: "NUMBER",
  startValue: 0,
};
const faction: FactRef = {
  id: "faction",
  name: "Faction",
  type: "TEXT",
  startValue: "",
};

const needs = (value = true): FactCondition => ({
  fact: key,
  operator: "EQUALS",
  value,
});
const sets = (value = true): FactOutcome => ({
  fact: key,
  operator: "SET",
  value,
});

const line = (
  id: string,
  parentId: string | null,
  fields: Partial<PlayLine> = {},
): PlayLine => ({
  id,
  parentId,
  sortOrder: 0,
  kind: "LINE",
  text: id,
  conditions: [],
  outcomes: [],
  goesToId: null,
  outcome: null,
  ...fields,
});
const reply = (id: string, under: string, fields: Partial<PlayLine> = {}) =>
  line(id, under, { kind: "REPLY", ...fields });
const ending = (id: string, under: string, fields: Partial<PlayLine> = {}) =>
  line(id, under, { kind: "ENDING", ...fields });
const jump = (id: string, under: string, goesToId: string) =>
  line(id, under, { kind: "JUMP", text: "", goesToId });

const talk = (id: string, ...lines: PlayLine[]): CheckedConversation => ({
  id,
  name: `Talk ${id}`,
  lines,
});

let across = 0;
const card = (
  id: string,
  kind: PlayNode["kind"],
  fields: Partial<PlayNode> = {},
): PlayNode => ({
  id,
  kind,
  title: kind === "CONVERSATION" ? "" : id,
  x: across++,
  y: 0,
  conversation: null,
  outcomes: [],
  ...fields,
});
const path = (
  fromNodeId: string,
  toNodeId: string | null,
  fields: Partial<PlayPath> = {},
): PlayPath => ({
  id: `${fromNodeId}-${toNodeId}`,
  fromNodeId,
  toNodeId,
  label: "",
  conditions: [],
  outcomes: [],
  sortOrder: 0,
  endingLineId: null,
  ...fields,
});
const quest = (
  id: string,
  nodes: PlayNode[],
  paths: PlayPath[],
): CheckedQuest => ({ id, name: `Quest ${id}`, nodes, paths });

const story = (fields: Partial<CheckedStory>): CheckedStory => ({
  quests: [],
  conversations: [],
  complete: true,
  ...fields,
});

function check(
  checked: CheckedStory,
  limits: Parameters<typeof checkStory>[1] = STORY_CHECK_LIMITS,
): StoryCheck {
  const run = checkStory(checked, limits);
  for (;;) {
    const next = run.next();
    if (next.done) return next.value;
  }
}
const found = (fields: Partial<CheckedStory>) => check(story(fields)).findings;

const atLine = (conversationId: string, lineId: string | null) =>
  ({ kind: "line", conversationId, lineId }) as const;
const atCard = (questId: string, nodeId: string) =>
  ({ kind: "card", questId, nodeId }) as const;

describe("a story without problems", () => {
  it("has no findings", () => {
    const findings = found({
      quests: [
        quest(
          "q",
          [
            card("start", "STEP"),
            card("ask", "CONVERSATION", { conversation: { id: "c" } }),
            card("vault", "CHOICE"),
            card("rich", "ENDING"),
            card("poor", "ENDING"),
          ],
          [
            path("start", "ask"),
            path("ask", "vault", { endingLineId: "given" }),
            path("ask", "poor"),
            path("vault", "rich", { label: "Open", conditions: [needs()] }),
            path("vault", "poor", { label: "Leave", sortOrder: 1 }),
          ],
        ),
      ],
      conversations: [
        talk(
          "c",
          line("hello", null),
          reply("please", "hello"),
          ending("given", "please", { outcomes: [sets()] }),
          reply("weather", "hello", { sortOrder: 1 }),
          line("sunny", "weather"),
        ),
      ],
    });
    assert.deepEqual(findings, []);
  });
});

describe("places nobody can reach", () => {
  it("lists a card nothing leads to, without the cards that follow it", () => {
    const findings = found({
      quests: [
        quest(
          "q",
          [
            card("start", "STEP"),
            card("end", "ENDING"),
            card("lost", "STEP"),
            card("also lost", "STEP"),
          ],
          [
            path("start", "end"),
            path("lost", "also lost"),
            path("also lost", "lost"),
          ],
        ),
      ],
    });
    assert.deepEqual(findings, [
      {
        kind: "unreachable",
        certain: true,
        message:
          'Nothing leads to the step "lost", so the player never gets there.',
        place: atCard("q", "lost"),
      },
    ]);
  });

  it("lists a card that follows only when a conversation stops, which it never does", () => {
    const findings = found({
      quests: [
        quest(
          "q",
          [
            card("ask", "CONVERSATION", { conversation: { id: "c" } }),
            card("won", "ENDING"),
            card("other", "ENDING"),
          ],
          [path("ask", "won", { endingLineId: "bye" }), path("ask", "other")],
        ),
      ],
      conversations: [talk("c", line("hello", null), ending("bye", "hello"))],
    });
    assert.deepEqual(
      findings.map((f) => [f.kind, f.place]),
      [["unreachable", atCard("q", "other")]],
    );
  });

  it("lists a section no jump leads to, and a line after one that always comes first", () => {
    const findings = found({
      conversations: [
        talk(
          "c",
          line("first", null),
          ending("end", "first"),
          line("second", null, { sortOrder: 1 }),
          line("Aside", null, { kind: "SECTION", sortOrder: 2 }),
          line("hidden", "Aside"),
        ),
      ],
    });
    assert.deepEqual(
      findings.map((f) => f.message),
      [
        'Nobody ever reaches the line "second", because the line "first" always comes first.',
        'Nothing leads to the section "Aside", so the player never gets there.',
      ],
    );
  });

  it("blames no other line for lines that only follow a check, under one that isn't a check", () => {
    const findings = found({
      conversations: [
        talk(
          "c",
          line("hello", null),
          line("won", "hello", { outcome: "PASS" }),
          line("lost", "hello", { sortOrder: 1, outcome: "FAIL" }),
          line("so", "hello", { sortOrder: 2 }),
          ending("bye", "so"),
          line("lost again", "hello", { sortOrder: 3, outcome: "FAIL" }),
        ),
      ],
    });
    assert.deepEqual(
      findings.map((f) => f.message),
      ["won", "lost", "lost again"].map(
        (name) =>
          `Nothing leads to the line "${name}", so the player never gets there.`,
      ),
    );
  });

  it("blames only a line that follows the same outcome of a check", () => {
    const findings = found({
      conversations: [
        talk(
          "c",
          line("roll", null, { kind: "CHECK" }),
          line("won", "roll", { outcome: "PASS" }),
          ending("bye", "won"),
          line("lost", "roll", { sortOrder: 1, outcome: "FAIL" }),
          ending("bye then", "lost"),
          line("lost too", "roll", { sortOrder: 2, outcome: "FAIL" }),
          line("either", "roll", { sortOrder: 3 }),
        ),
      ],
    });
    assert.deepEqual(
      findings.map((f) => f.message),
      [
        'Nobody ever reaches the line "lost too", because the line "lost" always comes first.',
        'Nobody ever reaches the line "either", because a line before it always comes first.',
      ],
    );
  });
});

describe("lines that others always come before", () => {
  const likes = (value: number, operator = "AT_LEAST"): FactCondition => ({
    fact: approval,
    operator: operator as "AT_LEAST" | "LESS_THAN",
    value,
  });
  const adds: FactOutcome = { fact: approval, operator: "ADD", value: 1 };
  /** In a quest that needs an ending. "never" has none, and goes round. */
  const saying = (...lines: PlayLine[]) =>
    found({
      quests: [
        quest(
          "q",
          [
            card("ask", "CONVERSATION", { conversation: { id: "c" } }),
            card("done", "ENDING"),
          ],
          [path("ask", "done", { endingLineId: "bye" })],
        ),
      ],
      conversations: [
        talk(
          "c",
          line("hello", null, { outcomes: [adds] }),
          ...lines,
          line("never", "hello", {
            sortOrder: 5,
            conditions: [likes(10)],
          }),
        ),
      ],
    });

  it("are unreachable, and no dead end, when an easier condition comes first", () => {
    assert.deepEqual(
      saying(
        line("friend", "hello", { conditions: [likes(5)] }),
        ending("bye", "friend"),
        line("stranger", "hello", { sortOrder: 6 }),
        jump("again", "stranger", "hello"),
      ),
      [
        {
          kind: "unreachable",
          certain: true,
          message:
            'Nobody ever reaches the line "never", because a line before it always comes first.',
          place: atLine("c", "never"),
        },
      ],
    );
  });

  it("are unreachable when the lines before them cover every value between them", () => {
    assert.deepEqual(
      saying(
        line("cold", "hello", { conditions: [likes(12, "LESS_THAN")] }),
        ending("bye", "cold"),
        line("warm", "hello", { sortOrder: 1, conditions: [likes(12)] }),
        jump("again", "warm", "hello"),
      ).map((f) => [f.kind, f.certain, f.place]),
      [["unreachable", true, atLine("c", "never")]],
    );
  });

  it("can still be reached when the lines before them leave a gap", () => {
    assert.deepEqual(
      saying(
        line("cold", "hello", { conditions: [likes(9, "LESS_THAN")] }),
        ending("bye", "cold"),
        line("warm", "hello", { sortOrder: 1, conditions: [likes(12)] }),
        jump("again", "warm", "hello"),
      )
        .filter((f) => f.kind !== "stuck")
        .map((f) => [f.kind, f.certain, f.place]),
      [["dead-end", true, atLine("c", "never")]],
    );
  });
});

describe("conditions that can never hold", () => {
  const vault = (
    condition: FactCondition,
    ...outcomes: FactOutcome[]
  ): Partial<CheckedStory> => ({
    conversations: [
      talk(
        "c",
        line("hello", null, { outcomes }),
        reply("open", "hello", { conditions: [condition] }),
        ending("in", "open"),
        reply("leave", "hello", { sortOrder: 1 }),
        ending("out", "leave"),
      ),
    ],
  });

  it("names the value that nothing sets", () => {
    const wants: FactCondition = {
      fact: faction,
      operator: "EQUALS",
      value: "Guild",
    };
    assert.deepEqual(
      found(vault(wants, { fact: faction, operator: "SET", value: "Crown" })),
      [
        {
          kind: "never-true",
          certain: true,
          message: `The reply "open" needs "Faction is 'Guild'", and nothing in the story makes that true.`,
          place: atLine("c", "open"),
        },
      ],
    );
  });

  it("counts a number as reaching any height once something adds to it", () => {
    const high: FactCondition = {
      fact: approval,
      operator: "AT_LEAST",
      value: 50,
    };
    const low: FactCondition = {
      fact: approval,
      operator: "LESS_THAN",
      value: 0,
    };
    const add: FactOutcome = { fact: approval, operator: "ADD", value: 1 };
    assert.deepEqual(found(vault(high, add)), []);
    assert.deepEqual(
      found(vault(low, add)).map((f) => f.kind),
      ["never-true"],
    );
    assert.deepEqual(
      found(vault(high, { ...add, operator: "SET", value: 49 })).map(
        (f) => f.kind,
      ),
      ["never-true"],
    );
  });

  it("finds conditions that contradict each other", () => {
    const between = (operator: FactCondition["operator"], value: number) => ({
      fact: approval,
      operator,
      value,
    });
    const story = vault(needs(), {
      fact: approval,
      operator: "ADD",
      value: 1,
    });
    const [conversation] = story.conversations!;
    const lines = conversation!.lines.map((l) =>
      l.id === "open"
        ? {
            ...l,
            conditions: [between("MORE_THAN", 5), between("LESS_THAN", 3)],
          }
        : l,
    );
    assert.deepEqual(
      found({ conversations: [{ ...conversation!, lines }] }).map(
        (f) => f.message,
      ),
      [
        'The reply "open" needs "Approval is more than 5" and "Approval is less than 3", which can\'t hold together.',
      ],
    );
  });

  it("does not count an outcome in a place nobody reaches", () => {
    const findings = found({
      conversations: [
        talk(
          "c",
          line("hello", null),
          reply("open", "hello", { conditions: [needs()] }),
          ending("in", "open"),
          reply("leave", "hello", { sortOrder: 1 }),
          ending("out", "leave"),
          line("Aside", null, { kind: "SECTION", sortOrder: 1 }),
          line("take the key", "Aside", { outcomes: [sets()] }),
        ),
      ],
    });
    assert.deepEqual(
      findings.map((f) => [f.kind, f.place]),
      [
        ["unreachable", atLine("c", "Aside")],
        ["never-true", atLine("c", "open")],
      ],
    );
  });

  it("accepts a fact set in another quest or conversation, whatever their order", () => {
    assert.deepEqual(
      found({
        conversations: [
          ...vault(needs()).conversations!,
          talk(
            "d",
            line("thanks", null, { outcomes: [sets()] }),
            ending("bye", "thanks"),
          ),
        ],
      }),
      [],
    );
  });

  it("leaves a fact that nothing in the story changes to the game", () => {
    assert.deepEqual(found(vault(needs())), [
      {
        kind: "never-changed",
        certain: false,
        message:
          'Conditions check "Has the vault key", but nothing in the story changes it. That is fine when the game decides it.',
        place: { kind: "fact", factId: "key", name: "Has the vault key" },
      },
    ]);
  });
});

describe("places where play stops", () => {
  it("lists steps, choices, and options that lead nowhere", () => {
    const findings = found({
      quests: [
        quest(
          "q",
          [
            card("pick", "CHOICE"),
            card("last", "STEP"),
            card("which", "CHOICE"),
          ],
          [
            path("pick", "last", { label: "A" }),
            path("pick", "which", { label: "B", sortOrder: 1 }),
            path("pick", null, { label: "C", sortOrder: 2 }),
          ],
        ),
      ],
    });
    assert.deepEqual(
      findings.map((f) => [f.kind, f.certain, f.message]),
      [
        ["dead-end", true, 'The option "C" leads nowhere.'],
        [
          "dead-end",
          true,
          'Nothing follows the step "last", and it isn\'t an ending.',
        ],
        ["dead-end", true, 'The choice "which" has no options.'],
      ],
    );
  });

  it("lists the ways out of a conversation that the quest doesn't connect", () => {
    const conversation = talk(
      "c",
      line("hello", null),
      reply("fight", "hello"),
      ending("won", "fight"),
      reply("go", "hello", { sortOrder: 1 }),
    );
    const ask = card("ask", "CONVERSATION", { conversation: { id: "c" } });
    const after = card("after", "ENDING");
    assert.deepEqual(
      found({
        quests: [
          quest(
            "q",
            [ask, after],
            [path("ask", after.id, { endingLineId: "other" })],
          ),
        ],
        conversations: [conversation],
      }).map((f) => f.message),
      [
        'The quest doesn\'t say what follows when the conversation "Talk c" ends with "won".',
        'Nothing follows the reply "go", and the quest "Quest q" doesn\'t say where to go from there.',
      ],
    );
    assert.deepEqual(
      found({
        quests: [quest("q", [ask, after], [path("ask", after.id)])],
        conversations: [conversation],
      }),
      [],
    );
  });

  it("calls a conversation that just stops a possible problem when no quest uses it", () => {
    assert.deepEqual(
      found({ conversations: [talk("c", line("hello", null))] }),
      [
        {
          kind: "dead-end",
          certain: false,
          message: 'Nothing follows the line "hello", and it isn\'t an ending.',
          place: atLine("c", "hello"),
        },
      ],
    );
  });

  it("lists replies that can all be closed, unless together they cover every case", () => {
    const withReplies = (...conditions: FactCondition[]) =>
      found({
        conversations: [
          talk(
            "c",
            line("hello", null),
            ...conditions.flatMap((condition, i) => [
              reply(`r${i}`, "hello", {
                sortOrder: i,
                conditions: [condition],
              }),
              ending(`e${i}`, `r${i}`),
            ]),
          ),
          talk(
            "d",
            line("take it", null, { outcomes: [sets()] }),
            ending("bye", "take it"),
          ),
        ],
      });
    assert.deepEqual(withReplies(needs(), needs(false)), []);
    assert.deepEqual(withReplies(needs()), [
      {
        kind: "stuck",
        certain: false,
        message:
          'Every reply after the line "hello" has a condition, so the player may find none of them open.',
        place: atLine("c", "hello"),
      },
    ]);
  });

  it("does not list a condition that the lines before it always make true", () => {
    assert.deepEqual(
      found({
        conversations: [
          talk(
            "c",
            line("take it", null, { outcomes: [sets()] }),
            line("you have it", "take it", { conditions: [needs()] }),
            ending("bye", "you have it"),
          ),
        ],
      }),
      [],
    );
  });
});

describe("loops with no way out", () => {
  it("lists a conversation that always returns to the same replies", () => {
    const conversation = talk(
      "c",
      line("hello", null),
      reply("who", "hello"),
      line("a friend", "who"),
      reply("why", "hello", { sortOrder: 1 }),
      jump("again", "why", "hello"),
    );
    const ask = card("ask", "CONVERSATION", { conversation: { id: "c" } });
    const end = card("end", "ENDING");
    const inQuest = (...paths: PlayPath[]) =>
      found({
        quests: [quest("q", [ask, end], paths)],
        conversations: [conversation],
      });
    assert.deepEqual(inQuest(path("ask", "end")), []);
    assert.deepEqual(
      inQuest(path("ask", null)).map((f) => [f.kind, f.certain, f.place]),
      [
        ["unreachable", true, atCard("q", "end")],
        ["loop", true, atLine("c", "hello")],
      ],
    );
  });

  it("lists cards that lead back to each other once", () => {
    const findings = found({
      quests: [
        quest(
          "q",
          [card("start", "STEP"), card("a", "STEP"), card("b", "CHOICE")],
          [
            path("start", "a"),
            path("a", "b"),
            path("b", "a", { label: "Again" }),
          ],
        ),
      ],
    });
    assert.deepEqual(findings, [
      {
        kind: "loop",
        certain: true,
        message:
          'From the step "a", the quest goes round for ever and never reaches an ending.',
        place: atCard("q", "a"),
      },
    ]);
  });

  it("does not list a loop that a later value opens", () => {
    assert.deepEqual(
      found({
        conversations: [
          talk(
            "c",
            line("Clock", null, { kind: "SECTION" }),
            line("ding", "Clock", {
              conditions: [{ fact: approval, operator: "AT_LEAST", value: 3 }],
            }),
            ending("done", "ding"),
            line("tick", "Clock", {
              sortOrder: 1,
              outcomes: [{ fact: approval, operator: "ADD", value: 1 }],
            }),
            jump("again", "tick", "Clock"),
          ),
        ],
      }),
      [],
    );
  });
});

describe("facts", () => {
  it("lists a fact that is changed and never checked", () => {
    assert.deepEqual(
      found({
        conversations: [
          talk(
            "c",
            line("hello", null, { outcomes: [sets()] }),
            ending("bye", "hello"),
          ),
        ],
      }),
      [
        {
          kind: "never-checked",
          certain: false,
          message:
            'The story changes "Has the vault key", but no condition checks it. That is fine when the game uses it.',
          place: { kind: "fact", factId: "key", name: "Has the vault key" },
        },
      ],
    );
  });
});

describe("a check that is cut short", () => {
  const large = story({
    quests: [
      quest(
        "q",
        [card("stop", "STEP"), card("lost", "STEP"), card("x", "STEP")],
        [path("lost", "x"), path("x", "lost")],
      ),
    ],
    conversations: Array.from({ length: 50 }, (_, i) =>
      talk(`c${i}`, line("hello", null, { outcomes: [sets()] })),
    ),
  });

  it("says so, and lists only what doesn't depend on the rest of the story", () => {
    const result = check(large, { ...STORY_CHECK_LIMITS, steps: 10 });
    assert.equal(result.cutShort, "story");
    assert.deepEqual(
      new Set(result.findings.map((f) => f.kind)),
      new Set(["dead-end"]),
    );
  });

  it("stops when it would have to keep too much in memory", () => {
    // The player can go back to the replies of either room from the shared
    // lines, so each of those is kept once for each room.
    const twoRooms = story({
      conversations: [
        talk(
          "c",
          line("hello", null),
          ...["left", "right"].flatMap((room) => [
            reply(room, "hello"),
            line(`${room} room`, room),
            reply(`${room} on`, `${room} room`),
            jump(`${room} jump`, `${room} on`, "shared"),
          ]),
          line("shared", null, { kind: "SECTION" }),
          ...Array.from({ length: 20 }, (_, i) =>
            line(`shared ${i + 1}`, i === 0 ? "shared" : `shared ${i}`),
          ),
        ),
      ],
    });
    assert.equal(check(twoRooms).cutShort, null);

    const result = check(twoRooms, { ...STORY_CHECK_LIMITS, states: 70 });
    assert.equal(result.cutShort, "story");
  });

  it("lists as many problems as it may, certain ones first", () => {
    const result = check(large, { ...STORY_CHECK_LIMITS, findings: 1 });
    assert.equal(result.cutShort, "findings");
    assert.deepEqual(
      result.findings.map((f) => f.certain),
      [true],
    );
  });

  it("treats a story that wasn't read in full the same way", () => {
    const result = check({ ...large, complete: false });
    assert.equal(result.cutShort, "story");
    assert.deepEqual(
      new Set(result.findings.map((f) => f.kind)),
      new Set(["dead-end"]),
    );
  });
});

describe("conditions the game decides", () => {
  const persuasion: FactRef = {
    id: "persuasion",
    name: "Persuasion",
    type: "NUMBER",
    startValue: 0,
  };
  const persuades = (value = 14): FactCondition => ({
    fact: persuasion,
    operator: "AT_LEAST",
    value,
  });
  /** What the check says besides that nothing changes the fact. */
  const problems = (fields: Partial<CheckedStory>) =>
    found(fields)
      .filter((f) => f.kind !== "never-changed")
      .map((f) => [f.kind, f.certain, f.place]);

  it("does not call what follows when such a condition fails unreachable", () => {
    assert.deepEqual(
      problems({
        conversations: [
          talk(
            "c",
            line("Let me through.", null),
            line("You talk your way in", "Let me through.", {
              conditions: [persuades()],
            }),
            ending("in", "You talk your way in"),
            line("The guard blocks you", "Let me through.", { sortOrder: 1 }),
            ending("out", "The guard blocks you"),
          ),
        ],
      }),
      [],
    );
  });

  it("lists replies that all have one as possibly stuck, however many there are", () => {
    const asks = (...conditions: FactCondition[]) =>
      problems({
        conversations: [
          talk(
            "c",
            line("hello", null),
            ...conditions.flatMap((condition, i) => [
              reply(`r${i}`, "hello", {
                sortOrder: i,
                conditions: [condition],
              }),
              ending(`e${i}`, `r${i}`),
            ]),
          ),
        ],
      });
    const stuck = [["stuck", false, atLine("c", "hello")]];
    assert.deepEqual(asks(persuades(), persuades(18)), stuck);
    assert.deepEqual(
      asks(
        ...Array.from({ length: 16 }, (_, i) => ({
          ...needs(),
          fact: { ...key, id: `key${i}`, name: `Key ${i}` },
        })),
      ),
      stuck,
    );
    assert.deepEqual(
      asks(persuades(), { ...persuades(), operator: "LESS_THAN" }),
      [],
    );
  });

  it("lists an ending of play that depends on one as possible", () => {
    assert.deepEqual(
      problems({
        quests: [
          quest(
            "q",
            [
              card("gate", "CHOICE"),
              card("inside", "STEP"),
              card("outside", "STEP"),
            ],
            [
              path("gate", "inside", {
                label: "Talk",
                conditions: [persuades()],
              }),
              path("gate", "outside", { label: "Leave", sortOrder: 1 }),
            ],
          ),
        ],
      }),
      [
        ["dead-end", true, atCard("q", "outside")],
        ["dead-end", false, atCard("q", "inside")],
      ],
    );
  });

  it("does not call a loop certain when one could open the way out or is needed to get in", () => {
    const wayOut = talk(
      "c",
      line("again", null),
      ending("out", "again", { conditions: [persuades()] }),
      { ...jump("back", "again", "again"), sortOrder: 1 },
    );
    const wayIn = talk(
      "d",
      line("in", null, { conditions: [persuades()] }),
      jump("round", "in", "in"),
      line("not in", null, { sortOrder: 1 }),
      ending("bye", "not in"),
    );
    const uses = (id: string, endingLineId: string) =>
      quest(
        `q${id}`,
        [
          card(`${id}-talk`, "CONVERSATION", { conversation: { id } }),
          card(`${id}-end`, "ENDING"),
        ],
        [path(`${id}-talk`, `${id}-end`, { endingLineId })],
      );
    assert.deepEqual(
      problems({
        quests: [uses("c", "out"), uses("d", "bye")],
        conversations: [wayOut, wayIn],
      }),
      [["loop", false, atLine("d", "in")]],
    );
  });

  it("calls a loop certain only when a card it holds up is", () => {
    const round = talk(
      "c",
      line("hello", null),
      jump("again", "hello", "hello"),
    );
    const asked = (...gate: FactCondition[]) =>
      problems({
        quests: [
          quest(
            "q",
            [
              card("gate", "CHOICE"),
              card("ask", "CONVERSATION", { conversation: { id: "c" } }),
              card("done", "ENDING"),
            ],
            [
              path("gate", "ask", { label: "Persuade", conditions: gate }),
              path("gate", "done", { label: "Leave", sortOrder: 1 }),
            ],
          ),
        ],
        conversations: [round],
      });
    assert.deepEqual(asked(persuades()), [
      ["loop", false, atLine("c", "hello")],
    ]);
    assert.deepEqual(asked(), [["loop", true, atLine("c", "hello")]]);
  });

  it("calls a loop of replies certain only for a card that can't lead on otherwise", () => {
    const round = talk(
      "c",
      line("hello", null),
      reply("why", "hello"),
      jump("again", "why", "hello"),
    );
    const cards = [
      card("gate", "CHOICE"),
      card("free", "CONVERSATION", { conversation: { id: "c" } }),
      card("stuck", "CONVERSATION", { conversation: { id: "c" } }),
      card("done", "ENDING"),
    ];
    assert.deepEqual(
      problems({
        quests: [
          quest("q", cards, [
            path("gate", "free", { label: "Ask" }),
            path("free", "done"),
            path("gate", "stuck", {
              label: "Persuade",
              conditions: [persuades()],
              sortOrder: 1,
            }),
          ]),
        ],
        conversations: [round],
      }),
      [["loop", false, atLine("c", "hello")]],
    );
  });
});

describe("the largest worlds", () => {
  /** 60 conversations of 1,000 lines, each with 20 values of its own. */
  const enormous = (parentOf: (line: number) => number | null) =>
    story({
      conversations: Array.from({ length: 60 }, (_, c) =>
        talk(
          `c${c}`,
          ...Array.from({ length: 1000 }, (_, l) => {
            const parent = parentOf(l);
            const value = (n: number) => `${c} ${l} ${n}`;
            return line(
              `c${c}-${l}`,
              parent === null ? null : `c${c}-${parent}`,
              {
                sortOrder: l,
                conditions: Array.from({ length: 10 }, (_, n) => ({
                  fact: faction,
                  operator: "NOT_EQUALS" as const,
                  value: value(n),
                })),
                outcomes: Array.from({ length: 10 }, (_, n) => ({
                  fact: faction,
                  operator: "SET" as const,
                  value: value(n),
                })),
              },
            );
          }),
        ),
      ),
    });

  for (const [shape, parentOf] of [
    ["side by side", () => null],
    ["one after another", (l: number) => (l === 0 ? null : l - 1)],
  ] as const) {
    it(`give way often and stop in time, with lines ${shape}`, () => {
      const run = checkStory(enormous(parentOf));
      const began = performance.now();
      let longest = 0;
      for (let done: boolean | undefined = false; !done;) {
        const turn = performance.now();
        done = run.next().done;
        longest = Math.max(longest, performance.now() - turn);
      }
      // Generous, because the computer running this may be busy.
      assert.ok(longest < 1_000, `one turn took ${longest} ms`);
      assert.ok(performance.now() - began < 30_000);
    });
  }
});

// ── Against Try it ────────────────────────────────────────────────────────

/** Repeatable random numbers. */
function randomFrom(seed: number) {
  let state = seed;
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
  return {
    chance: (p: number) => next() < p,
    below: (n: number) => Math.floor(next() * n),
    pick: <T>(items: readonly T[]) => items[Math.floor(next() * items.length)]!,
  };
}
type Random = ReturnType<typeof randomFrom>;

/** Facts that no story below changes. */
const strength: FactRef = { ...approval, id: "strength", name: "Strength" };
const alive: FactRef = { ...key, id: "alive", name: "Alive", startValue: true };

function randomStory(random: Random): CheckedStory {
  const conditions = (): FactCondition[] => {
    if (random.chance(0.5)) return [];
    return [
      random.pick<FactCondition>([
        needs(),
        needs(false),
        { fact: approval, operator: "AT_LEAST", value: random.below(4) },
        { fact: approval, operator: "LESS_THAN", value: random.below(3) },
        { fact: approval, operator: "EQUALS", value: random.below(3) },
        { fact: faction, operator: "EQUALS", value: "Guild" },
        { fact: faction, operator: "NOT_EQUALS", value: "Guild" },
        { fact: strength, operator: "AT_LEAST", value: random.below(3) },
        { fact: strength, operator: "LESS_THAN", value: 1 + random.below(3) },
        { fact: alive, operator: "EQUALS", value: random.chance(0.5) },
      ]),
    ];
  };
  const outcomes = (): FactOutcome[] => {
    if (random.chance(0.75)) return [];
    return [
      random.pick<FactOutcome>([
        sets(),
        sets(false),
        { fact: approval, operator: "ADD", value: 1 },
        { fact: approval, operator: "SUBTRACT", value: 1 },
        { fact: approval, operator: "SET", value: 2 },
        { fact: faction, operator: "SET", value: "Guild" },
      ]),
    ];
  };
  const conversation = (id: string): CheckedConversation => {
    const lines: PlayLine[] = [];
    const add = (
      parentId: string | null,
      kind: PlayLine["kind"],
      outcome: PlayLine["outcome"],
      sortOrder: number,
      depth: number,
    ) => {
      const own = `${id}-${lines.length}`;
      lines.push(
        line(own, parentId, {
          kind,
          outcome,
          sortOrder,
          conditions: kind === "SECTION" ? [] : conditions(),
          outcomes: kind === "SECTION" ? [] : outcomes(),
        }),
      );
      if (kind === "ENDING" || kind === "JUMP" || depth > 4) return;
      const single = () =>
        random.pick(["LINE", "LINE", "ENDING", "JUMP", "CHECK"] as const);
      if (kind === "SECTION") {
        for (let i = 0; i < 1 + random.below(2); i++) {
          add(own, "LINE", null, i, depth + 1);
        }
      } else if (kind === "CHECK") {
        if (random.chance(0.8)) add(own, single(), "PASS", 0, depth + 1);
        if (random.chance(0.8)) add(own, single(), "FAIL", 1, depth + 1);
      } else if (kind === "LINE" && random.chance(0.6)) {
        for (let i = 0; i < 1 + random.below(3); i++) {
          add(own, "REPLY", null, i, depth + 1);
        }
      } else if (random.chance(0.7)) {
        add(own, single(), null, 0, depth + 1);
      }
    };
    for (let i = 0; i < 1 + random.below(3); i++) {
      add(null, random.chance(0.7) ? "LINE" : "SECTION", null, i, 0);
    }
    const targets = lines.filter(
      (l) => l.kind === "LINE" || l.kind === "SECTION",
    );
    return {
      id,
      name: id,
      lines: lines.map((l) =>
        l.kind === "JUMP" ? { ...l, goesToId: random.pick(targets).id } : l,
      ),
    };
  };
  const conversations = ["c1", "c2", "c3"].map(conversation);
  const nodes = Array.from({ length: 2 + random.below(5) }, (_, i) => {
    const kind = random.pick([
      "STEP",
      "CHOICE",
      "CONVERSATION",
      "CONVERSATION",
      "ENDING",
    ] as const);
    return card(`n${i}`, kind, {
      outcomes: outcomes(),
      conversation:
        kind === "CONVERSATION" ? { id: random.pick(["c1", "c2"]) } : null,
    });
  });
  const paths = nodes.flatMap((node): PlayPath[] => {
    const to = () => (random.chance(0.85) ? random.pick(nodes).id : null);
    if (node.kind === "STEP" && random.chance(0.8)) {
      return [path(node.id, to())];
    }
    if (node.kind === "CHOICE") {
      return Array.from({ length: random.below(4) }, (_, i) =>
        path(node.id, to(), {
          id: `${node.id}-${i}`,
          label: `option ${i}`,
          sortOrder: i,
          conditions: conditions(),
          outcomes: outcomes(),
        }),
      );
    }
    if (node.kind === "CONVERSATION") {
      const used = conversations.find((c) => c.id === node.conversation!.id)!;
      return [
        ...used.lines
          .filter((l) => l.kind === "ENDING" && random.chance(0.7))
          .map((l) => path(node.id, to(), { id: l.id, endingLineId: l.id })),
        ...(random.chance(0.5) ? [path(node.id, to(), { id: "other" })] : []),
      ];
    }
    return [];
  });
  return story({ quests: [quest("q", nodes, paths)], conversations });
}

describe("random stories", () => {
  it("never do in Try it what the check says can't happen", () => {
    let finished = 0;
    for (let seed = 1; seed <= 1500; seed++) {
      const random = randomFrom(seed);
      const checked = randomStory(random);
      const { findings } = check(checked);
      const at = (kinds: StoryFinding["kind"][], id: string | null) =>
        findings.find(
          (f) =>
            kinds.includes(f.kind) &&
            ((f.place.kind === "line" && f.place.lineId === id) ||
              (f.place.kind === "card" && f.place.nodeId === id)),
        );
      const [quest] = checked.quests;
      const lines = new Map(
        checked.conversations.flatMap((c) => c.lines).map((l) => [l.id, l]),
      );
      const changedElsewhere = [
        ...checked.conversations.flatMap((c) => c.lines),
        ...quest!.nodes,
        ...quest!.paths,
      ].flatMap((part) => part.outcomes.map((o) => o.fact.id));
      const used = new Set(
        quest!.nodes.flatMap((n) =>
          n.conversation ? [n.conversation.id] : [],
        ),
      );
      const script = playScript(
        seed % 3 === 0
          ? { conversation: checked.conversations[2]!, changedElsewhere }
          : {
              quest: quest!,
              conversations: checked.conversations.filter((c) =>
                used.has(c.id),
              ),
              changedElsewhere,
            },
      );
      for (let round = 0; round < 6; round++) {
        let state = startPlay(script);
        for (let turn = 0; turn < 25; turn++) {
          const open = playOptions(script, state).filter((o) => o.open);
          if (open.length === 0) break;
          state = choosePlayOption(script, state, random.pick(open).key);
        }
        const wrong = (what: string, finding?: StoryFinding) =>
          assert.fail(
            `story ${seed}: ${what} ${JSON.stringify(finding ?? findings)}`,
          );
        for (const entry of state.transcript) {
          const id =
            entry.kind === "fact" || entry.kind === "decision"
              ? null
              : "lineId" in entry
                ? entry.lineId
                : entry.nodeId;
          if (id === null) continue;
          const unreachable = at(["unreachable"], id);
          if (unreachable) wrong("came to", unreachable);
        }
        const { position } = state;
        if (position.kind === "replies") {
          const options = playOptions(script, state);
          const ways = [...lines.values()].filter(
            (l) => l.parentId === position.lineId,
          );
          if (
            !options.some((o) => o.open) &&
            !at(["stuck"], position.lineId) &&
            !ways.every((l) => at(["never-true"], l.id))
          ) {
            wrong(`stuck at the replies of ${position.lineId}`);
          }
        }
        if (position.kind !== "finished") continue;
        finished++;
        const { result } = position;
        switch (result.kind) {
          case "quest-ending":
          case "conversation-ending": {
            const loop = state.transcript.find(
              (entry) =>
                (entry.kind === "card" && at(["loop"], entry.nodeId)) ||
                (entry.kind === "line" && at(["loop"], entry.lineId)),
            );
            if (loop) wrong(`ended after ${JSON.stringify(loop)}`);
            break;
          }
          case "nothing-follows": {
            const cardId = result.nodeId;
            const reported =
              at(["dead-end"], result.lineId) ??
              at(["dead-end"], cardId) ??
              findings.find(
                (f) =>
                  f.kind === "dead-end" &&
                  f.place.kind === "path" &&
                  f.place.nodeId === cardId,
              );
            if (!reported) wrong(`nothing followed ${JSON.stringify(result)}`);
            break;
          }
          case "unconnected-ending":
            if (!at(["dead-end"], result.nodeId)) {
              wrong(`the quest stopped at the ending ${result.lineId}`);
            }
            break;
        }
      }
    }
    assert.ok(finished > 1000, `only ${finished} plays finished`);
  });
});
