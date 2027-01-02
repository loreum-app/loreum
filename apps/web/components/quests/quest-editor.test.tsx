import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Quest, QuestFlowChange } from "@loreum/types";
import { api, ApiError, apiWithHistoryEntry } from "@/lib/api";
import { WorldProvider } from "@/components/quests/test-world";
import { applyChange } from "@/lib/quests/changes";
import {
  listedFact,
  path,
  questOf,
  quietRelay,
  yesNo,
} from "@/lib/quests/test-fixtures";
import { tellChanged } from "@/lib/testing/live-connection";
import { QuestEditor } from "./quest-editor";

vi.mock(
  "@/lib/live/live-connection",
  () => import("@/lib/testing/live-connection"),
);

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push }),
  usePathname: () => "/projects/reach/quests/the-quiet-relay",
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
  apiWithHistoryEntry: vi.fn(),
}));

const nothing = {
  entities: new Map(),
  events: new Map(),
  conversations: new Map(),
  factOf: () => null,
  parts: new Map(),
};

let stored: Quest;
/** The bodies of the changes sent, in order. */
let sent: unknown[];
let refusal: ApiError | null;

beforeEach(() => {
  localStorage.clear();
  push.mockClear();
  // A phone, which shows the cards as a list.
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("max-width"),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  stored = quietRelay();
  sent = [];
  refusal = null;
  vi.mocked(api).mockImplementation(async (path, options) => {
    if (options?.method === "POST") return undefined as never;
    if (path.endsWith("/the-quiet-relay")) return stored as never;
    if (path.endsWith("/storyboard")) return { works: [] } as never;
    if (path.endsWith("/members")) return { members: [] } as never;
    if (path.includes("/knowledge/")) {
      return { secret: true, grants: [] } as never;
    }
    if (path.endsWith("/story-facts")) {
      return [
        listedFact(yesNo("The party has Sable’s cipher"), {
          changedBy: [
            {
              kind: "conversation",
              id: "talk-fenn",
              name: "Fenn asks for help",
              slug: "fenn-asks-for-help",
              part: { id: "line-takes", text: "Takes the job" },
              operator: "SET",
              value: true,
            },
          ],
        }),
        listedFact(yesNo("Persuasion 14 or higher")),
      ] as never;
    }
    return [] as never;
  });
  vi.mocked(apiWithHistoryEntry).mockImplementation(async (path, options) => {
    const body = JSON.parse(options!.body as string);
    sent.push(body);
    if (refusal) throw refusal;
    stored = applyChange(
      stored,
      path.endsWith("/flow")
        ? { kind: "flow", flow: body }
        : { kind: "details", details: body },
      nothing,
    );
    return { data: stored as never, historyEntryId: `entry-${sent.length}` };
  });
});

async function renderEditor({ readOnly = false, liveUpdates = false } = {}) {
  render(
    <WorldProvider readOnly={readOnly} liveUpdates={liveUpdates}>
      <QuestEditor initial={stored} followAddress={() => undefined} />
    </WorldProvider>,
  );
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith(expect.stringContaining("/story-facts")),
  );
}

const button = (name: string | RegExp) => screen.getByRole("button", { name });

describe("a quest that two authors have open", () => {
  const theirs = (flow: QuestFlowChange) => {
    stored = applyChange(stored, { kind: "flow", flow }, nothing);
  };

  it("shows a card that the other author renamed, without a reload", async () => {
    await renderEditor({ liveUpdates: true });
    theirs({ nodes: [{ id: "fly", title: "Row to Relay Nine" }] });

    await act(async () => tellChanged());

    expect(
      await screen.findByRole("button", { name: /Step\s?Row to Relay Nine/ }),
    ).toBeInTheDocument();
  });

  it("doesn't put back a title that was saved here and then changed by the other author", async () => {
    await renderEditor({ liveUpdates: true });
    fireEvent.click(button(/^Step\s?Fly to Relay Nine$/));
    const title = await screen.findByRole("textbox", { name: "Title" });
    fireEvent.change(title, { target: { value: "Mine" } });
    fireEvent(window, new Event("pagehide"));
    await waitFor(() => expect(sent).toHaveLength(1));
    theirs({ nodes: [{ id: "fly", title: "Theirs" }] });
    await act(async () => tellChanged());

    fireEvent.blur(title);

    expect(title).toHaveValue("Theirs");
    expect(sent).toEqual([{ nodes: [{ id: "fly", title: "Mine" }] }]);
  });

  it("says that the other author deleted it", async () => {
    await renderEditor({ liveUpdates: true });
    vi.mocked(api).mockImplementation(async (path) => {
      if (path.endsWith("/quests")) return [] as never;
      throw new ApiError(404, null, "Quest not found");
    });

    await act(async () => tellChanged());

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Someone deleted this while you had it open.",
    );
  });
});

