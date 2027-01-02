import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Quest } from "@loreum/types";
import { api, ApiError, apiWithHistoryEntry } from "@/lib/api";
import { applyChange, type QuestLookups } from "@/lib/quests/changes";
import { connect, pathRows } from "@/lib/quests/flow";
import { quietRelay } from "@/lib/quests/test-fixtures";
import { useQuestEditor } from "./use-quest-editor";

vi.mock("@/lib/api", async (importOriginal) => {
  const request = vi.fn();
  return {
    ...(await importOriginal<typeof import("@/lib/api")>()),
    api: request,
    send: request,
    apiWithHistoryEntry: vi.fn(),
  };
});

const lookups: QuestLookups = {
  entities: new Map(),
  events: new Map(),
  conversations: new Map(),
  factOf: () => null,
  parts: new Map(),
};

const QUEST = "/projects/reach/quests/the-quiet-relay";

/** The quest as the API has it, and the requests it was sent, in order. */
let stored: Quest;
let sent: { path: string; body: unknown }[];
/** Set to refuse the next change. */
let refusal: ApiError | null;
let entries: number;

beforeEach(() => {
  localStorage.clear();
  stored = quietRelay();
  sent = [];
  refusal = null;
  entries = 0;
  vi.mocked(apiWithHistoryEntry).mockImplementation(async (path, options) => {
    const body = JSON.parse(options!.body as string);
    sent.push({ path, body });
    if (refusal) {
      const error = refusal;
      refusal = null;
      throw error;
    }
    stored = applyChange(
      stored,
      path.endsWith("/flow")
        ? { kind: "flow", flow: body }
        : { kind: "details", details: body },
      lookups,
    );
    entries += 1;
    return { data: stored as never, historyEntryId: `entry-${entries}` };
  });
  vi.mocked(api).mockImplementation(async (path, options) => {
    sent.push({ path, body: options?.method ?? "GET" });
    return stored as never;
  });
});

function renderEditor(readOnly = false) {
  const initial = stored;
  return renderHook(() =>
    useQuestEditor({
      projectId: "project-1",
      projectSlug: "reach",
      initial,
      lookups,
      readOnly,
    }),
  );
}

const titleOf = (quest: Quest, id: string) =>
  quest.nodes.find((node) => node.id === id)?.title;

const rename = (id: string, title: string) => ({
  kind: "flow" as const,
  flow: { nodes: [{ id, title }] },
});

