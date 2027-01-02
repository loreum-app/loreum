import type {
  Conversation,
  ConversationLine,
  ConversationLineChange,
  ConversationLineInput,
  ConversationLineKind,
  UpdateConversationRequest,
} from "@loreum/types";
import {
  createChangeQueue,
  TYPING_PAUSE_MS,
  type ChangeQueue,
  type QueueNotice,
  type QueueStorage,
  type UnsavedChange,
  type UnsavedGroup,
} from "./change-queue";
import {
  applyConversationChange,
  CONVERSATION_ROWS,
  pastLineLimit,
  type ConversationChange,
} from "./conversations-changes";
import {
  addLineChange,
  applyLineChange,
  changedLine,
  deletionOf,
  likelySpeaker,
  lineTree,
  newLineId,
  type LinePlace,
  type LineTree,
  type LineLookups,
} from "./conversations-tree";
import { factInputs } from "./story-facts";

/*
 * The state of one open conversation editor: a change queue, with the text
 * still being typed and the new line it may be typed into. Text is saved
 * after a pause or on blur, and a new line is first saved once it has text,
 * so an empty one never reaches the history.
 */

/** Text being typed into a line and not saved yet. */
export interface TypedText {
  lineId: string;
  text?: string;
  direction?: string;
  /** What a CHECK has to reach. */
  difficulty?: string;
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
  failed: readonly UnsavedGroup<ConversationChange>[];
  notice: QueueNotice | null;
}

export type ConversationStorage = QueueStorage<
  Conversation,
  ConversationChange
>;

export interface EditorOptions {
  conversation: Conversation;
  storage: ConversationStorage;
  lookups: LineLookups;
  /** Unsaved changes from an earlier visit, offered for saving again. */
  draft?: readonly UnsavedChange<ConversationChange>[];
}

type LineFields = Omit<
  ConversationLineInput,
  "id" | "kind" | "parentId" | "sortOrder"
>;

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
  /**
   * Saves a new jump, check, or section at once, since each says something
   * before it has text. Null when the conversation is full.
   */
  insert: (
    line: { kind: "JUMP"; goesToId: string } | { kind: "CHECK" | "SECTION" },
    place: LinePlace,
  ) => string | null;
  /** Changes a line's fields other than typed text. */
  update: (lineId: string, fields: LineFields) => void;
  /** False when the conversation is full. */
  change: (change: ConversationLineChange) => boolean;
  /** Deletes a line and everything under it. */
  remove: (lineId: string) => void;
  undo: () => void;
  redo: () => void;
  /** Saves one group of failed changes again. */
  retry: (groupId: number) => void;
  discard: (groupId: number) => void;
  discardAll: () => void;
  dismissNotice: () => void;
  /** Saves the name or notes. Rejects when they aren't saved. */
  saveDetails: (details: UpdateConversationRequest) => Promise<void>;
  /** Shows what others changed (see the queue's refresh). */
  refresh: () => Promise<Conversation>;
  /** Deletes the conversation, once the changes before are saved. */
  removeConversation: (
    request: (slug: string) => Promise<void>,
  ) => Promise<void>;
  /** Resolves once everything asked for so far is saved or has failed. */
  idle: () => Promise<void>;
}

/** A check or a section can have no text, so emptying it is a change. */
const needsText = (line: ConversationLine | undefined) =>
  line?.kind !== "CHECK" && line?.kind !== "SECTION";

const isBlank = (text: string | undefined) =>
  text !== undefined && text.trim() === "";

