import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  choosePlayOption,
  goBack,
  playOptions,
  playScript,
  returnsToReplies,
  startPlay,
  type PlayConversation,
  type PlayLine,
  type PlayNode,
  type PlayPath,
  type PlayScript,
  type PlayState,
} from "./quest-play";
import type { FactCondition, FactOutcome, FactRef } from "./story-facts";

/** A yes/no fact, told apart by its name. */
const fact = (name: string): FactRef => ({
  id: name.toLowerCase(),
  name,
  type: "BOOLEAN",
  startValue: false,
});
const approval: FactRef = {
  id: "approval",
  name: "Approval",
  type: "NUMBER",
  startValue: 0,
};
const needs = (...names: string[]): FactCondition[] =>
  names.map((name) => ({
    fact: fact(name),
    operator: "EQUALS",
    value: true,
  }));
const sets = (...names: string[]): FactOutcome[] =>
  names.map((name) => ({ fact: fact(name), operator: "SET", value: true }));
/** The facts that changed, in order. */
const factNames = (state: PlayState) =>
  [...state.facts.values()].map((now) => now.fact.name);

type LineFields = Partial<Omit<PlayLine, "id" | "kind">>;

const row = (
  kind: PlayLine["kind"],
  id: string,
  parentId: string | null,
  text: string,
  fields: LineFields = {},
): PlayLine => ({
  id,
  kind,
  parentId,
  text,
  sortOrder: 0,
  conditions: [],
  outcomes: [],
  goesToId: null,
  outcome: null,
  ...fields,
});
const line = (
  id: string,
  parentId: string | null,
  text: string,
  fields?: LineFields,
) => row("LINE", id, parentId, text, fields);
const reply = (
  id: string,
  parentId: string | null,
  text: string,
  fields?: LineFields,
) => row("REPLY", id, parentId, text, fields);
const ending = (
  id: string,
  parentId: string | null,
  text: string,
  fields?: LineFields,
) => row("ENDING", id, parentId, text, fields);
const jump = (id: string, parentId: string | null, goesToId: string | null) =>
  row("JUMP", id, parentId, "", { goesToId });
const check = (id: string, parentId: string, text: string) =>
  row("CHECK", id, parentId, text);
const section = (id: string, text: string, sortOrder = 0) =>
  row("SECTION", id, null, text, { sortOrder });

const conversation = (id: string, lines: PlayLine[]): PlayConversation => ({
  id,
  lines,
});

const node = (
  kind: PlayNode["kind"],
  id: string,
  fields: Partial<PlayNode> = {},
): PlayNode => ({
  id,
  kind,
  title: id,
  x: 0,
  y: 0,
  conversation: null,
  outcomes: [],
  ...fields,
});
const path = (
  id: string,
  fromNodeId: string,
  toNodeId: string | null,
  fields: Partial<PlayPath> = {},
): PlayPath => ({
  id,
  fromNodeId,
  toNodeId,
  label: "",
  conditions: [],
  outcomes: [],
  sortOrder: 0,
  endingLineId: null,
  ...fields,
});

/** The approved design's conversation. */
const FENN = conversation("fenn", [
  line("relay", null, "Relay Nine stopped answering."),
  reply("ask", "relay", "What do you think happened?", { sortOrder: 0 }),
  line("sable", "ask", "Sable Orr happened.", {
    outcomes: sets("The party has Sable's cipher"),
  }),
  jump("back", "sable", "relay"),
  reply("double", "relay", "Double the pay.", {
    sortOrder: 1,
    conditions: needs("Persuasion 14 or higher"),
  }),
  line("half", "double", "Half now."),
  ending("asks-double", "half", "Asks for double pay"),
  reply("go", "relay", "We'll go.", { sortOrder: 2 }),
  line("dock", "go", "Dock four."),
  ending("takes", "dock", "Takes the job"),
  reply("refuse", "relay", "Find someone else.", { sortOrder: 3 }),
  ending("walks", "refuse", "Walks away"),
]);