describe("editing a quest", () => {
  it("shows a change before it is saved", async () => {
    const { result } = renderEditor();
    act(() => void result.current.change(rename("fly", "Fly out")));

    expect(titleOf(result.current.quest, "fly")).toBe("Fly out");
    expect(titleOf(stored, "fly")).toBe("Fly to Relay Nine");
    await waitFor(() => expect(titleOf(stored, "fly")).toBe("Fly out"));
  });

  it("saves changes one at a time in the order they were made", async () => {
    const { result } = renderEditor();
    act(() => {
      result.current.change(rename("fly", "One"));
      result.current.change({ kind: "details", details: { reward: "Two" } });
      result.current.change(rename("fly", "Three"));
    });

    expect(titleOf(result.current.quest, "fly")).toBe("Three");
    await waitFor(() =>
      expect(sent).toEqual([
        {
          path: `${QUEST}/flow`,
          body: { nodes: [{ id: "fly", title: "One" }] },
        },
        { path: QUEST, body: { reward: "Two" } },
        {
          path: `${QUEST}/flow`,
          body: { nodes: [{ id: "fly", title: "Three" }] },
        },
      ]),
    );
  });

  it("takes back a change that can't be saved, says why, and keeps later ones", async () => {
    refusal = new ApiError(403, null, "This world is read-only.");
    const { result } = renderEditor();
    act(() => {
      result.current.change(rename("fly", "Refused"));
      result.current.change(rename("board", "Kept"));
    });

    await waitFor(() => expect(titleOf(stored, "board")).toBe("Kept"));
    await waitFor(() =>
      expect(titleOf(result.current.quest, "fly")).toBe("Fly to Relay Nine"),
    );
    expect(titleOf(result.current.quest, "board")).toBe("Kept");
    expect(result.current.failed).toEqual([
      {
        id: expect.any(Number),
        message: "Couldn't save your latest changes. This world is read-only.",
        changes: [{ change: rename("fly", "Refused"), sent: false }],
      },
    ]);
    act(() => result.current.retry(result.current.failed[0]!.id));
    await waitFor(() => expect(titleOf(stored, "fly")).toBe("Refused"));
    expect(result.current.failed).toEqual([]);
  });

  it("offers on the next visit what couldn't be saved, until it is discarded", async () => {
    refusal = new ApiError(500, null, "");
    const first = renderEditor();
    act(() => void first.result.current.change(rename("fly", "Fly out")));
    await waitFor(() => expect(first.result.current.failed).toHaveLength(1));
    first.unmount();

    const second = renderEditor();
    expect(titleOf(second.result.current.quest, "fly")).toBe(
      "Fly to Relay Nine",
    );
    expect(second.result.current.failed).toMatchObject([
      {
        message: "Some changes from your last visit weren't saved.",
        changes: [{ change: rename("fly", "Fly out") }],
      },
    ]);
    act(() => second.result.current.discardAll());
    second.unmount();
    expect(renderEditor().result.current.failed).toEqual([]);
  });

  it("doesn't offer a change that was saved just before the page closed", async () => {
    refusal = new ApiError(500, null, "");
    const first = renderEditor();
    act(
      () =>
        void first.result.current.change({
          kind: "details",
          details: { reward: "A ship", giverId: null },
        }),
    );
    await waitFor(() => expect(first.result.current.failed).toHaveLength(1));
    first.unmount();
    stored = { ...stored, reward: "A ship", giver: null };
    expect(renderEditor().result.current.failed).toEqual([]);
  });

  it("forgets a stored change that was saved, even when nothing is edited", async () => {
    refusal = new ApiError(500, null, "");
    const reward = { kind: "details" as const, details: { reward: "A ship" } };
    const first = renderEditor();
    act(() => void first.result.current.change(reward));
    await waitFor(() => expect(first.result.current.failed).toHaveLength(1));
    first.unmount();
    stored = { ...stored, reward: "A ship" };
    renderEditor().unmount();
    // Someone else changes it later.
    stored = { ...stored, reward: "Two ships" };
    expect(renderEditor().result.current.failed).toEqual([]);
  });

  it("keeps unsaved changes for later while the world is read-only", async () => {
    refusal = new ApiError(403, null, "This world is read-only.");
    const first = renderEditor();
    act(() => void first.result.current.change(rename("fly", "Fly out")));
    await waitFor(() => expect(first.result.current.failed).toHaveLength(1));
    first.unmount();
    const reader = renderEditor(true);
    expect(reader.result.current.failed).toEqual([]);
    reader.unmount();
    expect(renderEditor().result.current.failed).toHaveLength(1);
  });

  it("keeps what another tab couldn't save when this one saves", async () => {
    const other = renderEditor();
    const { result } = renderEditor();
    refusal = new ApiError(500, null, "");
    act(() => void other.result.current.change(rename("fly", "Fly out")));
    await waitFor(() => expect(other.result.current.failed).toHaveLength(1));
    act(() => void result.current.change(rename("board", "Kept")));
    await waitFor(() => expect(titleOf(stored, "board")).toBe("Kept"));
    await waitFor(() =>
      expect(titleOf(result.current.quest, "board")).toBe("Kept"),
    );
    expect(renderEditor().result.current.failed).toMatchObject([
      { changes: [{ change: rename("fly", "Fly out") }] },
    ]);
  });

  it("forgets a path that couldn't be saved once its card is deleted", async () => {
    const { result } = renderEditor();
    const deal = pathRows(result.current.quest, "sable").find(
      (row) => row.label === "Offers a deal",
    )!;
    refusal = new ApiError(400, null, "No.");
    act(
      () =>
        void result.current.change({
          kind: "flow",
          flow: connect(deal, "board"),
        }),
    );
    await waitFor(() => expect(result.current.failed).toHaveLength(1));
    act(
      () =>
        void result.current.change({
          kind: "flow",
          flow: { deleteNodeIds: ["board"] },
        }),
    );
    expect(result.current.failed).toEqual([]);
  });

  it("finds a quest whose rename was saved without an answer", async () => {
    const { result } = renderEditor();
    vi.mocked(apiWithHistoryEntry).mockImplementationOnce(async () => {
      stored = { ...stored, name: "The Loud Relay", slug: "the-loud-relay" };
      throw new TypeError("Failed to fetch");
    });
    vi.mocked(api).mockImplementation(async (path) => {
      if (path === "/projects/reach/quests") return [stored] as never;
      if (path === `/projects/reach/quests/${stored.slug}`)
        return stored as never;
      throw new ApiError(404, null, "Quest not found");
    });
    act(
      () =>
        void result.current.change({
          kind: "details",
          details: { name: "The Loud Relay" },
        }),
    );
    await waitFor(() =>
      expect(result.current.quest.slug).toBe("the-loud-relay"),
    );
    expect(result.current.failed).toEqual([]);
    act(() => void result.current.change(rename("fly", "Fly out")));
    await waitFor(() =>
      expect(sent).toEqual([
        {
          path: "/projects/reach/quests/the-loud-relay/flow",
          body: { nodes: [{ id: "fly", title: "Fly out" }] },
        },
      ]),
    );
  });

  it("refuses a card past the limit without sending it", async () => {
    const [node] = stored.nodes;
    stored = {
      ...stored,
      nodes: Array.from({ length: 300 }, (_, i) => ({ ...node!, id: `n${i}` })),
    };
    const { result } = renderEditor();
    let made = true;
    act(() => {
      made = result.current.change({
        kind: "flow",
        flow: { nodes: [{ id: "new-card", kind: "STEP", title: "New" }] },
      });
    });
    expect(made).toBe(false);
    expect(result.current.notice?.message).toBe(
      "A quest holds at most 300 cards.",
    );
    expect(sent).toEqual([]);
  });

  it("keeps nothing of a deleted quest in the browser", async () => {
    const { result, unmount } = renderEditor();
    act(() => void result.current.change(rename("fly", "Fly out")));
    await act(() => result.current.remove());
    act(() => void result.current.change(rename("fly", "Too late")));
    unmount();
    expect(localStorage).toHaveLength(0);
    expect(sent.at(-1)).toEqual({ path: QUEST, body: "DELETE" });
  });

  it("doesn't send a change that needs a card which couldn't be created", async () => {
    refusal = new ApiError(400, null, "Too many cards.");
    const { result } = renderEditor();
    const deal = pathRows(result.current.quest, "sable").find(
      (row) => row.label === "Offers a deal",
    )!;
    act(() => {
      result.current.change({
        kind: "flow",
        flow: { nodes: [{ id: "new-card", kind: "STEP", title: "New" }] },
      });
      result.current.change({ kind: "flow", flow: connect(deal, "new-card") });
    });

    await waitFor(() =>
      expect(result.current.quest.nodes).toHaveLength(stored.nodes.length),
    );
    await waitFor(() =>
      expect(sent.map((request) => request.path)).toEqual([
        `${QUEST}/flow`,
        QUEST,
      ]),
    );
  });
});

