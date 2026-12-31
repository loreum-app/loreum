import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  Conversation,
  ConversationLineChange,
  MyWorldMembership,
  Project,
  StoryFact,
  UpdateConversationRequest,
} from "@loreum/types";
import { api, apiWithHistoryEntry, ApiError } from "@/lib/api";
import { MembershipProvider } from "@/lib/membership-context";
import { ProjectProvider } from "@/lib/project-context";
import { applyLineChange } from "@/lib/quests/conversations-tree";
import {
  FENN,
  SABLE,
  conversationFixture,
  lineFixture,
  questFixture,
} from "@/lib/quests/conversations-test-fixtures";
import { APPROVAL, listedFact, yesNo } from "@/lib/quests/test-fixtures";
import ConversationPage from "./page";

const push = vi.fn();
const replace = vi.fn();
const router = { push, replace };

vi.mock("next/navigation", () => ({
  useParams: () => ({
    slug: "reach",
    conversationSlug: "fenn-asks-for-help",
  }),
  useRouter: () => router,
  usePathname: () => "/projects/reach/quests/conversations/fenn-asks-for-help",
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
  apiWithHistoryEntry: vi.fn(),
}));

const project = (readOnlySince: string | null): Project => ({
  id: "project-1",
  name: "Kestrel Reach",
  slug: "reach",
  description: null,
  visibility: "PRIVATE",
  ownerId: "user-1",
  usePronouns: false,
  kind: "TABLETOP",
  playersSeePartySheets: true,
  playersSeeNpcSheets: false,
  playersSeeStoryboard: false,
  theme: "loreum",
  creditKind: "NONE",
  creditName: null,
  creditUrl: null,
  grandfathered: false,
  readOnlySince,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
});

const PERSUASION = yesNo("Persuasion 14 or higher");
const OWES = yesNo("Fenn owes double pay");
const FACTS: StoryFact[] = [
  listedFact(yesNo("The party has Sable’s cipher"), {
    checkedBy: [
      {
        kind: "quest",
        id: "quest-1",
        name: "The Quiet Relay",
        slug: "the-quiet-relay",
        part: { id: "p-signal", text: "Answer the signal" },
        operator: "EQUALS",
        value: true,
      },
    ],
  }),
  listedFact(PERSUASION),
  listedFact(OWES),
  listedFact(APPROVAL),
];

const CONVERSATION_PATH = "/projects/reach/conversations/fenn-asks-for-help";
const DROIDS = { id: "type-1", name: "Droids", slug: "droids" };
const DROID = { ...FENN, id: "k7", name: "K-7", slug: "k-7" };
let saved: Conversation;
let sent: ConversationLineChange[];
let facts: StoryFact[];

function serve(conversation: Conversation) {
  saved = conversation;
  sent = [];
  facts = [...FACTS];
  vi.mocked(api).mockImplementation(async (path: string, init) => {
    if (init?.method === "DELETE") {
      throw new ApiError(409, null, "The Quiet Relay uses this conversation.");
    }
    if (path === CONVERSATION_PATH) return saved;
    if (path === "/projects/reach/story-facts") return facts;
    if (path === "/projects/reach/quests/the-quiet-relay") {
      return questFixture();
    }
    if (path === "/projects/reach/entities") {
      return [
        {
          ...FENN,
          type: "CHARACTER",
          character: { voiceNotes: "Answers with a price." },
        },
        { ...SABLE, type: "CHARACTER", character: { voiceNotes: null } },
        {
          ...DROID,
          type: "ITEM",
          item: { itemType: { ...DROIDS, actsAsCharacter: true } },
        },
        {
          ...DROID,
          id: "sword",
          name: "Talking Sword",
          type: "ITEM",
          item: { itemType: { ...DROIDS, actsAsCharacter: false } },
        },
      ];
    }
    return {};
  });
  vi.mocked(apiWithHistoryEntry).mockImplementation(async (path, init) => {
    const body = String(init!.body);
    const change = JSON.parse(body) as ConversationLineChange;
    sent.push(change);
    if (path === CONVERSATION_PATH) {
      const details = JSON.parse(body) as UpdateConversationRequest;
      saved = { ...saved, ...details, slug: "fenn-begs-for-help" };
      return { data: saved, historyEntryId: `entry-${sent.length}` };
    }
    saved = {
      ...saved,
      lines: applyLineChange(saved.lines, change, {
        speakerOf: (id) => (id === SABLE.id ? SABLE : FENN),
        factOf: (id) => facts.find((fact) => fact.id === id) ?? null,
      }),
    };
    return { data: saved, historyEntryId: `entry-${sent.length}` };
  });
}