const QUEST_NODES = [
  node("CONVERSATION", "talk", { conversation: { id: "fenn" } }),
  node("STEP", "fly", { x: 300 }),
  node("CHOICE", "airlock", { x: 600 }),
  node("ENDING", "restored", { x: 900 }),
  node("ENDING", "refused", { x: 300, y: 300 }),
];
const QUEST_PATHS = [
  path("p-takes", "talk", "fly", { endingLineId: "takes" }),
  path("p-double", "talk", "fly", { endingLineId: "asks-double" }),
  path("p-walks", "talk", "refused", { endingLineId: "walks" }),
  path("p-fly", "fly", "airlock"),
  path("p-cut", "airlock", "restored", { label: "Cut the power" }),
  path("p-signal", "airlock", "restored", {
    label: "Answer the signal",
    sortOrder: 1,
    conditions: needs("The party has Sable's cipher"),
  }),
];
const quest = (
  nodes: PlayNode[] = QUEST_NODES,
  paths: PlayPath[] = QUEST_PATHS,
  conversations: PlayConversation[] = [FENN],
) => playScript({ quest: { nodes, paths }, conversations });

const talk = (lines: PlayLine[], names: string[] = []) =>
  playScript({
    conversation: conversation("c", lines),
    changedElsewhere: names.map((name) => fact(name).id),
  });

const labels = (script: PlayScript, state: PlayState) =>
  playOptions(script, state).map((option) => option.label);

/** Chooses options by their labels, in order. */
const play = (script: PlayScript, ...choices: string[]): PlayState =>
  choices.reduce((state, label) => {
    const option = playOptions(script, state).find((o) => o.label === label);
    assert.ok(option, `"${label}" is offered`);
    return choosePlayOption(script, state, option.key);
  }, startPlay(script));

const said = (state: PlayState) =>
  state.transcript.map((entry) =>
    entry.kind === "card"
      ? `[${entry.nodeId}]`
      : entry.kind === "check"
        ? entry.outcome
        : entry.kind === "fact"
          ? entry.fact.name
          : entry.kind === "decision"
            ? `${entry.text}: ${entry.holds}`
            : entry.text,
  );

describe("trying a conversation", () => {
  const script = playScript({ conversation: FENN });

  it("speaks the first line and offers its replies in order, with the conditions they need", () => {
    const state = startPlay(script);
    assert.deepEqual(state.transcript, [
      {
        kind: "line",
        conversationId: "fenn",
        lineId: "relay",
        text: "Relay Nine stopped answering.",
        notes: [],
      },
    ]);
    const open = { kind: "reply", unmet: [], open: true, chosenBefore: false };
    assert.deepEqual(playOptions(script, state), [
      { ...open, key: "ask", label: "What do you think happened?" },
      {
        ...open,
        key: "double",
        label: "Double the pay.",
        unmet: [{ text: "Persuasion 14 or higher", tracked: false }],
      },
      { ...open, key: "go", label: "We'll go." },
      { ...open, key: "refuse", label: "Find someone else." },
    ]);
  });

  it("goes back to earlier replies without saying their line again, and marks the reply chosen before", () => {
    const state = play(script, "What do you think happened?");
    assert.deepEqual(said(state), [
      "Relay Nine stopped answering.",
      "What do you think happened?",
      "Sable Orr happened.",
      "The party has Sable's cipher",
    ]);
    assert.deepEqual(
      playOptions(script, state).map((o) => [o.label, o.chosenBefore]),
      [
        ["What do you think happened?", true],
        ["Double the pay.", false],
        ["We'll go.", false],
        ["Find someone else.", false],
      ],
    );
  });

  it("records what became true once, however often its line is spoken", () => {
    const state = play(
      script,
      "What do you think happened?",
      "What do you think happened?",
    );
    assert.deepEqual(factNames(state), ["The party has Sable's cipher"]);
    assert.equal(state.transcript.filter((e) => e.kind === "fact").length, 1);
  });

  it("records what a jump makes true", () => {
    const script = talk([
      line("a", null, "Hello."),
      reply("r", "a", "Again"),
      { ...jump("j", "r", "a"), outcomes: sets("Greeted twice") },
    ]);
    assert.deepEqual(factNames(play(script, "Again")), ["Greeted twice"]);
  });

  it("finishes at an ending and names it", () => {
    const state = play(script, "We'll go.");
    assert.deepEqual(state.position, {
      kind: "finished",
      result: { kind: "conversation-ending", lineId: "takes" },
    });
    assert.deepEqual(state.transcript.at(-1), {
      kind: "ending",
      conversationId: "fenn",
      lineId: "takes",
      text: "Takes the job",
    });
    assert.deepEqual(playOptions(script, state), []);
  });

  it("speaks a line that follows a line without waiting for a reply", () => {
    const state = startPlay(
      talk([
        line("a", null, "One."),
        line("b", "a", "Two."),
        line("c", "b", "Three."),
        reply("r", "c", "Four."),
      ]),
    );
    assert.deepEqual(said(state), ["One.", "Two.", "Three."]);
    assert.deepEqual(state.position, {
      kind: "replies",
      nodeId: null,
      conversationId: "c",
      lineId: "c",
    });
  });

  it("speaks a line it jumps to when that line is on another branch", () => {
    const script = talk([
      line("a", null, "Hello."),
      reply("r1", "a", "Ask"),
      line("b", "r1", "An answer."),
      reply("r3", "b", "Thanks"),
      reply("r2", "a", "Skip", { sortOrder: 1 }),
      jump("j", "r2", "b"),
    ]);
    const state = play(script, "Skip");
    assert.deepEqual(said(state), ["Hello.", "Skip", "An answer."]);
    assert.deepEqual(labels(script, state), ["Thanks"]);
  });
});