export function createConversationEditor({
  conversation,
  storage,
  lookups,
  draft,
}: EditorOptions): ConversationEditor {
  let newLine: { line: ConversationLine; place: LinePlace } | null = null;
  let typing: TypedText | null = null;
  let pause: ReturnType<typeof setTimeout> | undefined;

  /** Finds a speaker among the characters, or in lines already spoken. */
  const lookupsIn = (lines: readonly ConversationLine[]): LineLookups => ({
    ...lookups,
    speakerOf: (id) =>
      lookups.speakerOf(id) ??
      lines.find((line) => line.speaker?.id === id)?.speaker ??
      null,
  });

  /** The change that saves the typed text, or null when nothing changed. */
  const typedChange = (
    lines: readonly ConversationLine[],
  ): ConversationLineChange | null => {
    if (!typing) return null;
    const { lineId, text, direction, difficulty } = typing;
    // The line can be gone: then everything typed counts as a change.
    const line = lines.find((l) => l.id === lineId);
    const input: ConversationLineInput = { id: lineId };
    if (text !== undefined && text !== line?.text) {
      if (!isBlank(text)) input.text = text;
      else if (!needsText(line) && line?.text) input.text = "";
    }
    if (direction !== undefined) {
      const said = direction.trim() || null;
      if (said !== (line?.direction ?? null)) input.direction = said;
    }
    if (difficulty !== undefined) {
      const reach = difficulty.trim() || null;
      if (reach !== (line?.difficulty ?? null)) input.difficulty = reach;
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
        ...(line.conditions.length > 0 && {
          conditions: factInputs(line.conditions),
        }),
        ...(line.outcomes.length > 0 && {
          outcomes: factInputs(line.outcomes),
        }),
      },
      place,
    );
  };

  /** The change that saves what is being written, or null for nothing. */
  const writtenChange = (lines: readonly ConversationLine[]) =>
    newLine ? newLineChange(lines) : typedChange(lines);

  const queue: ChangeQueue<Conversation, ConversationChange> =
    createChangeQueue({
      saved: conversation,
      rows: CONVERSATION_ROWS,
      apply: (record, change) =>
        applyConversationChange(record, change, lookupsIn(record.lines)),
      refuse: pastLineLimit,
      storage,
      draft,
      written: () =>
        newLine || typing ? writtenChange(queue.current().lines) : null,
      onReplaced: () => {
        if (!newLine && !typing) return;
        const { lines } = queue.current();
        const at = newLine ? newLine.place.parentId : typing!.lineId;
        if (at === null || lines.some((line) => line.id === at)) return;
        // The line being written has lost its place, so the queue keeps the
        // text with the reason.
        const change = writtenChange(lines);
        clearTimeout(pause);
        newLine = null;
        typing = null;
        if (change) queue.changeAnyway(change);
      },
    });

  const build = (): EditorSnapshot => {
    const { saved, pending, failed, notice, canUndo, canRedo } =
      queue.getSnapshot();
    const savedLines = queue.current().lines;
    let lines = savedLines;
    if (newLine) {
      const { line, place } = newLine;
      const placed = addLineChange(
        lineTree(lines),
        { id: line.id, kind: line.kind },
        place,
      );
      const [{ sortOrder, outcome = null }] = placed.lines as [
        ConversationLineInput,
      ];
      lines = applyLineChange(lines, placed, lookupsIn(lines)).map((l) =>
        l.id === line.id
          ? {
              ...line,
              parentId: place.parentId,
              sortOrder: sortOrder ?? 0,
              outcome,
            }
          : l,
      );
    }
    return {
      conversation: saved,
      lines,
      tree: lineTree(lines),
      newLineId: newLine?.line.id ?? null,
      saving: pending.length > 0,
      canUndo: canUndo || writtenChange(savedLines) !== null,
      canRedo,
      failed,
      notice,
    };
  };

  let snapshot = build();
  const listeners = new Set<() => void>();
  const tell = () => listeners.forEach((listener) => listener());
  queue.subscribe(() => {
    snapshot = build();
    tell();
  });

  /** The lines with every change made so far, without the new line. */
  const currentLines = () => queue.current().lines;

  const flush = () => {
    clearTimeout(pause);
    const lines = currentLines();
    if (newLine) {
      const change = newLineChange(lines);
      if (!change) return;
      newLine = null;
      typing = null;
      queue.changeAnyway(change);
    } else if (typing) {
      const change = typedChange(lines);
      // Emptied text stays empty until the author leaves the line.
      const { lineId, text } = typing;
      typing =
        isBlank(text) && needsText(lines.find((line) => line.id === lineId))
          ? { lineId, text }
          : null;
      if (change) queue.change(change);
      else if (!typing) queue.emit();
    }
  };

  const leave = () => {
    flush();
    if (!newLine && !typing) return;
    newLine = null;
    typing = null;
    queue.emit();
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
      queue.store();
      // The lines stay the same until the text is saved, so only the first
      // key of an edit changes the snapshot.
      if (!snapshot.canUndo) snapshot = build();
      tell();
    },
    flush,
    leave,

    addLine: (kind, place) => {
      leave();
      const { conversation: before, lines } = snapshot;
      const full = pastLineLimit(
        { ...before, lines: [...lines] },
        { ...before, lines: [...lines, blankLine("", kind, place)] },
      );
      if (full) {
        queue.notify(full, "error");
        queue.emit();
        return null;
      }
      const lineId = newLineId();
      newLine = { place, line: blankLine(lineId, kind, place) };
      queue.emit();
      return lineId;
    },

    insert: (line, place) => {
      leave();
      const id = newLineId();
      const added = queue.change(
        addLineChange(lineTree(currentLines()), { id, ...line }, place),
      );
      return added ? id : null;
    },

    update: (lineId, fields) => {
      if (newLine?.line.id === lineId) {
        newLine = {
          ...newLine,
          line: changedLine(
            newLine.line,
            { id: lineId, ...fields },
            lookupsIn(currentLines()),
          ),
        };
        queue.emit();
        return;
      }
      flush();
      queue.change({ lines: [{ id: lineId, ...fields }] });
    },

    change: (change) => {
      leave();
      return queue.change(change);
    },

    remove: (lineId) => {
      if (newLine?.line.id === lineId) {
        newLine = null;
        typing = null;
        clearTimeout(pause);
        queue.emit();
        return;
      }
      const { ids } = deletionOf(snapshot.tree, lineId);
      if (typing && ids.has(typing.lineId)) typing = null;
      leave();
      queue.change({ deleteLineIds: [lineId] }, "Deleted.");
    },

    undo: () => {
      leave();
      queue.undo();
    },
    redo: () => {
      leave();
      queue.redo();
    },

    retry: (groupId) => {
      leave();
      queue.retry(groupId);
    },
    discard: queue.discard,
    discardAll: queue.discardAll,
    dismissNotice: queue.dismissNotice,

    saveDetails: (details) => {
      leave();
      return queue.saveNow({ details });
    },
    refresh: queue.refresh,
    removeConversation: queue.remove,
    idle: queue.idle,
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
      conditions: [],
      outcomes: [],
      goesToId: null,
      difficulty: null,
      outcome: place.outcome ?? null,
    };
  }
}
