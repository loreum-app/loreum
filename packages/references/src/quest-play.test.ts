import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  choosePlayOption,
  goBack,
  playOptions,
  playScript,
  returnsToReplies,
  samePhrase,
  startPlay,
  type PlayConversation,
  type PlayLine,
  type PlayNode,
  type PlayPath,
  type PlayScript,
  type PlayState,
} from "./quest-play";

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
  onlyIf: [],
  makesTrue: [],
  goesToId: null,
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
  makesTrue: [],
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
  onlyIf: [],
  makesTrue: [],
  sortOrder: 0,
  endingLineId: null,
  ...fields,
});

/** The approved design's conversation. */
const FENN = conversation("fenn", [
  line("relay", null, "Relay Nine stopped answering."),
  reply("ask", "relay", "What do you think happened?", { sortOrder: 0 }),
  line("sable", "ask", "Sable Orr happened.", {
    makesTrue: ["The party has Sable's cipher"],
  }),
  jump("back", "sable", "relay"),
  reply("double", "relay", "Double the pay.", {
    sortOrder: 1,
    onlyIf: ["Persuasion 14 or higher"],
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
    onlyIf: ["the party has sable's cipher "],
  }),
];
const quest = (
  nodes: PlayNode[] = QUEST_NODES,
  paths: PlayPath[] = QUEST_PATHS,
  conversations: PlayConversation[] = [FENN],
) => playScript({ quest: { nodes, paths }, conversations });

const talk = (lines: PlayLine[], madeTrueElsewhere: string[] = []) =>
  playScript({ conversation: conversation("c", lines), madeTrueElsewhere });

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
    entry.kind === "card" ? `[${entry.nodeId}]` : entry.text,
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
    assert.deepEqual(state.facts, ["The party has Sable's cipher"]);
    assert.equal(state.transcript.filter((e) => e.kind === "fact").length, 1);
  });

  it("records what a jump makes true", () => {
    const script = talk([
      line("a", null, "Hello."),
      reply("r", "a", "Again"),
      { ...jump("j", "r", "a"), makesTrue: ["Greeted twice"] },
    ]);
    assert.deepEqual(play(script, "Again").facts, ["Greeted twice"]);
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
      onlyIf: ["Fenn trusts the party"],
    }),
    line("stranger", null, "Who are you?", { sortOrder: 1 }),
  ];

  it("speaks the first one whose conditions hold", () => {
    const script = talk(openings, ["Fenn trusts the party"]);
    assert.deepEqual(said(startPlay(script)), ["Who are you?"]);
  });

  it("speaks a line with a note, and shows the note with it", () => {
    const state = startPlay(talk(openings));
    assert.deepEqual(state.transcript, [
      {
        kind: "line",
        conversationId: "c",
        lineId: "friend",
        text: "You came back.",
        notes: ["Fenn trusts the party"],
      },
    ]);
  });

  it("tries them in their sort order, whatever order the lines arrive in", () => {
    const state = startPlay(talk([...openings].reverse()));
    assert.deepEqual(said(state), ["You came back."]);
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
    line("got", "get", "Yours.", { makesTrue: ["Has the key"] }),
    jump("j", "got", "a"),
    reply("use", "a", "Open the door", {
      sortOrder: 1,
      onlyIf: [" has the KEY", "Strength 12"],
    }),
    ending("end", "use", "Through"),
  ];

  it("closes an option until the phrase it needs becomes true, and keeps showing a note", () => {
    const script = talk(lines);
    const before = playOptions(script, startPlay(script))[1]!;
    assert.equal(before.open, false);
    assert.deepEqual(before.unmet, [
      { text: " has the KEY", tracked: true },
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
      reply("r", "a", "Here it is", { makesTrue: ["Paid"] }),
      line("b", "r", "Thanks.", { onlyIf: ["Paid"] }),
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

  it("compares phrases without regard to case or surrounding spaces", () => {
    assert.equal(samePhrase(" The Relay is dark ", "the relay IS dark"), true);
    assert.equal(samePhrase("The relay", "The relays"), false);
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
        node("STEP", "a", { makesTrue: ["Arrived"] }),
        node("CHOICE", "b", { x: 1 }),
        node("ENDING", "c", { x: 2, makesTrue: ["Done"] }),
      ],
      [
        path("1", "a", "b"),
        path("2", "b", "c", { label: "Fight", makesTrue: ["Fought"] }),
      ],
    );
    assert.deepEqual(startPlay(script).facts, ["Arrived"]);
    assert.deepEqual(play(script, "", "Fight").facts, [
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
    assert.deepEqual(back.facts, []);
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