describe("opening lines", () => {
  const openings = [
    line("friend", null, "You came back.", {
      sortOrder: 0,
      conditions: needs("Fenn trusts the party"),
    }),
    line("stranger", null, "Who are you?", { sortOrder: 1 }),
  ];

  it("speaks the first one whose conditions hold", () => {
    const script = talk(openings, ["Fenn trusts the party"]);
    assert.deepEqual(said(startPlay(script)), ["Who are you?"]);
  });

  it("asks what the game decides when nothing in the story changes a fact", () => {
    const script = talk(openings);
    const state = startPlay(script);
    assert.deepEqual(state.transcript, []);
    assert.deepEqual(state.position, {
      kind: "decide",
      nodeId: null,
      conversationId: "c",
      lineId: null,
      outcome: null,
      condition: needs("Fenn trusts the party")[0],
      decided: [],
    });
    assert.deepEqual(
      playOptions(script, state).map(({ kind, key, open }) => [
        kind,
        key,
        open,
      ]),
      [
        ["decision", "TRUE", true],
        ["decision", "FALSE", true],
      ],
    );
    const decide = (key: string) => choosePlayOption(script, state, key);
    assert.deepEqual(said(decide("TRUE")), [
      "Fenn trusts the party: true",
      "You came back.",
    ]);
    assert.deepEqual(said(decide("FALSE")), [
      "Fenn trusts the party: false",
      "Who are you?",
    ]);
  });

  it("doesn't ask what an earlier answer already settles", () => {
    const persuasion: FactRef = {
      id: "persuasion",
      name: "Persuasion",
      type: "NUMBER",
      startValue: 0,
    };
    const script = talk([
      line("best", null, "Of course!", {
        conditions: [{ fact: persuasion, operator: "AT_LEAST", value: 18 }],
      }),
      line("worst", null, "Never.", {
        sortOrder: 1,
        conditions: [{ fact: persuasion, operator: "LESS_THAN", value: 18 }],
      }),
    ]);
    const state = choosePlayOption(script, startPlay(script), "FALSE");
    assert.deepEqual(said(state), [
      "Persuasion is at least 18: false",
      "Never.",
    ]);
  });

  it("stops when the game decides against everything that could be said", () => {
    const script = talk([openings[0]!]);
    const state = choosePlayOption(script, startPlay(script), "FALSE");
    assert.deepEqual(state.position, {
      kind: "finished",
      result: { kind: "closed", missing: ["Fenn trusts the party"] },
    });
  });

  it("tries them in their sort order, whatever order the lines arrive in", () => {
    const script = talk([...openings].reverse());
    const state = choosePlayOption(script, startPlay(script), "TRUE");
    assert.equal(said(state).at(-1), "You came back.");
  });

  it("stops and says what is missing when none of them can be spoken", () => {
    const script = talk([openings[0]!], ["Fenn trusts the party"]);
    assert.deepEqual(startPlay(script).position, {
      kind: "finished",
      result: { kind: "closed", missing: ["Fenn trusts the party"] },
    });
  });

  it("stops at once in a conversation with no lines", () => {
    assert.deepEqual(startPlay(talk([])).position, {
      kind: "finished",
      result: { kind: "empty" },
    });
  });
});