async function open({
  conversation = conversationFixture(),
  readOnlySince = null as string | null,
  membership = null as MyWorldMembership | null,
} = {}) {
  serve(conversation);
  render(
    <MembershipProvider value={membership}>
      <ProjectProvider
        value={{ project: project(readOnlySince), setProject: () => {} }}
      >
        <ConversationPage />
      </ProjectProvider>
    </MembershipProvider>,
  );
}

async function openReady(options?: Parameters<typeof open>[0]) {
  await open(options);
  await screen.findByRole("heading", { name: "Fenn asks for help" });
}

const field = (name: string | RegExp) =>
  screen.getByRole<HTMLTextAreaElement>("textbox", { name });

/** Types into the field that has focus, then presses a key. */
function write(text: string, key: Partial<KeyboardEvent> = { key: "Enter" }) {
  const target = document.activeElement!;
  fireEvent.change(target, { target: { value: text } });
  fireEvent.keyDown(document.activeElement!, key);
}

beforeEach(() => {
  localStorage.clear();
  push.mockReset();
  replace.mockReset();
  window.history.replaceState(
    null,
    "",
    "/projects/reach/quests/conversations/fenn-asks-for-help",
  );
  window.matchMedia = ((query: string) => ({
    matches: query.includes("min-width"),
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  Element.prototype.scrollIntoView = () => {};
});

describe("reading a conversation", () => {
  it("shows who talks, the replies, and what follows each ending in the quest", async () => {
    await openReady();
    expect(screen.getByText("Odo Fenn and the party")).toBeInTheDocument();
    expect(screen.getByText("Back to the replies")).toBeVisible();
    expect(screen.getByRole("link", { name: "Job refused" })).toHaveAttribute(
      "href",
      "/projects/reach/quests/the-quiet-relay",
    );
    expect(
      screen.getAllByRole("link", { name: "Fly to Relay Nine" }),
    ).toHaveLength(2);
    expect(screen.getByRole("link", { name: "Show in quest" })).toHaveAttribute(
      "href",
      "/projects/reach/quests/the-quiet-relay",
    );
  });

  it("offers each quest's flowchart when several quests use the conversation", async () => {
    await openReady({
      conversation: conversationFixture({
        quests: [
          { id: "quest-1", name: "The Quiet Relay", slug: "the-quiet-relay" },
          { id: "quest-2", name: "Old Debts", slug: "the-quiet-relay" },
        ],
      }),
    });
    fireEvent.click(screen.getByRole("button", { name: "Show in quest" }));
    expect(
      (await screen.findAllByRole("menuitem")).map((item) => item.textContent),
    ).toEqual(["The Quiet Relay", "Old Debts"]);
  });

  it("renames the conversation in place, sending only its name", async () => {
    await openReady();
    fireEvent.click(
      screen.getByRole("button", { name: "Conversation actions" }),
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Name and notes" }),
    );
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Name" }), {
      target: { value: "Fenn begs for help" },
    });
    vi.mocked(api).mockClear();
    fireEvent.click(within(dialog).getByRole("button", { name: /^Save/ }));
    expect(
      await screen.findByRole("heading", { name: "Fenn begs for help" }),
    ).toBeInTheDocument();
    expect(sent).toEqual([{ name: "Fenn begs for help" }]);
    expect(window.location.pathname).toBe(
      "/projects/reach/quests/conversations/fenn-begs-for-help",
    );
    // The page doesn't load again, so the rename can still be undone.
    expect(replace).not.toHaveBeenCalled();
    expect(api).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled();
  });

  it("sends nothing when the name and notes stay the same", async () => {
    await openReady();
    fireEvent.click(
      screen.getByRole("button", { name: "Conversation actions" }),
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Name and notes" }),
    );
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /^Save/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sent).toEqual([]);
  });

  it("collapses a reply and says how many lines it hides", async () => {
    await openReady();
    fireEvent.click(
      screen.getAllByRole("button", { name: "Collapse this reply" })[1]!,
    );
    expect(screen.queryByText(/Half now/)).toBeNull();
    expect(
      screen.getByRole("button", { name: "2 lines hidden" }),
    ).toBeVisible();
  });

  it("lets a read-only world look and try, and change nothing", async () => {
    await openReady({ readOnlySince: "2026-12-01T00:00:00.000Z" });
    for (const name of ["Add reply", "Undo", "Conversation actions"]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByRole("button", { name: "Try it" })).toBeEnabled();
  });

  it("is not found for a player, without asking for it", async () => {
    await open({
      membership: {
        role: "PLAYER",
        status: "ACTIVE",
        viewingAs: null,
        characters: [],
      } as unknown as MyWorldMembership,
    });
    expect(screen.getByText("Conversation not found")).toBeInTheDocument();
    expect(api).not.toHaveBeenCalledWith(CONVERSATION_PATH);
  });
});

