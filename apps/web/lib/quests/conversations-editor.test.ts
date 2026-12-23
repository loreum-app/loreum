import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Conversation, ConversationLineChange } from "@loreum/types";
import { ApiError } from "@/lib/api";
import {
  createConversationEditor,
  type ConversationStorage,
} from "./conversations-editor";
import { applyLineChange } from "./conversations-tree";
import {
  FENN,
  SABLE,
  conversationFixture,
  lineFixture,
} from "./conversations-test-fixtures";

/** An API that applies changes in memory and answers when told to. */
function fakeServer(start: Conversation = conversationFixture()) {
  let conversation = start;
  const sent: ConversationLineChange[] = [];
  const undone: string[] = [];
  const before = new Map<string, Conversation>();
  let gate: Promise<void> = Promise.resolve();
  let failNext: Error | null = null;
  const storage: ConversationStorage = {
    saveLines: async (change) => {
      sent.push(change);
      await gate;
      if (failNext) {
        const error = failNext;
        failNext = null;
        throw error;
      }
      const historyEntryId = `entry-${sent.length}`;
      before.set(historyEntryId, conversation);
      conversation = {
        ...conversation,
        lines: applyLineChange(conversation.lines, change, (id) =>
          id === SABLE.id ? SABLE : FENN,
        ),
      };
      return { conversation, historyEntryId };
    },
    undo: async (entryId) => {
      undone.push(entryId);
      conversation = before.get(entryId)!;
    },
    reload: async () => conversation,
    writeDraft: vi.fn(),
    clearDraft: vi.fn(),
  };
  return {
    storage,
    sent,
    undone,
    saved: () => conversation,
    failNext: (error: Error) => {
      failNext = error;
    },
    /** Holds answers until the returned function runs. */
    hold: () => {
      let release = () => {};
      gate = new Promise((resolve) => {
        release = resolve;
      });
      return release;
    },
  };
}