describe("conditions", () => {
  const lines = [
    line("a", null, "Well?"),
    reply("get", "a", "Take the key"),
    line("got", "get", "Yours.", { outcomes: sets("Has the key") }),
    jump("j", "got", "a"),
    reply("use", "a", "Open the door", {
      sortOrder: 1,
      conditions: needs("Has the key", "Strength 12"),
    }),
    ending("end", "use", "Through"),
  ];

  it("closes an option until the phrase it needs becomes true, and keeps showing a note", () => {
    const script = talk(lines);
    const before = playOptions(script, startPlay(script))[1]!;
    assert.equal(before.open, false);
    assert.deepEqual(before.unmet, [
      { text: "Has the key", tracked: true },
      { text: "Strength 12", tracked: false },
    ]);
    const after = playOptions(script, play(script, "Take the key"))[1]!;
    assert.equal(after.open, true);
    assert.deepEqual(after.unmet, [{ text: "Strength 12", tracked: false }]);
  });

  it("does nothing when a closed option is chosen", () => {
    const script = talk(lines);
    const state = startPlay(script);
    assert.equal(choosePlayOption(script, state, "use"), state);
  });

  it("tracks a phrase that only another part of the world makes true", () => {
    const script = talk(lines, ["strength 12"]);
    const option = playOptions(script, play(script, "Take the key"))[1]!;
    assert.equal(option.open, false);
    assert.deepEqual(option.unmet, [{ text: "Strength 12", tracked: true }]);
  });

  it("counts what a reply itself makes true for the line that answers it", () => {
    const script = talk([
      line("a", null, "Well?"),
      reply("r", "a", "Here it is", { outcomes: sets("Paid") }),
      line("b", "r", "Thanks.", { conditions: needs("Paid") }),
      ending("e", "b", "Settled"),
    ]);
    assert.deepEqual(said(play(script, "Here it is")), [
      "Well?",
      "Here it is",
      "Paid",
      "Thanks.",
      "Settled",
    ]);
  });
});

describe("lines that lead nowhere or in a circle", () => {
  it("stops after a line that nothing follows", () => {
    assert.deepEqual(startPlay(talk([line("a", null, "Hm.")])).position, {
      kind: "finished",
      result: { kind: "nothing-follows", lineId: "a", nodeId: null },
    });
  });

  it("stops after a reply that nobody answers", () => {
    const script = talk([line("a", null, "Hm."), reply("r", "a", "Hello?")]);
    assert.deepEqual(play(script, "Hello?").position, {
      kind: "finished",
      result: { kind: "nothing-follows", lineId: "r", nodeId: null },
    });
  });

  it("stops at a jump that has no line to go to", () => {
    const script = talk([line("a", null, "Hm."), jump("j", "a", "gone")]);
    assert.deepEqual(startPlay(script).position, {
      kind: "finished",
      result: { kind: "nothing-follows", lineId: "j", nodeId: null },
    });
  });

  it("stops when lines jump in a circle with no reply between them", () => {
    const state = startPlay(
      talk([
        line("a", null, "One."),
        line("b", "a", "Two."),
        jump("j", "b", "a"),
      ]),
    );
    assert.deepEqual(state.position, {
      kind: "finished",
      result: { kind: "circle", lineId: "a", nodeId: null },
    });
    assert.deepEqual(said(state), ["One.", "Two."]);
  });

  it("lets the person go round as often as they like when a reply is in the circle", () => {
    const script = talk([
      line("a", null, "Again?"),
      reply("r", "a", "Again"),
      jump("j", "r", "a"),
    ]);
    const state = play(script, ...Array<string>(50).fill("Again"));
    assert.equal(state.position.kind, "replies");
  });

  it("plays 1,000 lines in a row", () => {
    const lines = Array.from({ length: 1000 }, (_, i) =>
      line(`l${i}`, i === 0 ? null : `l${i - 1}`, `${i}`),
    );
    assert.equal(startPlay(talk(lines)).transcript.length, 1000);
  });
});