describe("writing a conversation from the keyboard", () => {
  it("adds replies with Enter and answers them with Ctrl+Enter", async () => {
    await openReady({
      conversation: conversationFixture({ lines: [], quests: [] }),
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Write the first line" }),
    );
    write("Who goes there?");
    expect(document.activeElement).toHaveAccessibleName("Reply");
    write("A friend.");
    write("Nobody.", { key: "Enter", ctrlKey: true });
    expect(document.activeElement).toHaveAccessibleName("Line");
    write("Then I’ll wait.", { key: "Escape" });
    await waitFor(() => expect(sent).toHaveLength(4));

    const under = (text: string) =>
      saved.lines.find((line) => line.text === text)?.id;
    expect(
      saved.lines.map(({ kind, text, parentId, sortOrder }) => ({
        kind,
        text,
        parentId,
        sortOrder,
      })),
    ).toEqual([
      { kind: "LINE", text: "Who goes there?", parentId: null, sortOrder: 0 },
      {
        kind: "REPLY",
        text: "A friend.",
        parentId: under("Who goes there?"),
        sortOrder: 0,
      },
      {
        kind: "REPLY",
        text: "Nobody.",
        parentId: under("Who goes there?"),
        sortOrder: 1,
      },
      {
        kind: "LINE",
        text: "Then I’ll wait.",
        parentId: under("Nobody."),
        sortOrder: 0,
      },
    ]);
  });

  it("keeps an empty new reply on Enter and removes it with Backspace", async () => {
    await openReady();
    fireEvent.focus(field(/^Reply: We’ll go/));
    write("We’ll go now.");
    expect(document.activeElement).toHaveAccessibleName("Reply");
    fireEvent.keyDown(document.activeElement!, { key: "Enter" });
    expect(document.activeElement).toHaveAccessibleName("Reply");
    fireEvent.keyDown(document.activeElement!, { key: "Backspace" });
    expect(document.activeElement).toHaveValue("We’ll go now.");
    await waitFor(() =>
      expect(sent).toEqual([{ lines: [{ id: "go", text: "We’ll go now." }] }]),
    );
  });

  it("moves a reply with Alt and the arrow keys", async () => {
    await openReady();
    fireEvent.focus(field(/^Reply: We’ll go/));
    fireEvent.keyDown(document.activeElement!, {
      key: "ArrowUp",
      altKey: true,
    });
    await waitFor(() =>
      expect(sent).toEqual([
        {
          lines: [
            { id: "go", sortOrder: 1 },
            { id: "double", sortOrder: 2 },
          ],
        },
      ]),
    );
  });
});

describe("who speaks", () => {
  it("offers records of types marked as characters, and no others", async () => {
    await openReady();
    fireEvent.focus(field(/^Line by Odo Fenn: Relay Nine/));
    fireEvent.click(await screen.findByLabelText("Speaker"));
    expect(await screen.findByText("K-7")).toBeVisible();
    expect(screen.getByText("Droids")).toBeVisible();
    expect(screen.queryByText("Talking Sword")).toBeNull();
  });
});

describe("a line put in before the replies", () => {
  it("offers no reply until it has text", async () => {
    await openReady({
      conversation: conversationFixture({
        lines: [
          lineFixture("LINE", "a", null, "Hello."),
          lineFixture("REPLY", "r", "a", "What?"),
        ],
      }),
    });
    fireEvent.focus(field(/^Line by Odo Fenn: Hello/));
    fireEvent.click(
      screen.getByRole("button", { name: /^Actions for Line by Odo Fenn: H/ }),
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Add a line after it" }),
    );
    expect(screen.queryByRole("button", { name: "Add reply" })).toBeNull();
    write("Listen.", { key: "Escape" });
    expect(
      await screen.findByRole("button", { name: "Add reply" }),
    ).toBeVisible();
  });
});

describe("moving a reply from its menu", () => {
  const LINES = [
    lineFixture("LINE", "a", null, "Hello."),
    lineFixture("REPLY", "r", "a", "What?"),
    lineFixture("LINE", "b", "r", "The bell."),
    lineFixture("REPLY", "s", "a", "Goodbye.", { sortOrder: 1 }),
  ];
  const startMoving = async () => {
    await openReady({ conversation: conversationFixture({ lines: LINES }) });
    fireEvent.click(
      screen.getByRole("button", { name: "Actions for Reply: Goodbye." }),
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Move to another line" }),
    );
  };

  it("offers only the lines it can answer, and puts it there", async () => {
    await startMoving();
    expect(screen.queryByRole("button", { name: /^Actions for/ })).toBeNull();
    const targets = screen.getAllByRole("button", { name: /^Move under/ });
    expect(targets.map((t) => t.getAttribute("aria-label"))).toEqual([
      "Move under Line by Odo Fenn: The bell.",
    ]);
    fireEvent.click(targets[0]!);
    await waitFor(() =>
      expect(sent).toEqual([
        { lines: [{ id: "s", parentId: "b", sortOrder: 0 }] },
      ]),
    );
    expect(
      screen.queryByText("Choose the line this reply answers."),
    ).toBeNull();
  });
});

describe("what happens next", () => {
  const ASKED = [
    lineFixture("LINE", "a", null, "I need help."),
    lineFixture("REPLY", "truth", "a", "Tell me the truth."),
  ];
  const lineOf = (kind: string) =>
    saved.lines.find((line) => line.kind === kind);

  it("rolls a check whose pass and fail each lead somewhere", async () => {
    await openReady({ conversation: conversationFixture({ lines: ASKED }) });
    fireEvent.click(screen.getByRole("button", { name: "Roll a check" }));
    expect(document.activeElement).toHaveAccessibleName("What they roll");
    write("Charisma");
    expect(document.activeElement).toHaveAccessibleName("What it has to reach");
    write("13");
    write("Fine. I took it.", { key: "Escape" });
    const fail = screen.getByRole("group", { name: "Fail" });
    fireEvent.click(
      within(fail).getByRole("button", { name: "Back to the replies" }),
    );
    await waitFor(() => expect(lineOf("JUMP")).toBeDefined());

    const check = lineOf("CHECK")!;
    expect(check).toMatchObject({
      parentId: "truth",
      text: "Charisma",
      difficulty: "13",
    });
    expect(
      saved.lines
        .filter((line) => line.parentId === check.id)
        .map(({ kind, text, outcome, goesToId }) => ({
          kind,
          text,
          outcome,
          goesToId,
        })),
    ).toEqual([
      {
        kind: "LINE",
        text: "Fine. I took it.",
        outcome: "PASS",
        goesToId: null,
      },
      { kind: "JUMP", text: "", outcome: "FAIL", goesToId: "a" },
    ]);
    expect(within(fail).getByText("Back to the replies")).toBeVisible();
  });

  it("goes to a new section, in one change, and names it", async () => {
    await openReady({ conversation: conversationFixture({ lines: ASKED }) });
    fireEvent.click(screen.getByRole("button", { name: "Go to a section" }));
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "New section" }),
    );
    expect(document.activeElement).toHaveAccessibleName("Section name");
    write("The bell", { key: "Enter" });
    write("It called something.", { key: "Escape" });
    await waitFor(() => expect(saved.lines).toHaveLength(5));

    const section = lineOf("SECTION")!;
    expect(sent[0]!.lines?.map((line) => line.kind)).toEqual([
      "SECTION",
      "JUMP",
    ]);
    expect(section.text).toBe("The bell");
    expect(lineOf("JUMP")).toMatchObject({
      parentId: "truth",
      goesToId: section.id,
    });
    expect(saved.lines.at(-1)).toMatchObject({
      text: "It called something.",
      parentId: section.id,
    });
    expect(screen.getByText("Starts here")).toBeVisible();
    expect(screen.queryByText("Nothing goes here yet")).toBeNull();
  });

  it("puts the first lines into a section when they are given a name", async () => {
    await openReady();
    fireEvent.click(screen.getByRole("button", { name: "Add section" }));
    expect(screen.getByText("Nothing goes here yet")).toBeVisible();
    const start = screen.getByPlaceholderText("Start");
    fireEvent.change(start, { target: { value: "First meeting" } });
    fireEvent.blur(start);
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toEqual({
      lines: [
        {
          id: expect.any(String),
          kind: "SECTION",
          text: "First meeting",
          parentId: null,
          sortOrder: -1,
        },
        { id: "relay", parentId: expect.any(String) },
      ],
    });
  });
});