describe("a quest on a phone", () => {
  it("lists every card in reading order with where its paths lead", async () => {
    await renderEditor();
    const list = screen.getByRole("list", { name: "Cards" });
    expect(
      Array.from(list.children, (item) =>
        within(item as HTMLElement)
          .getAllByRole("button")
          .map((row) => row.textContent),
      ),
    ).toEqual([
      [
        "ConversationFenn asks for help",
        "Takes the jobleads to Fly to Relay Nine",
        "Asks for double payOnly if Persuasion 14 or higherleads to Fly to Relay Nine",
        "Walks awayleads to Job refused",
      ],
      ["StepFly to Relay Nine", "Nextleads to The airlock is sealed"],
      [
        "ChoiceThe airlock is sealed",
        "Cut the powerleads to Board in the dark",
        "Answer the signalOnly if The party has Sable’s cipherleads to Sable on the channel",
      ],
      ["StepBoard in the dark", "Nextleads to Relay restored"],
      [
        "ConversationSable on the channel",
        "Gives up the relayleads to Relay restored",
        "Runsleads to Sable escapes",
        "Offers a dealleads to Nowhere yet",
      ],
      ["EndingJob refused"],
      ["EndingRelay restored"],
      ["EndingSable escapes"],
    ]);
  });

  it("saves a new title when the person leaves the field", async () => {
    await renderEditor();
    fireEvent.click(button(/^Step\s?Fly to Relay Nine$/));
    const title = await screen.findByRole("textbox", { name: "Title" });
    fireEvent.change(title, { target: { value: "Fly out" } });
    expect(sent).toEqual([]);
    fireEvent.blur(title);

    await waitFor(() =>
      expect(sent).toEqual([{ nodes: [{ id: "fly", title: "Fly out" }] }]),
    );
  });

  it("keeps typed text that couldn't be saved, and saves it on a second try", async () => {
    refusal = new ApiError(500, null, "");
    await renderEditor();
    fireEvent.click(button(/^Step\s?Fly to Relay Nine$/));
    const title = await screen.findByRole("textbox", { name: "Title" });
    fireEvent.change(title, { target: { value: "A long night in the dark" } });
    fireEvent.blur(title);

    const alert = await screen.findByRole("alert", { hidden: true });
    expect(alert).toHaveTextContent("A long night in the dark");
    expect(alert).toHaveTextContent(/^Couldn't save your latest changes\./);
    refusal = null;
    fireEvent.click(
      within(alert).getByRole("button", {
        name: "Save them again",
        hidden: true,
      }),
    );
    await waitFor(() =>
      expect(stored.nodes.find((node) => node.id === "fly")?.title).toBe(
        "A long night in the dark",
      ),
    );
    expect(screen.queryByRole("alert", { hidden: true })).toBeNull();
  });

  it("saves text after a pause in typing, while the field keeps it", async () => {
    await renderEditor();
    fireEvent.click(button(/^Step\s?Fly to Relay Nine$/));
    const title = await screen.findByRole("textbox", { name: "Title" });
    fireEvent.change(title, { target: { value: "Fly out " } });
    await waitFor(
      () =>
        expect(sent).toEqual([{ nodes: [{ id: "fly", title: "Fly out" }] }]),
      { timeout: 3000 },
    );
    expect(title).toHaveValue("Fly out ");
  });

  it("shows the quest to everyone only once that is confirmed, and hides it at once", async () => {
    stored = { ...stored, shownToPlayers: false };
    await renderEditor();
    fireEvent.click(button("Quest details"));
    const choose = async (current: string, next: string) => {
      const knows = await screen.findByRole("button", {
        name: `Who knows this? ${current}`,
      });
      if (knows.getAttribute("aria-expanded") !== "true")
        fireEvent.click(knows);
      fireEvent.click(await screen.findByRole("radio", { name: next }));
    };

    await choose("Secret", "Everyone");
    const dialog = await screen.findByRole("dialog", {
      name: /^Show "The Quiet Relay" to your/,
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: /^Show "The Quiet Relay"/ }),
      ).toBeNull(),
    );
    expect(sent).toEqual([]);

    await choose("Secret", "Everyone");
    fireEvent.click(await screen.findByRole("button", { name: /^Show to / }));
    await waitFor(() => expect(sent).toEqual([{ shownToPlayers: true }]));

    await choose("Everyone", "Secret");
    await waitFor(() =>
      expect(sent).toEqual([
        { shownToPlayers: true },
        { shownToPlayers: false },
      ]),
    );
  });

  it("says that the world has no works to be part of", async () => {
    await renderEditor();
    fireEvent.click(button("Quest details"));
    fireEvent.click(await screen.findByLabelText("Part of"));
    expect(
      await screen.findByText("This world has no works yet."),
    ).toBeInTheDocument();
  });

  it("says where a condition becomes true", async () => {
    await renderEditor();
    fireEvent.click(button(/^Answer the signal/));

    const place = await screen.findByText(/Becomes true in/);
    expect(
      within(place).getByRole("link", { name: "Takes the job" }),
    ).toHaveAttribute(
      "href",
      "/projects/reach/quests/conversations/fenn-asks-for-help?part=line-takes",
    );
  });

  it("doesn't say that nothing changes a fact while the world's facts can't load", async () => {
    vi.mocked(api).mockImplementation(async (path) => {
      if (path.endsWith("/story-facts")) throw new ApiError(500, null, "");
      return (path.endsWith("/storyboard") ? { works: [] } : []) as never;
    });
    await renderEditor();
    fireEvent.click(button(/^Asks for double pay/));

    await screen.findByText(/Couldn't load everything to link/);
    expect(
      screen.queryByText(/No quest or conversation changes this/),
    ).toBeNull();
  });

  it("opens the path that leads nowhere yet, and connects it to a card", async () => {
    await renderEditor();
    fireEvent.click(button("1 path leads nowhere yet"));
    fireEvent.click(await screen.findByLabelText("Leads to"));
    fireEvent.click(
      await screen.findByRole("button", { name: /^Relay restored/ }),
    );

    await waitFor(() =>
      expect(sent).toEqual([
        {
          paths: [
            {
              id: expect.stringMatching(/^[a-z0-9]{24}$/),
              fromNodeId: "sable",
              toNodeId: "restored",
              endingLineId: "line-deal",
            },
          ],
        },
      ]),
    );
  });

  it("deletes a card and offers to undo it", async () => {
    await renderEditor();
    fireEvent.click(button(/^Ending\s?Job refused$/));
    fireEvent.click(
      await screen.findByRole("button", { name: "More actions" }),
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Delete card" }),
    );

    expect(await screen.findByText("Card deleted.")).toBeInTheDocument();
    expect(sent).toEqual([{ deleteNodeIds: ["refused"] }]);
    expect(screen.queryByText("Job refused")).not.toBeInTheDocument();
    stored = quietRelay();
    fireEvent.click(
      within(screen.getByRole("status")).getByRole("button", { name: "Undo" }),
    );
    expect(
      await screen.findByRole("button", { name: /^Ending\s?Job refused$/ }),
    ).toBeInTheDocument();
  });

  it("puts a card back and says why when it can't be deleted", async () => {
    refusal = new ApiError(403, null, "This world is read-only.");
    await renderEditor();
    fireEvent.click(button(/^Ending\s?Job refused$/));
    fireEvent.click(
      await screen.findByRole("button", { name: "More actions" }),
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Delete card" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't save your latest changes. This world is read-only.",
    );
    expect(button(/^Ending\s?Job refused$/)).toBeInTheDocument();
  });

  it("shows a read-only world's quest without anything to change it", async () => {
    await renderEditor({ readOnly: true });
    expect(screen.queryByRole("button", { name: "Add card" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    fireEvent.click(button(/^Answer the signal/));

    const panel = await screen.findByRole("dialog");
    await within(panel).findByText(/Becomes true in/);
    expect(within(panel).queryByRole("textbox")).toBeNull();
    expect(
      within(panel)
        .getAllByRole("button")
        .map(
          (control) =>
            control.getAttribute("aria-label") ?? control.textContent,
        ),
    ).toEqual([
      "Close panel",
      "Cut the powerBoard in the dark",
      "Answer the signal",
    ]);
  });
});

describe("a quest's flowchart", () => {
  const TALK = "/projects/reach/quests/conversations/fenn-asks-for-help";

  beforeEach(() => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("min-width"),
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    // The canvas reads its zoom when a card's paths change.
    vi.stubGlobal(
      "DOMMatrixReadOnly",
      class {
        m22 = 1;
      },
    );
  });

  /** Renders the quest and waits for the canvas, which loads by itself. */
  async function renderFlowchart(options?: { readOnly?: boolean }) {
    await renderEditor(options);
    await waitFor(() => expect(cardOf("Fly to Relay Nine")).not.toBeNull());
  }
  /** The card on the canvas; its layout is not measured in a test. */
  const card = (id: string) =>
    document.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`)!;
  const cardOf = (title: string) =>
    card(quietRelay().nodes.find((node) => node.title === title)!.id);
  const menuItems = async () =>
    (await screen.findAllByRole("menuitem")).map((item) => item.textContent);

  it("opens a conversation when its card is double-clicked", async () => {
    await renderFlowchart();
    fireEvent.doubleClick(cardOf("Fly to Relay Nine"));
    expect(push).not.toHaveBeenCalled();
    fireEvent.doubleClick(cardOf("Fenn asks for help"));
    expect(push.mock.calls).toEqual([[TALK]]);
  });

  it("deletes the card that was right-clicked", async () => {
    await renderFlowchart();
    fireEvent.contextMenu(cardOf("Fly to Relay Nine"));
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Delete card" }),
    );
    await waitFor(() => expect(sent).toEqual([{ deleteNodeIds: ["fly"] }]));
  });

  it("opens the same menu from the card's button", async () => {
    await renderFlowchart();
    fireEvent.click(
      within(cardOf("Fenn asks for help")).getByLabelText(
        "Actions for Fenn asks for help",
      ),
    );
    expect(await menuItems()).toEqual([
      "Open conversation",
      "Add outcome",
      "Delete card",
    ]);
    fireEvent.click(
      screen.getByRole("menuitem", { name: "Open conversation" }),
    );
    expect(push.mock.calls).toEqual([[TALK]]);
  });

  it("asks for a name and adds the outcome to an empty conversation's card", async () => {
    const [fenn, fly] = quietRelay().nodes;
    const talk = {
      ...fenn!,
      conversation: { ...fenn!.conversation!, takesOutcomes: true },
    };
    const before = questOf([talk, fly!], [path("plain", "fenn", "fly")]);
    stored = before;
    await renderFlowchart();
    fireEvent.click(within(card("fenn")).getByLabelText("Add outcome"));
    fireEvent.change(await screen.findByLabelText("Name"), {
      target: { value: "Agrees" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));

    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({
      newOutcomes: [{ nodeId: "fenn", name: "Agrees" }],
      paths: [{ fromNodeId: "fenn", toNodeId: "fly" }],
      deletePathIds: ["plain"],
    });
    expect(within(card("fenn")).getByText("Agrees")).toBeInTheDocument();

    const request = vi.fn<typeof fetch>(async () => {
      stored = before;
      return Response.json([]);
    });
    vi.stubGlobal("fetch", request);
    fireEvent.click(button("Undo"));
    await waitFor(() =>
      expect(within(card("fenn")).queryByText("Agrees")).toBeNull(),
    );
    expect(request.mock.calls.map(([url]) => String(url))).toEqual([
      expect.stringMatching(/\/projects\/reach\/history\/entry-1\/undo$/),
    ]);
  });

  it("opens a conversation with lines where nothing follows yet, to add an outcome", async () => {
    await renderFlowchart();
    fireEvent.click(
      within(cardOf("Sable on the channel")).getByLabelText("Add outcome"),
    );
    expect(push.mock.calls).toEqual([
      [
        "/projects/reach/quests/conversations/sable-on-the-channel?part=line-threat",
      ],
    ]);
    fireEvent.click(
      within(cardOf("Fenn asks for help")).getByLabelText("Add outcome"),
    );
    expect(push).toHaveBeenLastCalledWith(TALK);
    expect(sent).toEqual([]);
  });

  it("offers no outcome to add in a read-only world", async () => {
    await renderFlowchart({ readOnly: true });
    expect(screen.queryByLabelText("Add outcome")).toBeNull();
  });

  it("offers the kinds of card to add on a right click of empty space", async () => {
    await renderFlowchart();
    fireEvent.contextMenu(document.querySelector(".react-flow__pane")!);
    expect(await menuItems()).toEqual([
      "Step",
      "Choice",
      "Conversation",
      "Ending",
    ]);
  });

  it("puts a new card where the person chose, even with little room above the next card", async () => {
    await renderFlowchart();
    // "Job refused" starts at 386, a little below the card's own height.
    fireEvent.contextMenu(document.querySelector(".react-flow__pane")!, {
      clientX: 300,
      clientY: 320,
    });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Step" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    // The card's connection point is at the pointer, 38 below its top.
    expect(sent[0]).toMatchObject({ nodes: [{ x: 300, y: 282 }] });
  });

  it("has no menu for a reader on a card without a conversation", async () => {
    await renderFlowchart({ readOnly: true });
    const step = cardOf("Fly to Relay Nine");
    // True when nothing took the browser's own menu away.
    expect(fireEvent.contextMenu(step)).toBe(true);
    expect(within(step).queryByLabelText(/^Actions for/)).toBeNull();
  });
});
