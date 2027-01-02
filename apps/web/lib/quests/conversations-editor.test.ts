import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Conversation, StoryOutcomeInput } from "@loreum/types";
import { ApiError } from "@/lib/api";
import {
  createConversationEditor,
  type ConversationEditor,
  type ConversationStorage,
} from "./conversations-editor";
import type { LineLookups } from "./conversations-tree";
import { yesNo } from "./test-fixtures";
import type { UnsavedChange } from "./change-queue";
import {
  applyConversationChange,
  typedInConversation,
  type ConversationChange,
} from "./conversations-changes";
import {
  FENN,
  SABLE,
  conversationFixture,
  lineFixture,
} from "./conversations-test-fixtures";

const lookups: LineLookups = {
  speakerOf: (id) => (id === SABLE.id ? SABLE : FENN),
  factOf: yesNo,
};

/** An API that applies changes in memory and answers when told to. */
function fakeServer(start: Conversation = conversationFixture()) {
  let conversation = start;
  const sent: ConversationChange[] = [];
  const undone: string[] = [];
  const before = new Map<string, Conversation>();
  let gate: Promise<void> = Promise.resolve();
  let failNext: Error | null = null;
  const storage: ConversationStorage = {
    save: async (_slug, change) => {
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
        ...applyConversationChange(conversation, change, lookups),
        updatedAt: `after ${historyEntryId}`,
      };
      return { data: conversation, historyEntryId };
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
    /** Another author's change. */
    setSaved: (next: Conversation) => {
      conversation = next;
    },
    failNext: (error: Error) => {
      failNext = error;
    },
    /** Makes the next change, and loses the answer that says so. */
    loseNextAnswer: () => {
      const { save } = storage;
      storage.save = async (slug, change) => {
        storage.save = save;
        await save(slug, change);
        throw new TypeError("Failed to fetch");
      };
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

function setup(
  start?: Conversation,
  draft?: UnsavedChange<ConversationChange>[],
) {
  const server = fakeServer(start);
  const editor = createConversationEditor({
    conversation: server.saved(),
    storage: server.storage,
    lookups,
    draft,
  });
  const textOf = (id: string) =>
    editor.getSnapshot().lines.find((line) => line.id === id)?.text;
  return { editor, server, textOf };
}

const paid: StoryOutcomeInput = {
  factId: "Paid",
  operator: "SET",
  value: true,
};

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
    editor.update(id, { speakerId: "sable", outcomes: [paid] });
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
            outcomes: [paid],
            parentId: "r",
            sortOrder: 0,
          },
        ],
      },
    ]);
  });

  it("follows the outcome of a check it was added to", async () => {
    const { editor, server } = setup(
      conversationFixture({
        lines: [
          lineFixture("LINE", "a", null, "Hm"),
          lineFixture("CHECK", "roll", "a", "Charisma"),
        ],
      }),
    );
    const id = editor.addLine("LINE", { parentId: "roll", outcome: "FAIL" })!;
    expect(editor.getSnapshot().tree.byId.get(id)?.outcome).toBe("FAIL");
    editor.type(id, { text: "No." });
    editor.leave();
    await editor.idle();
    expect(server.sent).toEqual([
      {
        lines: [
          {
            id,
            kind: "LINE",
            text: "No.",
            speakerId: "fenn",
            parentId: "roll",
            sortOrder: 1,
            outcome: "FAIL",
          },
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
    expect(server.sent.flatMap(typedInConversation)).toEqual(["One", "Two"]);
    expect(textOf("go")).toBe("Two");
    expect(editor.getSnapshot().saving).toBe(false);
  });

  it("takes back only a refused change and what needs it, and saves the rest", async () => {
    const { editor, server, textOf } = setup();
    server.failNext(new ApiError(400, null, "That character is gone."));
    const release = server.hold();
    const reply = editor.addLine("REPLY", { parentId: "relay" })!;
    editor.type(reply, { text: "Who else knows?" });
    editor.flush();
    const answer = editor.addLine("LINE", { parentId: reply })!;
    editor.type(answer, { text: "Nobody." });
    editor.flush();
    editor.change({ lines: [{ id: "go", text: "Later" }] });
    release();
    await editor.idle();

    expect(textOf("go")).toBe("Later");
    expect(server.saved().lines.find((l) => l.id === "go")?.text).toBe("Later");
    expect(textOf(reply)).toBeUndefined();
    const { failed } = editor.getSnapshot();
    expect(
      failed.map(({ message, changes }) => ({
        message,
        texts: changes.flatMap(({ change }) => typedInConversation(change)),
      })),
    ).toEqual([
      {
        message: "Couldn't save your latest changes. That character is gone.",
        texts: ["Who else knows?", "Nobody."],
      },
    ]);
    editor.discard(failed[0]!.id);
    expect(editor.getSnapshot().failed).toEqual([]);
    expect(textOf("go")).toBe("Later");
  });

  it("keeps two refused changes apart, so one can be discarded alone", async () => {
    const { editor, server } = setup();
    const save = server.storage.save;
    server.storage.save = async (slug, change) =>
      "lines" in change && change.lines?.some((line) => line.id !== "dock")
        ? Promise.reject(new ApiError(400, null, "No."))
        : save(slug, change);
    editor.change({ lines: [{ id: "go", text: "One" }] });
    editor.change({ lines: [{ id: "refuse", text: "Two" }] });
    editor.change({ lines: [{ id: "dock", text: "Three" }] });
    await editor.idle();
    expect(
      editor
        .getSnapshot()
        .failed.map((group) => group.changes.map(({ change }) => change)),
    ).toEqual([
      [{ lines: [{ id: "go", text: "One" }] }],
      [{ lines: [{ id: "refuse", text: "Two" }] }],
    ]);
    expect(server.saved().lines.find((l) => l.id === "dock")?.text).toBe(
      "Three",
    );
  });

  it("drops a refused text that a later change replaced", async () => {
    const { editor, server, textOf } = setup();
    server.failNext(new ApiError(400, null, "No."));
    editor.change({ lines: [{ id: "go", text: "One" }] });
    editor.change({ lines: [{ id: "go", text: "Two" }] });
    await editor.idle();
    expect(textOf("go")).toBe("Two");
    expect(editor.getSnapshot().failed).toEqual([]);
  });

  it("keeps back every waiting change when no answer comes, and makes them again in order", async () => {
    const { editor, server, textOf } = setup();
    server.failNext(new TypeError("Failed to fetch"));
    editor.change({ lines: [{ id: "go", text: "One" }] });
    editor.change({ lines: [{ id: "dock", text: "Two" }] });
    await editor.idle();
    expect(textOf("go")).toBe("We’ll go.");
    const [group, ...others] = editor.getSnapshot().failed;
    expect(others).toEqual([]);
    expect(group).toMatchObject({
      message:
        "Couldn't save your latest changes. Check your connection and try again.",
      changes: [
        { change: { lines: [{ id: "go", text: "One" }] } },
        { change: { lines: [{ id: "dock", text: "Two" }] } },
      ],
    });
    editor.retry(group!.id);
    await editor.idle();
    expect(textOf("go")).toBe("One");
    expect(textOf("dock")).toBe("Two");
    expect(editor.getSnapshot().failed).toEqual([]);
  });

  it("doesn't call a change unsaved when it was saved and only the answer was lost", async () => {
    const { editor, server, textOf } = setup();
    server.loseNextAnswer();
    editor.change({ lines: [{ id: "go", text: "One" }] });
    await editor.idle();
    expect(textOf("go")).toBe("One");
    expect(editor.getSnapshot().failed).toEqual([]);
  });

  it("doesn't call text and conditions in words unsaved when the API stored them trimmed", async () => {
    const { editor, server } = setup();
    server.storage.save = async () => {
      server.setSaved({
        ...server.saved(),
        lines: server
          .saved()
          .lines.map((line) =>
            line.id === "dock"
              ? { ...line, direction: "quietly", makesTrue: ["Paid"] }
              : line,
          ),
      });
      throw new TypeError("Failed to fetch");
    };
    editor.change({
      lines: [
        { id: "dock", direction: " quietly ", makesTrue: ["Paid ", "paid"] },
      ],
    });
    await editor.idle();
    expect(editor.getSnapshot().failed).toEqual([]);
  });

  it("doesn't call changes to facts unsaved when the API has them", async () => {
    const { editor, server } = setup();
    server.loseNextAnswer();
    editor.change({ lines: [{ id: "dock", outcomes: [paid] }] });
    await editor.idle();
    expect(editor.getSnapshot().failed).toEqual([]);
  });

  it("keeps back everything together when the conversation is gone", async () => {
    const { editor, server } = setup();
    const gone = () =>
      Promise.reject(new ApiError(404, null, "Conversation not found"));
    server.storage.save = gone;
    server.storage.reload = gone;
    editor.change({ lines: [{ id: "go", text: "One" }] });
    editor.change({ lines: [{ id: "dock", text: "Two" }] });
    await editor.idle();
    editor.change({ lines: [{ id: "refuse", text: "Three" }] });
    await editor.idle();
    expect(
      editor.getSnapshot().failed.map(({ message, changes }) => ({
        message,
        texts: changes.flatMap(({ change }) => typedInConversation(change)),
      })),
    ).toEqual([
      {
        message: "Couldn't save your latest changes. Conversation not found",
        texts: ["One", "Two", "Three"],
      },
    ]);
  });

  it("stops offering a failed change once the conversation has it", async () => {
    const { editor, server } = setup();
    server.failNext(new TypeError("Failed to fetch"));
    editor.change({ lines: [{ id: "go", text: "One" }] });
    await editor.idle();
    expect(editor.getSnapshot().failed).toHaveLength(1);
    // The same author saved it in another tab.
    server.setSaved({
      ...server.saved(),
      lines: server
        .saved()
        .lines.map((line) =>
          line.id === "go" ? { ...line, text: "One" } : line,
        ),
    });
    editor.change({ lines: [{ id: "dock", text: "Two" }] });
    await editor.idle();
    expect(editor.getSnapshot().failed).toEqual([]);
  });

  it("saves what a check has to reach, and clears it when emptied", async () => {
    const { editor, server } = setup(
      conversationFixture({
        lines: [
          lineFixture("LINE", "a", null, "Hm"),
          lineFixture("CHECK", "roll", "a", "Charisma"),
        ],
      }),
    );
    editor.type("roll", { difficulty: " 13 " });
    editor.leave();
    editor.type("roll", { difficulty: "" });
    editor.leave();
    await editor.idle();
    expect(server.sent).toEqual([
      { lines: [{ id: "roll", difficulty: "13" }] },
      { lines: [{ id: "roll", difficulty: null }] },
    ]);
  });

  it("clears the text of a check and a section when emptied", async () => {
    const { editor, server, textOf } = setup(
      conversationFixture({
        lines: [
          lineFixture("SECTION", "part", null, "The bell"),
          lineFixture("LINE", "a", "part", "Hm"),
          lineFixture("CHECK", "roll", "a", "Charisma"),
        ],
      }),
    );
    editor.type("roll", { text: "" });
    editor.leave();
    editor.type("part", { text: " " });
    editor.leave();
    await editor.idle();
    expect(server.sent).toEqual([
      { lines: [{ id: "roll", text: "" }] },
      { lines: [{ id: "part", text: "" }] },
    ]);
    expect([textOf("roll"), textOf("part")]).toEqual(["", ""]);
  });

  it("names a moved line's outcome again on a retry, though the outcome is the same", async () => {
    const lines = [
      lineFixture("LINE", "a", null, "Hm"),
      lineFixture("CHECK", "one", "a", "Charisma"),
      lineFixture("LINE", "yes", "one", "Fine.", { outcome: "PASS" }),
    ];
    const { editor, server } = setup(conversationFixture({ lines }));
    const change = {
      lines: [
        {
          id: "two",
          kind: "CHECK" as const,
          parentId: "one",
          sortOrder: 0,
          outcome: "PASS" as const,
        },
      ],
    };
    editor.change(change);
    await editor.idle();
    server.failNext(new ApiError(503, null, "Try again."));
    editor.change({ lines: [{ id: "yes", parentId: "two", outcome: "PASS" }] });
    await editor.idle();
    editor.retry(editor.getSnapshot().failed[0]!.id);
    await editor.idle();
    expect(server.sent.at(-1)).toEqual({
      lines: [{ id: "yes", parentId: "two", outcome: "PASS" }],
    });
  });

  it("doesn't add a jump to a conversation that is full", async () => {
    const lines = Array.from({ length: 1000 }, (_, i) =>
      lineFixture("LINE", `l${i}`, null, "x", { sortOrder: i }),
    );
    const { editor, server } = setup(conversationFixture({ lines }));
    expect(
      editor.insert({ kind: "JUMP", goesToId: "l1" }, { parentId: "l3" }),
    ).toBeNull();
    await editor.idle();
    expect(server.sent).toEqual([]);
    expect(editor.getSnapshot().notice?.message).toBe(
      "A conversation holds at most 1,000 lines.",
    );
  });
});

describe("the name and notes", () => {
  it("are saved after the lines before them and undone in the same order", async () => {
    const { editor, server, textOf } = setup();
    editor.change({ lines: [{ id: "go", text: "One" }] });
    await editor.saveDetails({ name: "Fenn begs" });
    expect(server.sent).toEqual([
      { lines: [{ id: "go", text: "One" }] },
      { details: { name: "Fenn begs" } },
    ]);
    editor.undo();
    editor.undo();
    await editor.idle();
    expect(server.undone).toEqual(["entry-2", "entry-1"]);
    expect(editor.getSnapshot().conversation.name).toBe("Fenn asks for help");
    expect(textOf("go")).toBe("We’ll go.");
  });

  it("leave a refused name to the form that sent it", async () => {
    const { editor, server } = setup();
    server.failNext(new ApiError(400, null, "Too long."));
    await expect(editor.saveDetails({ name: "x" })).rejects.toThrow(
      "Too long.",
    );
    expect(editor.getSnapshot().failed).toEqual([]);
    expect(editor.getSnapshot().conversation.name).toBe("Fenn asks for help");
  });
});

describe("a rename whose answer is lost", () => {
  it("counts as saved, and later changes go to the new address", async () => {
    const { editor, server } = setup();
    const { save } = server.storage;
    const slugs: string[] = [];
    server.storage.save = async (slug, change) => {
      slugs.push(slug);
      await save(slug, change);
      server.setSaved({ ...server.saved(), slug: "fenn-begs" });
      if (slugs.length === 1) throw new TypeError("Failed to fetch");
      return { data: server.saved(), historyEntryId: "entry-2" };
    };
    await editor.saveDetails({ name: "Fenn begs" });
    editor.change({ lines: [{ id: "go", text: "One" }] });
    await editor.idle();
    expect(slugs).toEqual(["fenn-asks-for-help", "fenn-begs"]);
    expect(editor.getSnapshot().failed).toEqual([]);
  });
});

describe("deleting the conversation", () => {
  it("waits for the changes before it, and keeps nothing in the browser after", async () => {
    const { editor, server } = setup();
    const release = server.hold();
    const requests: string[] = [];
    editor.change({ lines: [{ id: "go", text: "One" }] });
    const removed = editor.removeConversation(async (slug) => {
      requests.push(`${slug} after ${server.sent.length} save`);
    });
    editor.type("dock", { text: "Never mind" });
    release();
    await removed;
    expect(requests).toEqual(["fenn-asks-for-help after 1 save"]);
    vi.mocked(server.storage.writeDraft).mockClear();
    editor.type("dock", { text: "Still here" });
    editor.leave();
    await editor.idle();
    expect(server.sent).toHaveLength(1);
    expect(server.storage.writeDraft).not.toHaveBeenCalled();
    expect(server.storage.clearDraft).toHaveBeenCalled();
  });
});

describe("unsaved work kept in the browser", () => {
  const unsent = (change: ConversationChange) => ({ change, sent: false });
  const offered = (editor: ConversationEditor) =>
    editor
      .getSnapshot()
      .failed.map(({ message, changes }) => [
        message,
        changes.map(({ change }) => change),
      ]);
  const FROM_LAST_VISIT = "Some changes from your last visit weren't saved.";

  it("is stored until it is saved, and then removed", async () => {
    const { editor, server } = setup();
    vi.mocked(server.storage.writeDraft).mockClear();
    editor.type("go", { text: "One" });
    expect(server.storage.writeDraft).toHaveBeenLastCalledWith([
      unsent({ lines: [{ id: "go", text: "One" }] }),
    ]);
    editor.flush();
    expect(server.storage.writeDraft).not.toHaveBeenCalledWith([]);
    await editor.idle();
    expect(vi.mocked(server.storage.writeDraft).mock.calls.slice(-2)).toEqual([
      [[{ change: { lines: [{ id: "go", text: "One" }] }, sent: true }]],
      [[]],
    ]);
  });

  it("is offered again on the next visit without being saved by itself", async () => {
    const change = { lines: [{ id: "go", text: "One" }] };
    const { editor, server, textOf } = setup(undefined, [unsent(change)]);
    expect(textOf("go")).toBe("We’ll go.");
    expect(offered(editor)).toEqual([[FROM_LAST_VISIT, [change]]]);
    editor.retry(editor.getSnapshot().failed[0]!.id);
    await editor.idle();
    expect(server.sent).toEqual([change]);
  });

  it("isn't offered where the conversation already has it", () => {
    const { editor } = setup(undefined, [
      // Saved, and then replaced by the text after it.
      { change: { lines: [{ id: "go", text: "We’ll" }] }, sent: true },
      { change: { lines: [{ id: "go", text: "We’ll go." }] }, sent: true },
      // Saved, and moved by another author since.
      {
        change: {
          lines: [
            { id: "dock", kind: "LINE", parentId: "ask", sortOrder: 7 },
            { id: "takes", parentId: "ask" },
          ],
        },
        sent: true,
      },
      { change: { deleteLineIds: ["deleted-before"] }, sent: true },
      unsent({ lines: [{ id: "half", text: "All now.", sortOrder: 0 }] }),
    ]);
    expect(offered(editor)).toEqual([
      [FROM_LAST_VISIT, [{ lines: [{ id: "half", text: "All now." }] }]],
    ]);
  });

  it("says when a line it would add may have been deleted, apart from the rest", () => {
    const sentLine: ConversationChange = {
      lines: [{ id: "new-1", kind: "REPLY", parentId: "relay", text: "Who?" }],
    };
    const underIt: ConversationChange = {
      lines: [{ id: "new-2", kind: "LINE", parentId: "new-1", text: "Me." }],
    };
    const other: ConversationChange = {
      lines: [{ id: "new-3", kind: "REPLY", parentId: "relay", text: "Why?" }],
    };
    const { editor } = setup(undefined, [
      { change: sentLine, sent: true },
      unsent(underIt),
      unsent(other),
    ]);
    expect(offered(editor)).toEqual([
      [FROM_LAST_VISIT, [other]],
      [
        "Some of what you added on your last visit isn't here. It wasn't saved, or it was deleted since. Saving it again adds it.",
        [sentLine, underIt],
      ],
    ]);
  });

  it("keeps the text typed into a line that was deleted since", () => {
    const change = { lines: [{ id: "gone", text: "My best line" }] };
    const { editor } = setup(undefined, [unsent(change)]);
    expect(offered(editor)).toEqual([
      ["Something these changes are for no longer exists.", [change]],
    ]);
  });

  it("is removed when the author discards it", () => {
    const { editor, server } = setup(undefined, [
      unsent({ deleteLineIds: ["go"] }),
    ]);
    editor.discardAll();
    expect(editor.getSnapshot().failed).toEqual([]);
    expect(server.storage.writeDraft).toHaveBeenLastCalledWith([]);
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

  it("keeps what is written while an undo takes its line away", async () => {
    const { editor, server } = setup();
    const reply = editor.addLine("REPLY", { parentId: "relay" })!;
    editor.type(reply, { text: "Who else knows?" });
    editor.flush();
    await editor.idle();
    const release = server.hold();
    const undo = server.storage.undo;
    server.storage.undo = async (entryId) => {
      await undo(entryId);
      await new Promise((resolve) => setTimeout(resolve, 10));
    };
    editor.undo();
    editor.change({ lines: [{ id: reply, text: "Who else?" }] });
    const answer = editor.addLine("LINE", { parentId: reply })!;
    editor.type(answer, { text: "Nobody." });
    release();
    await vi.advanceTimersByTimeAsync(20);
    await editor.idle();
    expect(server.sent).toHaveLength(1);
    expect(editor.getSnapshot().newLineId).toBeNull();
    expect(
      editor.getSnapshot().failed.map(({ message, changes }) => ({
        message,
        texts: changes.flatMap(({ change }) => typedInConversation(change)),
      })),
    ).toEqual([
      {
        message: "Something these changes are for no longer exists.",
        texts: ["Who else?", "Nobody."],
      },
    ]);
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

  it("undoes nothing older once a later change was saved without an answer", async () => {
    const { editor, server, textOf } = setup();
    editor.change({ lines: [{ id: "go", text: "One" }] });
    await editor.idle();
    server.loseNextAnswer();
    editor.change({ lines: [{ id: "go", text: "Two" }] });
    await editor.idle();
    expect(textOf("go")).toBe("Two");
    expect(editor.getSnapshot().canUndo).toBe(false);
    editor.undo();
    await editor.idle();
    expect(server.undone).toEqual([]);
  });

  it("shows a line that another author changed, and keeps what is being typed", async () => {
    const { editor, server, textOf } = setup();
    editor.type("go", { text: "Mine" });
    server.setSaved(
      applyConversationChange(
        server.saved(),
        { lines: [{ id: "sable-line", text: "Theirs" }] },
        lookups,
      ),
    );

    await editor.refresh();

    expect(textOf("sable-line")).toBe("Theirs");
    expect(editor.getTyping()).toEqual({ lineId: "go", text: "Mine" });
    editor.flush();
    await editor.idle();
    expect(textOf("go")).toBe("Mine");
    expect(textOf("sable-line")).toBe("Theirs");
  });

  it("can undo and redo again after the connection failed", async () => {
    const { editor, server, textOf } = setup();
    editor.change({ lines: [{ id: "go", text: "One" }] });
    await editor.idle();
    const { undo } = server.storage;
    server.storage.undo = () =>
      Promise.reject(new TypeError("Failed to fetch"));
    editor.undo();
    await editor.idle();
    expect(editor.getSnapshot().notice?.message).toContain(
      "may or may not be undone",
    );
    server.storage.undo = undo;
    editor.undo();
    await editor.idle();
    expect(textOf("go")).toBe("We’ll go.");
    server.failNext(new TypeError("Failed to fetch"));
    editor.redo();
    await editor.idle();
    expect(textOf("go")).toBe("We’ll go.");
    editor.redo();
    await editor.idle();
    expect(textOf("go")).toBe("One");
  });

  it("says so when the history refuses an undo", async () => {
    const { editor, server } = setup();
    editor.change({ lines: [{ id: "go", text: "One" }] });
    server.storage.undo = () =>
      Promise.reject(new ApiError(409, {}, "It changed since."));
    editor.undo();
    await editor.idle();
    expect(editor.getSnapshot().notice).toMatchObject({
      tone: "error",
      message: "Couldn't undo that change. It changed since.",
    });
    expect(editor.getSnapshot().canUndo).toBe(false);
  });
});