describe("the flowchart", () => {
  it("shows the same lines as the outline, and edits them", async () => {
    await openReady();
    const texts = () =>
      screen
        .getAllByRole("textbox")
        .map((line) => line.getAttribute("aria-label"));
    const outline = texts();
    const nesting = () =>
      screen.getAllByRole("textbox").map((line) => {
        const own = line.closest("li")!;
        const above = own.parentElement!.closest("li");
        return above
          ?.querySelector("[role=textbox]")
          ?.getAttribute("aria-label");
      });
    fireEvent.click(screen.getByRole("button", { name: "Flowchart" }));
    expect(texts()).toEqual(outline);
    const by = (text: string) => outline.findIndex((l) => l?.includes(text));
    expect(nesting()[by("We’ll go")]).toBe(outline[by("Relay Nine")]);
    expect(nesting()[by("Dock four")]).toBe(outline[by("We’ll go")]);
    expect(screen.getByRole("button", { name: "Zoom in" })).toBeInTheDocument();

    fireEvent.focus(field(/^Reply: We’ll go/));
    write("We’ll go now.", { key: "Escape" });
    await waitFor(() =>
      expect(sent).toEqual([{ lines: [{ id: "go", text: "We’ll go now." }] }]),
    );
  });
});

describe("the side panel", () => {
  const panel = () =>
    screen.getByRole("complementary", { name: "Selected line" });

  it("shows where a fact is checked and how the speaker talks", async () => {
    await openReady();
    fireEvent.focus(field(/^Line by Odo Fenn: Sable Orr/));
    expect(
      within(panel()).getByRole("link", { name: "Answer the signal" }),
    ).toHaveAttribute(
      "href",
      "/projects/reach/quests/the-quiet-relay?part=p-signal",
    );
    expect(within(panel()).getByText("Answers with a price.")).toBeVisible();
    expect(
      within(panel()).getByRole("link", { name: "Open Odo Fenn" }),
    ).toHaveAttribute("href", "/projects/reach/entities/characters/odo-fenn");
  });

  it("offers no voice notes for a speaker who is no longer a character", async () => {
    const answer = vi.mocked(api).getMockImplementation()!;
    vi.mocked(api).mockImplementation(async (path: string, init) =>
      path === "/projects/reach/entities" ? [] : answer(path, init),
    );
    await openReady();
    fireEvent.focus(field(/^Line by Odo Fenn: Sable Orr/));
    expect(
      within(panel()).getByRole("link", { name: "Open Odo Fenn" }),
    ).toBeVisible();
    expect(within(panel()).queryByText(/voice notes/i)).toBeNull();
  });

  it("edits the same text as the line itself", async () => {
    await openReady();
    fireEvent.focus(field(/^Line by Odo Fenn: Dock four/));
    const text = within(panel()).getByRole("textbox", { name: "Line" });
    fireEvent.change(text, { target: { value: "Dock five." } });
    expect(field(/^Line by Odo Fenn: Dock four/)).toHaveValue("Dock five.");
    fireEvent.blur(text);
    await waitFor(() =>
      expect(sent).toEqual([{ lines: [{ id: "dock", text: "Dock five." }] }]),
    );
  });

  it("removes a condition", async () => {
    await openReady();
    fireEvent.focus(field(/^Reply: Double the pay/));
    fireEvent.click(
      within(panel()).getByRole("button", {
        name: 'Remove "Persuasion 14 or higher"',
      }),
    );
    await waitFor(() =>
      expect(sent).toEqual([{ lines: [{ id: "double", conditions: [] }] }]),
    );
  });
});