describe("a line that nothing follows", () => {
  const script = talk([
    line("hurt", null, "I got hurt."),
    reply("what", "hurt", "What happened?"),
    line("monster", "what", "The Monster got me."),
    reply("where", "monster", "Where is it?"),
    line("woods", "where", "In the woods."),
    reply("bye", "hurt", "Goodbye.", { sortOrder: 1 }),
    ending("leave", "bye", "You leave"),
  ]);

  it("goes back to the replies the person chose from", () => {
    const state = play(script, "What happened?", "Where is it?");
    assert.deepEqual(state.position, {
      kind: "replies",
      nodeId: null,
      conversationId: "c",
      lineId: "monster",
    });
    assert.equal(said(state).at(-1), "In the woods.");
  });

  it("offers the replies above once one of these was tried", () => {
    const kinds = (state: PlayState) =>
      playOptions(script, state).map((option) => option.kind);
    assert.deepEqual(kinds(play(script, "What happened?")), ["reply"]);

    const tried = play(script, "What happened?", "Where is it?");
    assert.deepEqual(kinds(tried), ["reply", "back"]);
    assert.deepEqual(labels(script, choosePlayOption(script, tried, "back")), [
      "What happened?",
      "Goodbye.",
    ]);
  });
});

describe("skill checks", () => {
  const script = talk([
    line("hurt", null, "I got hurt."),
    reply("truth", "hurt", "Tell me the truth."),
    check("charisma", "truth", "Charisma"),
    line("fine", "charisma", "Fine. I took the bell.", { outcome: "PASS" }),
    ending("confesses", "fine", "Johnny confesses"),
    line("told", "charisma", "I told you everything!", { outcome: "FAIL" }),
  ]);

  it("asks whether the check passed", () => {
    assert.deepEqual(
      playOptions(script, play(script, "Tell me the truth.")).map((o) => [
        o.kind,
        o.key,
      ]),
      [
        ["outcome", "PASS"],
        ["outcome", "FAIL"],
      ],
    );
  });

  it("goes on with what follows a pass", () => {
    const state = choosePlayOption(
      script,
      play(script, "Tell me the truth."),
      "PASS",
    );
    assert.deepEqual(said(state).slice(2), [
      "PASS",
      "Fine. I took the bell.",
      "Johnny confesses",
    ]);
  });

  it("goes back to the replies after a fail that leads nowhere else", () => {
    const state = choosePlayOption(
      script,
      play(script, "Tell me the truth."),
      "FAIL",
    );
    assert.equal(said(state).at(-1), "I told you everything!");
    assert.deepEqual(labels(script, state), ["Tell me the truth."]);
  });

  it("stops when nobody has written that outcome yet", () => {
    const unwritten = talk([
      line("a", null, "Hm."),
      check("c1", "a", "Luck"),
      line("b", "c1", "Lucky.", { outcome: "PASS" }),
    ]);
    assert.deepEqual(
      choosePlayOption(unwritten, startPlay(unwritten), "FAIL").position,
      {
        kind: "finished",
        result: { kind: "nothing-follows", lineId: "c1", nodeId: null },
      },
    );
  });
});

describe("sections", () => {
  const lines = [
    section("gate", "At the gate"),
    line("stop", "gate", "Nobody comes in."),
    reply("who", "stop", "Who is your boss?"),
    jump("to-mara", "who", "mara"),
    section("mara", "Asking about Mara", 1),
    line("runs", "mara", "Mara runs this town."),
    reply("in", "runs", "About getting in..."),
    jump("to-gate", "in", "gate"),
  ];

  it("starts at the first section when no line stands outside one", () => {
    assert.deepEqual(said(startPlay(talk(lines))), ["Nobody comes in."]);
  });

  it("starts at the lines outside a section when there are some", () => {
    assert.deepEqual(
      said(startPlay(talk([line("hello", null, "Hello."), ...lines]))),
      ["Hello."],
    );
  });

  it("goes to a section and back, saying its first line each time", () => {
    assert.deepEqual(
      said(play(talk(lines), "Who is your boss?", "About getting in...")),
      [
        "Nobody comes in.",
        "Who is your boss?",
        "Mara runs this town.",
        "About getting in...",
        "Nobody comes in.",
      ],
    );
  });

  it("stops when sections lead to each other with no reply on the way", () => {
    const state = startPlay(
      talk([
        section("a", "A"),
        line("a1", "a", "One."),
        jump("a2", "a1", "b"),
        section("b", "B", 1),
        line("b1", "b", "Two."),
        jump("b2", "b1", "a"),
      ]),
    );
    assert.deepEqual(state.position, {
      kind: "finished",
      result: { kind: "circle", lineId: "a1", nodeId: null },
    });
  });
});

