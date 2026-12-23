import {
  QUEST_LIMITS,
  type Conversation,
  type ConversationLine,
  type ConversationLineChange,
  type ConversationLineInput,
  type ConversationLineKind,
} from "@loreum/types";
import { ApiError } from "@/lib/api";
import {
  UNDO_LIMIT,
  dropLatestDone,
  dropLatestUndone,
  markUndone,
  recordChange,
  type UndoStacks,
} from "@/lib/timeline-chart/undo";
import {
  addLineChange,
  applyLineChange,
  deletionOf,
  likelySpeaker,
  lineTree,
  newLineId,
  type LinePlace,
  type LineTree,
  type SpeakerLookup,
} from "./conversations-tree";

/*
 * The state of one open conversation editor, kept outside React so that text
 * still being typed, saves in flight, and undo keep one order, and saves
 * finish after the page closes.
 *
 * It works as the timeline chart's editor does: a change shows at once,
 * requests run one at a time in the order the changes were made, undo goes
 * through the project history, and redo makes the change again. Text is
 * saved after a pause or on blur, and a new line is first saved once it has
 * text, so an empty one never reaches the history.
 */

/** How long after the last key typed text is saved. */
export const TYPING_PAUSE_MS = 800;

/** Text being typed into a line and not saved yet. */
export interface TypedText {
  lineId: string;
  text?: string;
  direction?: string;
}

export interface EditorNotice {
  id: number;
  message: string;
  tone: "info" | "error";
  /** The notice offers to undo the latest change. */
  canUndo: boolean;
}

export interface EditorSnapshot {
  /** The conversation as last saved; its name, notes, and quests. */
  conversation: Conversation;
  /** The lines with every change made so far, and the new line. */
  lines: readonly ConversationLine[];
  tree: LineTree;
  /** The line that was just added and has no text yet. */
  newLineId: string | null;
  saving: boolean;
  canUndo: boolean;
  canRedo: boolean;
  /** Changes that couldn't be saved and no longer show. */
  failed: { changes: ConversationLineChange[]; message: string } | null;
  notice: EditorNotice | null;
}

/** Where an editor saves. */
export interface ConversationStorage {
  saveLines: (
    change: ConversationLineChange,
  ) => Promise<{ conversation: Conversation; historyEntryId: string | null }>;
  undo: (historyEntryId: string) => Promise<void>;
  reload: () => Promise<Conversation>;
  /** Keeps unsaved changes in this browser until they are saved. */
  writeDraft: (changes: ConversationLineChange[]) => void;
  clearDraft: () => void;
}

export interface EditorOptions {
  conversation: Conversation;
  storage: ConversationStorage;
  speakerOf: SpeakerLookup;
  /** Unsaved changes from an earlier visit, offered for saving again. */
  draft?: ConversationLineChange[];
}

type LineFields = Omit<
  ConversationLineInput,
  "id" | "kind" | "parentId" | "sortOrder"
>;

interface SavedChange {
  change: ConversationLineChange;
  historyEntryId: string;
}

export interface ConversationEditor {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => EditorSnapshot;
  /** Separate from the snapshot, so typing doesn't render every line. */
  getTyping: () => TypedText | null;
  type: (lineId: string, fields: Omit<TypedText, "lineId">) => void;
  /** Saves typed text now, as on blur. Emptied text waits. */
  flush: () => void;
  /**
   * Finishes with the line being written: saves its text, puts back text
   * that was emptied, and drops a new line that has none.
   */
  leave: () => void;
  /** Shows a new line at a place; null when the conversation is full. */
  addLine: (kind: ConversationLineKind, place: LinePlace) => string | null;
  setNewLineKind: (kind: ConversationLineKind) => void;
  /** Adds a jump. An empty new line is dropped. */
  addJump: (place: LinePlace, goesToId: string) => string;
  /** Changes a line's fields other than typed text. */
  update: (lineId: string, fields: LineFields) => void;
  change: (change: ConversationLineChange) => void;
  /** Deletes a line and everything under it. */
  remove: (lineId: string) => void;
  undo: () => void;
  redo: () => void;
  retry: () => void;
  discardFailed: () => void;
  dismissNotice: () => void;
  /** Replaces what is saved, after the name or notes change. */
  replaceSaved: (conversation: Conversation) => void;
  /** Resolves once everything asked for so far is saved or has failed. */
  idle: () => Promise<void>;
}

function failure(error: unknown, action: string): string {
  return error instanceof ApiError && error.message
    ? `Couldn't ${action}: ${error.message}`
    : `Couldn't ${action}. Check your connection and try again.`;
}

const isBlank = (text: string | undefined) =>
  text !== undefined && text.trim() === "";