describe("undo and redo", () => {
  it("doesn't send an edit to a card that an undo just took away", async () => {
    const { result } = renderEditor();
    act(
      () =>
        void result.current.change({
          kind: "flow",
          flow: { nodes: [{ id: "new-card", kind: "STEP", title: "New" }] },
        }),
    );
    await waitFor(() => expect(titleOf(stored, "new-card")).toBe("New"));
    stored = quietRelay();
    sent = [];
    act(() => {
      result.current.undo();
      result.current.change(rename("new-card", "The vault"));
    });
    await waitFor(() =>
      expect(result.current.failed).toEqual([
        {
          id: expect.any(Number),
          message: "Something these changes are for no longer exists.",
          changes: [{ change: rename("new-card", "The vault"), sent: false }],
        },
      ]),
    );
    expect(sent.map((request) => request.body)).toEqual(["POST", "GET"]);
  });

  it("undoes the latest change through its history entry", async () => {
    const { result } = renderEditor();
    expect(result.current.canUndo).toBe(false);
    act(() => void result.current.change(rename("fly", "Fly out")));
    await waitFor(() => expect(titleOf(stored, "fly")).toBe("Fly out"));
    sent = [];
    stored = quietRelay();
    act(() => result.current.undo());

    await waitFor(() =>
      expect(titleOf(result.current.quest, "fly")).toBe("Fly to Relay Nine"),
    );
    expect(sent).toEqual([
      { path: "/projects/reach/history/entry-1/undo", body: "POST" },
      { path: QUEST, body: "GET" },
    ]);
    expect(result.current.canUndo).toBe(false);
    expect(result.current.canRedo).toBe(true);
  });

  it("redoes a change by making it again", async () => {
    const { result } = renderEditor();
    act(() => void result.current.change(rename("fly", "Fly out")));
    await waitFor(() => expect(titleOf(stored, "fly")).toBe("Fly out"));
    stored = quietRelay();
    act(() => result.current.undo());
    await waitFor(() => expect(result.current.canRedo).toBe(true));
    act(() => result.current.redo());

    await waitFor(() =>
      expect(titleOf(result.current.quest, "fly")).toBe("Fly out"),
    );
    expect(result.current.canRedo).toBe(false);
  });

  it("shows what another author saved, beside a change of its own that waits", async () => {
    const { result } = renderEditor();
    stored = applyChange(stored, rename("board", "Theirs"), lookups);

    act(() => {
      result.current.change(rename("fly", "Mine"));
      void result.current.refresh();
    });

    await waitFor(() =>
      expect(titleOf(result.current.quest, "board")).toBe("Theirs"),
    );
    expect(titleOf(result.current.quest, "fly")).toBe("Mine");
    expect(result.current.canUndo).toBe(true);
  });

  it("keeps words for a card that another author deleted", async () => {
    const { result } = renderEditor();
    stored = applyChange(
      stored,
      { kind: "flow", flow: { deleteNodeIds: ["fly"] } },
      lookups,
    );
    await act(async () => void (await result.current.refresh()));

    act(() => void result.current.change(rename("fly", "Words")));

    await waitFor(() =>
      expect(result.current.failed).toEqual([
        {
          id: expect.any(Number),
          message: "Something these changes are for no longer exists.",
          changes: [{ change: rename("fly", "Words"), sent: false }],
        },
      ]),
    );
  });

  it("loads a renamed quest from its old address after undoing the rename", async () => {
    const { result } = renderEditor();
    // The API gives a renamed quest a new address.
    vi.mocked(apiWithHistoryEntry).mockResolvedValueOnce({
      data: { ...stored, name: "The Loud Relay", slug: "the-loud-relay" },
      historyEntryId: "entry-1",
    });
    act(
      () =>
        void result.current.change({
          kind: "details",
          details: { name: "The Loud Relay" },
        }),
    );
    await waitFor(() =>
      expect(result.current.quest.slug).toBe("the-loud-relay"),
    );
    vi.mocked(api).mockImplementation(async (path) => {
      if (path === "/projects/reach/quests") return [stored] as never;
      if (path === QUEST) return stored as never;
      if (path.endsWith("/undo")) return {} as never;
      throw new ApiError(404, null, "Quest not found");
    });
    act(() => result.current.undo());
    await waitFor(() => expect(result.current.quest).toEqual(stored));
    expect(result.current.notice?.message).toBe("Undone.");
  });
});