describe("a conversation card's path for ending any other way", () => {
  const otherwise = path("p-other", "talk", "fly");
  const nodes = QUEST_NODES;

  it("is followed when nothing follows the conversation's last line", () => {
    const script = quest(
      nodes,
      [otherwise],
      [conversation("fenn", [line("a", null, "Good luck.")])],
    );
    assert.deepEqual(said(startPlay(script)), [
      "[talk]",
      "Good luck.",
      "[fly]",
    ]);
  });

  it("is followed from an ending that isn't connected", () => {
    const script = quest(nodes, [otherwise]);
    assert.equal(said(play(script, "Find someone else.")).at(-1), "[fly]");
  });

  it("lets the person leave from the conversation's replies", () => {
    const script = quest(nodes, [otherwise]);
    const state = startPlay(script);
    assert.equal(playOptions(script, state).at(-1)?.kind, "leave");
    assert.equal(
      said(choosePlayOption(script, state, "leave")).at(-1),
      "[fly]",
    );
  });
});

describe("trying a quest", () => {
  it("starts at the card nothing leads to and enters its conversation", () => {
    const state = startPlay(quest());
    assert.deepEqual(state.transcript[0], { kind: "card", nodeId: "talk" });
    assert.deepEqual(state.position, {
      kind: "replies",
      nodeId: "talk",
      conversationId: "fenn",
      lineId: "relay",
    });
  });

  it("leaves a conversation through its ending to the card that ending leads to", () => {
    const script = quest();
    const state = play(script, "We'll go.");
    assert.deepEqual(state.position, { kind: "card", nodeId: "fly" });
    assert.deepEqual(said(state).slice(-2), ["Takes the job", "[fly]"]);
    assert.deepEqual(playOptions(script, state), [
      {
        key: "p-fly",
        kind: "continue",
        label: "",
        unmet: [],
        open: true,
        chosenBefore: false,
      },
    ]);
  });

  it("carries what became true in a conversation to a later choice", () => {
    const script = quest();
    const without = play(script, "We'll go.", "");
    assert.deepEqual(
      playOptions(script, without).map((o) => [o.label, o.open]),
      [
        ["Cut the power", true],
        ["Answer the signal", false],
      ],
    );
    const having = play(
      script,
      "What do you think happened?",
      "We'll go.",
      "",
      "Answer the signal",
    );
    assert.deepEqual(having.position, {
      kind: "finished",
      result: { kind: "quest-ending", nodeId: "restored" },
    });
    assert.deepEqual(having.transcript.slice(-2), [
      { kind: "choice", nodeId: "airlock", text: "Answer the signal" },
      { kind: "card", nodeId: "restored" },
    ]);
  });

  it("makes a card's phrases true on arrival and a choice's when it is chosen", () => {
    const script = quest(
      [
        node("STEP", "a", { outcomes: sets("Arrived") }),
        node("CHOICE", "b", { x: 1 }),
        node("ENDING", "c", { x: 2, outcomes: sets("Done") }),
      ],
      [
        path("1", "a", "b"),
        path("2", "b", "c", { label: "Fight", outcomes: sets("Fought") }),
      ],
    );
    assert.deepEqual(factNames(startPlay(script)), ["Arrived"]);
    assert.deepEqual(factNames(play(script, "", "Fight")), [
      "Arrived",
      "Fought",
      "Done",
    ]);
  });

  it("stops at an ending no path connects, whether its path is missing or leads nowhere", () => {
    for (const paths of [
      QUEST_PATHS.filter((p) => p.id !== "p-walks"),
      QUEST_PATHS.map((p) =>
        p.id === "p-walks" ? { ...p, id: null, toNodeId: null } : p,
      ),
    ]) {
      const state = play(quest(QUEST_NODES, paths), "Find someone else.");
      assert.deepEqual(state.position, {
        kind: "finished",
        result: { kind: "unconnected-ending", lineId: "walks", nodeId: "talk" },
      });
    }
  });

  it("stops at a step, a choice, and an option that lead nowhere", () => {
    const stopped = {
      kind: "finished",
      result: { kind: "nothing-follows", lineId: null, nodeId: "a" },
    };
    const position = (nodes: PlayNode[], paths: PlayPath[]) =>
      startPlay(quest(nodes, paths)).position;
    assert.deepEqual(position([node("STEP", "a")], []), stopped);
    assert.deepEqual(
      position([node("STEP", "a")], [path("1", "a", null)]),
      stopped,
    );
    assert.deepEqual(position([node("CHOICE", "a")], []), stopped);
    const choice = quest(
      [node("CHOICE", "a")],
      [path("1", "a", null, { label: "Wait" })],
    );
    assert.deepEqual(play(choice, "Wait").position, stopped);
  });

  it("follows a path back to an earlier card and says its conversation again", () => {
    const script = quest(
      QUEST_NODES,
      QUEST_PATHS.map((p) =>
        p.id === "p-walks" ? { ...p, toNodeId: "talk" } : p,
      ),
    );
    const state = play(script, "Find someone else.");
    assert.deepEqual(said(state).slice(-2), [
      "[talk]",
      "Relay Nine stopped answering.",
    ]);
    assert.equal(
      playOptions(script, state).find((o) => o.key === "refuse")!.chosenBefore,
      true,
    );
  });

  it("stops when a conversation with no replies leads back to itself", () => {
    const loop = conversation("loop", [
      line("l", null, "Round we go."),
      ending("e", "l", "Again"),
    ]);
    const state = startPlay(
      quest(
        [node("CONVERSATION", "n", { conversation: { id: "loop" } })],
        [path("1", "n", "n", { endingLineId: "e" })],
        [loop],
      ),
    );
    assert.deepEqual(state.position, {
      kind: "finished",
      result: { kind: "circle", lineId: null, nodeId: "n" },
    });
  });

  it("keeps two cards that use the same conversation apart", () => {
    const short = conversation("short", [
      line("l", null, "Papers."),
      reply("r", "l", "Here"),
      ending("e", "r", "Passes"),
    ]);
    const card = { conversation: { id: "short" } };
    const script = quest(
      [
        node("CONVERSATION", "first", card),
        node("CONVERSATION", "second", { x: 1, ...card }),
        node("ENDING", "through", { x: 2 }),
      ],
      [
        path("1", "first", "second", { endingLineId: "e" }),
        path("2", "second", "through", { endingLineId: "e" }),
      ],
      [short],
    );
    assert.deepEqual(play(script, "Here", "Here").position, {
      kind: "finished",
      result: { kind: "quest-ending", nodeId: "through" },
    });
  });

  it("asks where to start when nothing leads to several connected cards", () => {
    const script = quest(
      [
        node("STEP", "rumor", { title: "Hear a rumor", y: 100 }),
        node("STEP", "body", { title: "Find the body" }),
        node("ENDING", "solved", { x: 300 }),
        node("STEP", "loose", { x: 900 }),
      ],
      [path("1", "rumor", "solved"), path("2", "body", "solved")],
    );
    const state = startPlay(script);
    assert.deepEqual(state.position, {
      kind: "starts",
      nodeIds: ["body", "rumor"],
    });
    assert.deepEqual(labels(script, state), ["Find the body", "Hear a rumor"]);
    assert.deepEqual(play(script, "Hear a rumor").position, {
      kind: "card",
      nodeId: "rumor",
    });
  });

  it("starts at the leftmost card when every card has a path to it", () => {
    const script = quest(
      [node("STEP", "right", { x: 200 }), node("STEP", "left", { x: 10 })],
      [path("1", "left", "right"), path("2", "right", "left")],
    );
    assert.deepEqual(startPlay(script).position, {
      kind: "card",
      nodeId: "left",
    });
  });

  it("stops at once in a quest with no cards", () => {
    assert.deepEqual(startPlay(quest([], [])).position, {
      kind: "finished",
      result: { kind: "empty" },
    });
  });
});