describe("a line's story facts", () => {
  const panel = () =>
    within(screen.getByRole("complementary", { name: "Selected line" }));
  const search = async (picker: string, words: string) => {
    fireEvent.click(panel().getByLabelText(picker));
    const field = await screen.findByLabelText("Search or type a fact...");
    fireEvent.change(field, { target: { value: words } });
    return field;
  };

  it("sets a number once the author has given it", async () => {
    await openReady();
    fireEvent.focus(field(/^Reply: We’ll go/));
    await search("Only if", "Appr");
    fireEvent.click(
      await screen.findByRole("button", { name: /^Approval\s*Number/ }),
    );
    const value = await panel().findByRole("textbox", {
      name: 'Value of "Approval"',
    });
    expect(sent).toEqual([]);
    fireEvent.change(value, { target: { value: "lots" } });
    fireEvent.keyDown(value, { key: "Enter" });
    expect(panel().getByRole("alert")).toHaveTextContent(
      "This must be a number.",
    );
    expect(sent).toEqual([]);
    fireEvent.change(value, { target: { value: "5" } });
    fireEvent.keyDown(value, { key: "Enter" });
    await waitFor(() =>
      expect(sent).toEqual([
        {
          lines: [
            {
              id: "go",
              conditions: [
                { factId: "approval", operator: "AT_LEAST", value: 5 },
              ],
            },
          ],
        },
      ]),
    );
  });

  it("reads typed words about a fact the world has", async () => {
    await openReady();
    fireEvent.focus(field(/^Reply: We’ll go/));
    const words = await search("Changes", "Approval goes up by 2");
    fireEvent.keyDown(words, { key: "Enter" });
    await waitFor(() =>
      expect(sent).toEqual([
        {
          lines: [
            {
              id: "go",
              outcomes: [{ factId: "approval", operator: "ADD", value: 2 }],
            },
          ],
        },
      ]),
    );
  });

  it("creates a fact the world doesn't have without leaving the line", async () => {
    await openReady();
    const answer = vi.mocked(api).getMockImplementation()!;
    const created: unknown[] = [];
    vi.mocked(api).mockImplementation(async (path: string, init) => {
      if (path !== "/projects/reach/story-facts" || init?.method !== "POST") {
        return answer(path, init);
      }
      created.push(JSON.parse(String(init.body)));
      const fact = listedFact({ ...yesNo("Met the ferryman"), id: "ferryman" });
      facts.push(fact);
      return fact;
    });
    fireEvent.focus(field(/^Reply: We’ll go/));
    const words = await search("Changes", "Met the ferryman");
    fireEvent.keyDown(words, { key: "Enter" });
    fireEvent.click(await panel().findByRole("button", { name: "Add fact" }));
    await waitFor(() =>
      expect(sent).toEqual([
        {
          lines: [
            {
              id: "go",
              outcomes: [{ factId: "ferryman", operator: "SET", value: true }],
            },
          ],
        },
      ]),
    );
    expect(created).toEqual([{ name: "Met the ferryman", type: "BOOLEAN" }]);
    expect(panel().getByText("Met the ferryman")).toBeVisible();
  });
});