function setup(start?: Conversation, draft?: ConversationLineChange[]) {
  const server = fakeServer(start);
  const editor = createConversationEditor({
    conversation: server.saved(),
    storage: server.storage,
    speakerOf: (id) => (id === SABLE.id ? SABLE : FENN),
    draft,
  });
  const textOf = (id: string) =>
    editor.getSnapshot().lines.find((line) => line.id === id)?.text;
  return { editor, server, textOf };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("typing", () => {
  it("saves text once, after a pause", async () => {
    const { editor, server } = setup();
    editor.type("go", { text: "We’ll" });
    await vi.advanceTimersByTimeAsync(400);
    editor.type("go", { text: "We’ll do it." });
    await vi.advanceTimersByTimeAsync(400);
    expect(server.sent).toEqual([]);
    await vi.advanceTimersByTimeAsync(800);
    expect(server.sent).toEqual([
      { lines: [{ id: "go", text: "We’ll do it." }] },
    ]);
    expect(editor.getSnapshot().saving).toBe(false);
  });

  it("saves at once on blur, and only what changed", async () => {
    const { editor, server } = setup();
    editor.type("sable-line", {
      text: "Sable happened.",
      direction: "lowering his voice",
    });
    editor.flush();
    editor.flush();
    await editor.idle();
    expect(server.sent).toEqual([
      { lines: [{ id: "sable-line", text: "Sable happened." }] },
    ]);
  });

  it("saves nothing when the text ends up as it was", async () => {
    const { editor, server } = setup();
    editor.type("go", { text: "We’ll go!" });
    editor.type("go", { text: "We’ll go." });
    editor.flush();
    await editor.idle();
    expect(server.sent).toEqual([]);
  });

  it("puts the saved text back when a line is left empty", async () => {
    const { editor, server, textOf } = setup();
    editor.type("go", { text: "" });
    expect(editor.getTyping()).toEqual({ lineId: "go", text: "" });
    editor.leave();
    await editor.idle();
    expect(editor.getTyping()).toBeNull();
    expect(textOf("go")).toBe("We’ll go.");
    expect(server.sent).toEqual([]);
  });

  it("saves the text before a change made after it", async () => {
    const { editor, server } = setup();
    editor.type("dock", { text: "Dock five." });
    editor.change({ lines: [{ id: "dock", speakerId: "sable" }] });
    await editor.idle();
    expect(server.sent).toEqual([
      { lines: [{ id: "dock", text: "Dock five." }] },
      { lines: [{ id: "dock", speakerId: "sable" }] },
    ]);
  });
});

describe("a new line", () => {
  it("is shown at once and saved with its text as one change", async () => {
    const { editor, server } = setup();
    const id = editor.addLine("REPLY", {
      parentId: "relay",
      afterId: "refuse",
    })!;
    expect(editor.getSnapshot().newLineId).toBe(id);
    expect(editor.getSnapshot().lines.at(-1)).toMatchObject({
      id,
      kind: "REPLY",
      parentId: "relay",
      text: "",
    });
    editor.flush();
    expect(server.sent).toEqual([]);
    editor.type(id, { text: "Who else knows?" });
    editor.flush();
    await editor.idle();
    expect(server.sent).toEqual([
      {
        lines: [
          {
            id,
            kind: "REPLY",
            text: "Who else knows?",
            parentId: "relay",
            sortOrder: 4,
          },
        ],
      },
    ]);
    expect(editor.getSnapshot().newLineId).toBeNull();
  });

  it("is dropped when it is left without text", async () => {
    const { editor, server } = setup();
    editor.addLine("REPLY", { parentId: "relay" });
    editor.leave();
    await editor.idle();
    expect(editor.getSnapshot().lines).toEqual(server.saved().lines);
    expect(server.sent).toEqual([]);
  });

  it("keeps the speaker and conditions chosen before its text was typed", async () => {
    const { editor, server } = setup(
      conversationFixture({ lines: [lineFixture("REPLY", "r", "x", "Hm")] }),
    );
    const id = editor.addLine("LINE", { parentId: "r" })!;
    editor.update(id, { speakerId: "sable", makesTrue: ["Paid"] });
    editor.type(id, { text: "Fine.", direction: "sighing" });
    editor.leave();
    await editor.idle();
    expect(server.sent).toEqual([
      {
        lines: [
          {
            id,
            kind: "LINE",
            text: "Fine.",
            speakerId: "sable",
            direction: "sighing",
            makesTrue: ["Paid"],
            parentId: "r",
            sortOrder: 0,
          },
        ],
      },
    ]);
  });

  it("can become another kind while it is empty", async () => {
    const { editor, server } = setup(
      conversationFixture({ lines: [lineFixture("LINE", "a", null, "Hm")] }),
    );
    const id = editor.addLine("REPLY", { parentId: "a" })!;
    editor.setNewLineKind("ENDING");
    editor.type(id, { text: "Leaves" });
    editor.leave();
    await editor.idle();
    expect(server.sent).toEqual([
      {
        lines: [
          { id, kind: "ENDING", text: "Leaves", parentId: "a", sortOrder: 0 },
        ],
      },
    ]);
  });

  it("isn't added to a conversation that is full", () => {
    const lines = Array.from({ length: 1000 }, (_, i) =>
      lineFixture("LINE", `l${i}`, null, "x", { sortOrder: i }),
    );
    const { editor } = setup(conversationFixture({ lines }));
    expect(editor.addLine("LINE", { parentId: null })).toBeNull();
    expect(editor.getSnapshot().notice?.message).toBe(
      "A conversation holds at most 1,000 lines.",
    );
  });
});

describe("saving", () => {
  it("shows each change at once and sends them one at a time, in order", async () => {
    const { editor, server, textOf } = setup();
    const release = server.hold();
    editor.change({ lines: [{ id: "go", text: "One" }] });
    editor.change({ lines: [{ id: "go", text: "Two" }] });
    await vi.advanceTimersByTimeAsync(0);
    expect(textOf("go")).toBe("Two");
    expect(editor.getSnapshot().saving).toBe(true);
    expect(server.sent).toHaveLength(1);
    release();
    await editor.idle();
    expect(server.sent.map((change) => change.lines![0]!.text)).toEqual([
      "One",
      "Two",
    ]);
    expect(textOf("go")).toBe("Two");
    expect(editor.getSnapshot().saving).toBe(false);
  });

  it("rolls back a failed save with the changes waiting after it, and says why", async () => {
    const { editor, server, textOf } = setup();
    server.failNext(new ApiError(400, null, "That line can't follow a reply."));
    editor.change({ lines: [{ id: "go", text: "One" }] });
    editor.change({ lines: [{ id: "go", text: "Two" }] });
    await editor.idle();
    expect(textOf("go")).toBe("We’ll go.");
    expect(server.sent).toHaveLength(1);
    expect(editor.getSnapshot().failed).toEqual({
      changes: [
        { lines: [{ id: "go", text: "One" }] },
        { lines: [{ id: "go", text: "Two" }] },
      ],
      message:
        "Couldn't save your latest changes: That line can't follow a reply.",
    });
  });

  it("makes the failed changes again, in order, on a second try", async () => {
    const { editor, server, textOf } = setup();
    server.failNext(new TypeError("Failed to fetch"));
    editor.change({ lines: [{ id: "go", text: "One" }] });
    editor.type("go", { text: "Two" });
    await editor.idle();
    expect(editor.getSnapshot().failed?.message).toBe(
      "Couldn't save your latest changes. Check your connection and try again.",
    );
    editor.retry();
    await editor.idle();
    expect(textOf("go")).toBe("Two");
    expect(editor.getSnapshot().failed).toBeNull();
    expect(server.saved().lines.find((l) => l.id === "go")?.text).toBe("Two");
  });
});

describe("unsaved work kept in the browser", () => {
  it("is stored until it is saved, and then removed", async () => {
    const { editor, server } = setup();
    editor.type("go", { text: "One" });
    expect(server.storage.writeDraft).toHaveBeenLastCalledWith([
      { lines: [{ id: "go", text: "One" }] },
    ]);
    editor.flush();
    expect(server.storage.clearDraft).not.toHaveBeenCalled();
    await editor.idle();
    expect(server.storage.clearDraft).toHaveBeenCalled();
  });

  it("is offered again on the next visit without being saved by itself", async () => {
    const { editor, server, textOf } = setup(undefined, [
      { lines: [{ id: "go", text: "One" }] },
    ]);
    expect(textOf("go")).toBe("We’ll go.");
    expect(editor.getSnapshot().failed?.message).toBe(
      "Some changes from your last visit weren't saved.",
    );
    editor.retry();
    await editor.idle();
    expect(server.sent).toEqual([{ lines: [{ id: "go", text: "One" }] }]);
  });

  it("is removed when the author discards it", () => {
    const { editor, server } = setup(undefined, [{ deleteLineIds: ["go"] }]);
    editor.discardFailed();
    expect(editor.getSnapshot().failed).toBeNull();
    expect(server.storage.clearDraft).toHaveBeenCalled();
  });
});

describe("undo and redo", () => {
  it("undoes the latest change through the history and makes it again on redo", async () => {
    const { editor, server, textOf } = setup();
    expect(editor.getSnapshot().canUndo).toBe(false);
    editor.change({ lines: [{ id: "go", text: "One" }] });
    editor.change({ lines: [{ id: "go", text: "Two" }] });
    editor.undo();
    await editor.idle();
    expect(server.undone).toEqual(["entry-2"]);
    expect(textOf("go")).toBe("One");
    expect(editor.getSnapshot()).toMatchObject({
      canUndo: true,
      canRedo: true,
    });
    editor.redo();
    await editor.idle();
    expect(textOf("go")).toBe("Two");
    expect(editor.getSnapshot().canRedo).toBe(false);
  });

  it("undoes text that was still being typed", async () => {
    const { editor, textOf } = setup();
    editor.type("go", { text: "One" });
    expect(editor.getSnapshot().canUndo).toBe(true);
    editor.undo();
    await editor.idle();
    expect(textOf("go")).toBe("We’ll go.");
  });

  it("forgets what could be redone after a new change", async () => {
    const { editor } = setup();
    editor.change({ lines: [{ id: "go", text: "One" }] });
    editor.undo();
    await editor.idle();
    editor.change({ lines: [{ id: "go", text: "Three" }] });
    await editor.idle();
    expect(editor.getSnapshot().canRedo).toBe(false);
  });

  it("restores a deleted branch from the notice's Undo", async () => {
    const { editor, server } = setup();
    editor.remove("double");
    await editor.idle();
    expect(editor.getSnapshot().lines).toHaveLength(9);
    expect(editor.getSnapshot().notice).toMatchObject({
      message: "Deleted.",
      canUndo: true,
    });
    editor.undo();
    await editor.idle();
    expect(editor.getSnapshot().lines).toEqual(server.saved().lines);
    expect(editor.getSnapshot().lines).toHaveLength(12);
  });

  it("says so when the history refuses an undo", async () => {
    const { editor, server } = setup();
    editor.change({ lines: [{ id: "go", text: "One" }] });
    server.storage.undo = () =>
      Promise.reject(new ApiError(409, null, "It changed since."));
    editor.undo();
    await editor.idle();
    expect(editor.getSnapshot().notice).toMatchObject({
      tone: "error",
      message: "Couldn't undo that change: It changed since.",
    });
    expect(editor.getSnapshot().canUndo).toBe(false);
  });
});