describe("going back", () => {
  const script = quest();

  it("returns to the state before the latest choice, with what was true then", () => {
    const back = goBack(play(script, "What do you think happened?"));
    assert.deepEqual(back, startPlay(script));
    assert.deepEqual(factNames(back), []);
  });

  it("stays at the start when there is nothing to go back to", () => {
    const start = startPlay(script);
    assert.equal(goBack(start), start);
  });

  it("changes no earlier state when the person plays on", () => {
    const start = startPlay(script);
    const copy = structuredClone(start);
    choosePlayOption(script, start, "ask");
    assert.deepEqual(start, copy);
  });
});

describe("whether a jump goes back to replies", () => {
  const lines = [
    line("a", null, "Hello."),
    reply("r1", "a", "Ask"),
    line("b", "r1", "An answer."),
    jump("up", "b", "a"),
    reply("r2", "a", "Skip", { sortOrder: 1 }),
    jump("across", "r2", "b"),
  ];

  it("is true only for a line above it that has replies", () => {
    assert.equal(returnsToReplies(lines, "up"), true);
    assert.equal(returnsToReplies(lines, "across"), false);
  });
});

describe("facts with numbers and text", () => {
  const atLeast = (value: number): FactCondition[] => [
    { fact: approval, operator: "AT_LEAST", value },
  ];
  const add = (value: number): FactOutcome[] => [
    { fact: approval, operator: "ADD", value },
  ];

  it("opens an option once additions reach the number it needs", () => {
    const script = talk([
      line("a", null, "Well?"),
      reply("nice", "a", "Praise", { outcomes: add(2) }),
      reply("ask", "a", "Ask a favor", {
        sortOrder: 1,
        conditions: atLeast(4),
      }),
      ending("e", "ask", "Agrees"),
      { ...jump("back", "nice", "a") },
    ]);
    const once = play(script, "Praise");
    assert.deepEqual(playOptions(script, once)[1]!.unmet, [
      { text: "Approval is at least 4", tracked: true },
    ]);
    const twice = play(script, "Praise", "Praise");
    assert.equal(playOptions(script, twice)[1]!.open, true);
    assert.deepEqual(
      twice.transcript.filter((entry) => entry.kind === "fact"),
      [
        { kind: "fact", fact: approval, value: 2 },
        { kind: "fact", fact: approval, value: 4 },
      ],
    );
  });

  it("holds a condition that the starting value meets, also when nothing changes the fact", () => {
    const guild: FactRef = {
      id: "faction",
      name: "Faction",
      type: "TEXT",
      startValue: "Guild",
    };
    const script = talk([
      line("a", null, "Hello."),
      reply("in", "a", "Member talk", {
        conditions: [{ fact: guild, operator: "EQUALS", value: "Guild" }],
      }),
      reply("out", "a", "Outsider talk", {
        sortOrder: 1,
        conditions: [{ fact: guild, operator: "NOT_EQUALS", value: "Guild" }],
      }),
    ]);
    assert.deepEqual(
      playOptions(script, startPlay(script)).map((o) => o.unmet),
      [[], [{ text: 'Faction is not "Guild"', tracked: false }]],
    );
  });

  it("can take back a yes/no fact", () => {
    const script = talk([
      line("a", null, "Hello.", { outcomes: sets("Has the key") }),
      reply("give", "a", "Hand it over", {
        outcomes: [
          { fact: fact("Has the key"), operator: "SET", value: false },
        ],
      }),
      line("b", "give", "Thanks."),
      reply("open", "b", "Open the vault", {
        conditions: needs("Has the key"),
      }),
    ]);
    const state = play(script, "Hand it over");
    assert.equal(playOptions(script, state)[0]!.open, false);
  });

  it("speaks lines that count up until their way out opens", () => {
    const script = talk([
      line("a", null, "Tick.", { outcomes: add(1) }),
      ending("done", "a", "Done", { conditions: atLeast(3) }),
    ]);
    assert.equal(startPlay(script).position.kind, "finished");
    const counting = talk([
      section("s", "Clock"),
      line("out", "s", "Ding.", { conditions: atLeast(3) }),
      line("tick", "s", "Tick.", { sortOrder: 1, outcomes: add(1) }),
      jump("again", "tick", "s"),
    ]);
    assert.deepEqual(
      said(startPlay(counting)).filter((text) => text !== "Approval"),
      ["Tick.", "Tick.", "Tick.", "Ding."],
    );
  });

  it("stops lines that count up for ever", () => {
    const script = talk([
      line("a", null, "Tick.", { outcomes: add(1) }),
      jump("again", "a", "a"),
    ]);
    assert.deepEqual(startPlay(script).position, {
      kind: "finished",
      result: { kind: "circle", lineId: "a", nodeId: null },
    });
  });
});
