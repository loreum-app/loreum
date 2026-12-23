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
  QuestPhrase,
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
  theme: "loreum",
  creditKind: "NONE",
  creditName: null,
  creditUrl: null,
  grandfathered: false,
  readOnlySince,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
});

const PHRASES: QuestPhrase[] = [
  {
    text: "The party has Sable’s cipher",
    madeTrueBy: [],
    neededBy: [
      {
        kind: "quest",
        id: "quest-1",
        name: "The Quiet Relay",
        slug: "the-quiet-relay",
        part: { id: "p-signal", text: "Answer the signal" },
      },
    ],
  },
];

const CONVERSATION_PATH = "/projects/reach/conversations/fenn-asks-for-help";
let saved: Conversation;
let sent: ConversationLineChange[];

function serve(conversation: Conversation) {
  saved = conversation;
  sent = [];
  vi.mocked(api).mockImplementation(async (path: string, init) => {
    if (init?.method === "DELETE") {
      throw new ApiError(409, null, "The Quiet Relay uses this conversation.");
    }
    if (path === CONVERSATION_PATH) return saved;
    if (path === "/projects/reach/quests/phrases") return PHRASES;
    if (path === "/projects/reach/quests/the-quiet-relay") {
      return questFixture();
    }
    if (path === "/projects/reach/entities?type=CHARACTER") {
      return [
        { ...FENN, character: { voiceNotes: "Answers with a price." } },
        { ...SABLE, character: { voiceNotes: null } },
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
      lines: applyLineChange(saved.lines, change, (id) =>
        id === SABLE.id ? SABLE : FENN,
      ),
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
    expect(screen.getByText("Goes back to the replies above")).toBeVisible();
    expect(screen.getByRole("link", { name: "Job refused" })).toHaveAttribute(
      "href",
      "/projects/reach/quests/the-quiet-relay",
    );
    expect(
      screen.getAllByRole("link", { name: "Fly to Relay Nine" }),
    ).toHaveLength(2);
    expect(
      screen.getByRole("link", { name: "Show in flowchart" }),
    ).toHaveAttribute("href", "/projects/reach/quests/the-quiet-relay");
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
    fireEvent.click(screen.getByRole("button", { name: "Show in flowchart" }));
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
  it("goes from a line to a reply, its answer, an ending, and the next reply with Enter", async () => {
    await openReady({
      conversation: conversationFixture({ lines: [], quests: [] }),
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Write the first line" }),
    );
    write("Who goes there?");
    expect(document.activeElement).toHaveAccessibleName("Reply");
    write("A friend.");
    expect(document.activeElement).toHaveAccessibleName("Line");
    write("Then come in.");
    // Enter on the empty reply makes it a line, then an ending.
    fireEvent.keyDown(document.activeElement!, { key: "Enter" });
    fireEvent.keyDown(document.activeElement!, { key: "Enter" });
    expect(document.activeElement).toHaveAccessibleName("Ending");
    write("Goes in");
    expect(document.activeElement).toHaveAccessibleName("Reply");
    write("Nobody.");
    await waitFor(() => expect(sent).toHaveLength(5));

    const byText = new Map(saved.lines.map((line) => [line.text, line]));
    const under = (text: string) => byText.get(text)?.id;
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
        kind: "LINE",
        text: "Then come in.",
        parentId: under("A friend."),
        sortOrder: 0,
      },
      {
        kind: "ENDING",
        text: "Goes in",
        parentId: under("Then come in."),
        sortOrder: 0,
      },
      {
        kind: "REPLY",
        text: "Nobody.",
        parentId: under("Who goes there?"),
        sortOrder: 1,
      },
    ]);
  });

  it("starts another reply with Ctrl+Enter and removes it with Backspace", async () => {
    await openReady();
    fireEvent.focus(field(/^Reply: We’ll go/));
    write("We’ll go now.", { key: "Enter", ctrlKey: true });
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

describe("the side panel", () => {
  const panel = () =>
    screen.getByRole("complementary", { name: "Selected line" });

  it("shows where a phrase is needed and how the speaker talks", async () => {
    await openReady();
    fireEvent.focus(field(/^Line by Odo Fenn: Sable Orr/));
    expect(
      within(panel()).getByRole("link", { name: "Answer the signal" }),
    ).toHaveAttribute("href", "/projects/reach/quests/the-quiet-relay");
    expect(within(panel()).getByText("Answers with a price.")).toBeVisible();
    expect(
      within(panel()).getByRole("link", { name: "Open Odo Fenn" }),
    ).toHaveAttribute("href", "/projects/reach/entities/characters/odo-fenn");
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
      expect(sent).toEqual([{ lines: [{ id: "double", onlyIf: [] }] }]),
    );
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
      "Everything under it is deleted too: 1 line and 1 ending. The Quiet Relay loses the paths from the endings that are deleted.",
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
    fireEvent.click(screen.getByRole("button", { name: "Go to another line" }));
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
    expect(screen.getByText("Goes back to the replies above")).toBeVisible();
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