describe("deleting", () => {
  const openMenu = async (name: string | RegExp) => {
    fireEvent.click(screen.getByRole("button", { name }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));
  };

  it("says how much goes before a branch is deleted, and deletes it on confirmation", async () => {
    await openReady();
    await openMenu(/^Actions for Reply: Double/);
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(
      "Everything under it is deleted too: 1 line and 1 outcome. The Quiet Relay loses the paths from the outcomes that are deleted.",
    );
    expect(sent).toEqual([]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(sent).toEqual([{ deleteLineIds: ["double"] }]));
    expect(screen.queryByText(/Half now/)).toBeNull();
  });

  it("shows the API's reason when a quest still uses the conversation", async () => {
    await openReady();
    fireEvent.click(
      screen.getByRole("button", { name: "Conversation actions" }),
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Delete conversation" }),
    );
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete conversation" }),
    );
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "The Quiet Relay uses this conversation.",
    );
    expect(push).not.toHaveBeenCalled();
  });
});

describe("jumps", () => {
  it("adds a jump to the line the author picks", async () => {
    await openReady({
      conversation: conversationFixture({
        lines: [
          lineFixture("LINE", "a", null, "Hello."),
          lineFixture("REPLY", "r", "a", "What?"),
        ],
      }),
    });
    fireEvent.click(screen.getByRole("button", { name: "Go to a section" }));
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Choose a line" }),
    );
    expect(
      screen.getByText("Choose the line the conversation goes on from."),
    ).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", { name: "Go to Line by Odo Fenn: Hello." }),
    );
    await waitFor(() =>
      expect(sent).toEqual([
        {
          lines: [
            {
              id: expect.any(String),
              kind: "JUMP",
              goesToId: "a",
              parentId: "r",
              sortOrder: 0,
            },
          ],
        },
      ]),
    );
    expect(screen.getByText("Back to the replies")).toBeVisible();
  });
});

describe("a save that fails", () => {
  it("takes the change back, says why, and saves it on a second try", async () => {
    await openReady();
    vi.mocked(apiWithHistoryEntry).mockRejectedValueOnce(
      new ApiError(400, null, "Too long."),
    );
    fireEvent.focus(field(/^Reply: We’ll go/));
    write("We’ll go now.", { key: "Escape" });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't save your latest changes. Too long.",
    );
    expect(saved.lines.find((line) => line.id === "go")?.text).toBe(
      "We’ll go.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Save them again" }));
    await waitFor(() =>
      expect(sent).toEqual([{ lines: [{ id: "go", text: "We’ll go now." }] }]),
    );
  });
});

describe("trying it from the editor", () => {
  it("plays the lines as they are written now", async () => {
    await openReady();
    fireEvent.focus(field(/^Reply: We’ll go/));
    fireEvent.change(document.activeElement!, {
      target: { value: "Fine, we’ll go." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Try it" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Fine, we’ll go." }),
    );
    expect(within(dialog).getByRole("log")).toHaveTextContent(
      "Dock four. Stay off the main channel.",
    );
  });
});