/** What an earlier failed change still has to say after a newer one. */
function withoutSuperseded(
  changes: readonly ConversationLineChange[],
  newer: ConversationLineChange,
): ConversationLineChange[] {
  const newerFields = new Map(
    (newer.lines ?? []).map((input) => [input.id, Object.keys(input)]),
  );
  return changes.flatMap((change) => {
    const lines = (change.lines ?? []).flatMap((input) => {
      const replaced = newerFields.get(input.id);
      // A line's creation stays whole; its other fields are still needed.
      if (!replaced || input.kind) return [input];
      const rest = Object.entries(input).filter(
        ([field]) => field === "id" || !replaced.includes(field),
      );
      return rest.length > 1
        ? [Object.fromEntries(rest) as unknown as ConversationLineInput]
        : [];
    });
    return lines.length > 0 || change.deleteLineIds?.length
      ? [{ ...change, ...(change.lines && { lines }) }]
      : [];
  });
}

export function createConversationEditor({
  conversation,
  storage,
  speakerOf,
  draft,
}: EditorOptions): ConversationEditor {
  let saved = conversation;
  /** Changes shown and not saved yet, oldest first. */
  let pending: ConversationLineChange[] = [];
  let newLine: { line: ConversationLine; place: LinePlace } | null = null;
  let typing: TypedText | null = null;
  let stacks: UndoStacks<SavedChange> = { done: [], undone: [] };
  let failed: EditorSnapshot["failed"] = draft?.length
    ? {
        changes: draft,
        message: "Some changes from your last visit weren't saved.",
      }
    : null;
  let notice: EditorNotice | null = null;
  let noticeId = 0;
  let queue: Promise<void> = Promise.resolve();
  let pause: ReturnType<typeof setTimeout> | undefined;
  let draftStored = failed !== null;
  const listeners = new Set<() => void>();

  const speaker: SpeakerLookup = (id) =>
    speakerOf(id) ??
    saved.lines.find((line) => line.speaker?.id === id)?.speaker ??
    null;

  /** The lines with every change made so far, without the new line. */
  const currentLines = () =>
    pending.reduce(
      (lines, change) => applyLineChange(lines, change, speaker),
      saved.lines,
    );

  /** The change that saves the typed text, or null when nothing changed. */
  const typedChange = (
    lines: readonly ConversationLine[],
  ): ConversationLineChange | null => {
    if (!typing) return null;
    const { lineId, text, direction } = typing;
    const line = lines.find((l) => l.id === lineId);
    if (!line) return null;
    const input: ConversationLineInput = { id: lineId };
    if (text !== undefined && !isBlank(text) && text !== line.text) {
      input.text = text;
    }
    if (direction !== undefined) {
      const said = direction.trim() || null;
      if (said !== line.direction) input.direction = said;
    }
    return Object.keys(input).length > 1 ? { lines: [input] } : null;
  };

  /** The new line with what is typed into it. */
  const writtenNewLine = () => {
    if (!newLine) return null;
    const { line, place } = newLine;
    if (typing?.lineId !== line.id) return { line, place };
    return {
      line: {
        ...line,
        text: typing.text ?? line.text,
        direction:
          typing.direction === undefined
            ? line.direction
            : typing.direction.trim() || null,
      },
      place,
    };
  };

  /** The change that saves the new line, or null while it has no text. */
  const newLineChange = (
    lines: readonly ConversationLine[],
  ): ConversationLineChange | null => {
    const written = writtenNewLine();
    if (!written || isBlank(written.line.text)) return null;
    const { line, place } = written;
    return addLineChange(
      lineTree(lines),
      {
        id: line.id,
        kind: line.kind,
        text: line.text,
        ...(line.speaker && { speakerId: line.speaker.id }),
        ...(line.direction && { direction: line.direction }),
        ...(line.onlyIf.length > 0 && { onlyIf: line.onlyIf }),
        ...(line.makesTrue.length > 0 && { makesTrue: line.makesTrue }),
      },
      place,
    );
  };

  /** Whether there is a change to undo, saved or not. */
  const hasWork = () => {
    if (stacks.done.length > 0 || pending.length > 0) return true;
    const lines = currentLines();
    return typedChange(lines) !== null || newLineChange(lines) !== null;
  };

  const build = (): EditorSnapshot => {
    let lines = currentLines();
    if (newLine) {
      const { line, place } = newLine;
      const placed = addLineChange(
        lineTree(lines),
        { id: line.id, kind: line.kind },
        place,
      );
      const [{ sortOrder }] = placed.lines as [ConversationLineInput];
      lines = applyLineChange(lines, placed, speaker).map((l) =>
        l.id === line.id
          ? { ...line, parentId: place.parentId, sortOrder: sortOrder ?? 0 }
          : l,
      );
    }
    return {
      conversation: saved,
      lines,
      tree: lineTree(lines),
      newLineId: newLine?.line.id ?? null,
      saving: pending.length > 0,
      canUndo: hasWork(),
      canRedo: stacks.undone.length > 0,
      failed,
      notice,
    };
  };

  let snapshot = build();

  const storeUnsaved = () => {
    const lines = currentLines();
    const written = newLineChange(lines) ?? typedChange(lines);
    const unsaved = [
      ...(failed?.changes ?? []),
      ...pending,
      ...(written ? [written] : []),
    ];
    if (unsaved.length > 0) {
      storage.writeDraft(unsaved);
      draftStored = true;
    } else if (draftStored) {
      storage.clearDraft();
      draftStored = false;
    }
  };

  const emit = () => {
    snapshot = build();
    storeUnsaved();
    listeners.forEach((listener) => listener());
  };

  const notify = (
    message: string,
    tone: EditorNotice["tone"],
    canUndo = false,
  ) => {
    noticeId += 1;
    notice = { id: noticeId, message, tone, canUndo };
  };

  const enqueue = (task: () => Promise<void>) => {
    queue = queue.then(task);
  };

  /** Shows what is saved after a failure left it unknown. */
  const reload = async () => {
    try {
      saved = await storage.reload();
    } catch {
      // Still offline: what was last saved is the best known.
    }
  };

  /**
   * Takes back a change that couldn't be saved, with every change after it,
   * since those were made to lines that included it. Text being typed stays
   * in its line while the line is still there.
   */
  const rollBack = async (error: unknown) => {
    const changes = [...(failed?.changes ?? []), ...pending];
    const before = currentLines();
    pending = [];
    await reload();
    const has = (id: string | null) =>
      id === null || saved.lines.some((line) => line.id === id);
    if (newLine && !has(newLine.place.parentId)) {
      const lost = newLineChange(before);
      if (lost) changes.push(lost);
      newLine = null;
      typing = null;
    } else if (typing && !newLine && !has(typing.lineId)) {
      const lost = typedChange(before);
      if (lost) changes.push(lost);
      typing = null;
    }
    failed = { changes, message: failure(error, "save your latest changes") };
  };

  const send = (change: ConversationLineChange) => {
    pending = [...pending, change];
    enqueue(async () => {
      // Rolled back with a change before it.
      if (!pending.includes(change)) return;
      try {
        const { conversation: answer, historyEntryId } =
          await storage.saveLines(change);
        saved = answer;
        pending = pending.filter((other) => other !== change);
        if (historyEntryId) {
          stacks = recordChange(stacks, { change, historyEntryId });
        }
      } catch (error) {
        await rollBack(error);
      }
      emit();
    });
  };

  const commit = (change: ConversationLineChange) => {
    if (failed) {
      const changes = withoutSuperseded(failed.changes, change);
      failed = changes.length > 0 ? { ...failed, changes } : null;
    }
    send(change);
  };

  const flush = () => {
    clearTimeout(pause);
    const lines = currentLines();
    if (newLine) {
      const change = newLineChange(lines);
      if (!change) return;
      newLine = null;
      typing = null;
      commit(change);
    } else if (typing) {
      const change = typedChange(lines);
      // Emptied text stays empty until the author leaves the line.
      typing = isBlank(typing.text)
        ? { lineId: typing.lineId, text: typing.text }
        : null;
      if (!change && typing) return;
      if (change) commit(change);
    } else {
      return;
    }
    emit();
  };

  const leave = () => {
    flush();
    if (!newLine && !typing) return;
    newLine = null;
    typing = null;
    emit();
  };

  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => snapshot,
    getTyping: () => typing,

    type: (lineId, fields) => {
      if (typing && typing.lineId !== lineId) leave();
      typing = { ...typing, ...fields, lineId };
      clearTimeout(pause);
      pause = setTimeout(flush, TYPING_PAUSE_MS);
      storeUnsaved();
      // The lines stay the same until the text is saved, so only the first
      // key of an edit changes the snapshot.
      if (!snapshot.canUndo && hasWork()) {
        snapshot = { ...snapshot, canUndo: true };
      }
      listeners.forEach((listener) => listener());
    },
    flush,
    leave,

    addLine: (kind, place) => {
      leave();
      if (snapshot.lines.length >= QUEST_LIMITS.lines) {
        notify(
          `A conversation holds at most ${QUEST_LIMITS.lines.toLocaleString("en-US")} lines.`,
          "error",
        );
        emit();
        return null;
      }
      const lineId = newLineId();
      newLine = { place, line: blankLine(lineId, kind, place) };
      emit();
      return lineId;
    },

    setNewLineKind: (kind) => {
      if (!newLine) return;
      const { line, place } = newLine;
      newLine = {
        place,
        line: {
          ...blankLine(line.id, kind, place),
          onlyIf: line.onlyIf,
          makesTrue: line.makesTrue,
        },
      };
      if (typing) typing = { lineId: line.id, text: typing.text };
      emit();
    },

    addJump: (place, goesToId) => {
      leave();
      const id = newLineId();
      commit(
        addLineChange(
          lineTree(currentLines()),
          { id, kind: "JUMP", goesToId },
          place,
        ),
      );
      emit();
      return id;
    },

    update: (lineId, { speakerId, ...fields }) => {
      if (newLine?.line.id === lineId) {
        newLine = {
          ...newLine,
          line: {
            ...newLine.line,
            ...fields,
            ...(speakerId !== undefined && {
              speaker: speakerId === null ? null : speaker(speakerId),
            }),
          },
        };
        emit();
        return;
      }
      flush();
      commit({
        lines: [
          {
            id: lineId,
            ...fields,
            ...(speakerId !== undefined && { speakerId }),
          },
        ],
      });
      emit();
    },

    change: (change) => {
      leave();
      commit(change);
      emit();
    },

    remove: (lineId) => {
      if (newLine?.line.id === lineId) {
        newLine = null;
        typing = null;
        clearTimeout(pause);
        emit();
        return;
      }
      const { ids } = deletionOf(snapshot.tree, lineId);
      if (typing && ids.has(typing.lineId)) typing = null;
      leave();
      commit({ deleteLineIds: [lineId] });
      enqueue(async () => {
        if (failed) return;
        notify("Deleted.", "info", true);
        emit();
      });
      emit();
    },

    undo: () => {
      leave();
      enqueue(async () => {
        const latest = stacks.done.at(-1);
        if (!latest) return;
        try {
          await storage.undo(latest.historyEntryId);
          stacks = markUndone(stacks);
          notice = null;
        } catch (error) {
          stacks = dropLatestDone(stacks);
          notify(failure(error, "undo that change"), "error");
        }
        await reload();
        emit();
      });
    },

    redo: () => {
      leave();
      enqueue(async () => {
        const latest = stacks.undone.at(-1);
        if (!latest) return;
        try {
          const { conversation: answer, historyEntryId } =
            await storage.saveLines(latest.change);
          saved = answer;
          stacks = dropLatestUndone(stacks);
          if (historyEntryId) {
            stacks = {
              ...stacks,
              done: [
                ...stacks.done,
                { change: latest.change, historyEntryId },
              ].slice(-UNDO_LIMIT),
            };
          }
        } catch (error) {
          stacks = dropLatestUndone(stacks);
          notify(failure(error, "redo that change"), "error");
          await reload();
        }
        emit();
      });
    },

    retry: () => {
      const changes = failed?.changes ?? [];
      failed = null;
      changes.forEach(send);
      flush();
      emit();
    },
    discardFailed: () => {
      failed = null;
      emit();
    },
    dismissNotice: () => {
      notice = null;
      emit();
    },
    replaceSaved: (answer) => {
      saved = answer;
      emit();
    },
    idle: async () => {
      // A task may add another, such as a failure that is retried.
      let last;
      do {
        last = queue;
        await last;
      } while (last !== queue);
    },
  };

  function blankLine(
    id: string,
    kind: ConversationLineKind,
    place: LinePlace,
  ): ConversationLine {
    return {
      id,
      kind,
      parentId: place.parentId,
      sortOrder: 0,
      text: "",
      speaker:
        kind === "LINE"
          ? likelySpeaker(lineTree(currentLines()), place.parentId)
          : null,
      direction: null,
      onlyIf: [],
      makesTrue: [],
      goesToId: null,
    };
  }
}

const isStringList = (value: unknown) =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

/** Whether a stored draft is a list of changes, as this editor writes. */
export function isLineChanges(
  value: unknown,
): value is ConversationLineChange[] {
  return (
    Array.isArray(value) &&
    value.every((change: unknown) => {
      if (change === null || typeof change !== "object") return false;
      const { lines = [], deleteLineIds = [] } = change as Record<
        string,
        unknown
      >;
      return (
        isStringList(deleteLineIds) &&
        Array.isArray(lines) &&
        lines.every(
          (line: unknown) =>
            line !== null &&
            typeof line === "object" &&
            typeof (line as { id?: unknown }).id === "string",
        )
      );
    })
  );
}
