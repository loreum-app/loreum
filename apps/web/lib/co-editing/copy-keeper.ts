import { encodeStateAsUpdate, type Doc } from "yjs";
import {
  dropCopy,
  keepCopy,
  markOpen,
  type OpenEditor,
  type TextPlace,
} from "./kept-copies";

/** How long changes wait to be stored, so that typing isn't slowed down. */
const WRITE_AFTER_MS = 300;

/**
 * Keeps a document's copy in this browser while it has unsaved changes. The
 * copy is stored whole each time, a moment after a change.
 */
export class CopyKeeper {
  readonly id = crypto.randomUUID();
  private readonly close: () => void;
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** Writes and deletes run one after another, or a late write would stay. */
  private last: Promise<unknown> = Promise.resolve();
  private stopped = false;
  private words: string | undefined;

  constructor(
    private readonly document: Doc,
    /** Asked at each write, because a rename moves the text's page. */
    private readonly place: () => TextPlace,
    private epoch: string | null,
    private readonly editor: OpenEditor,
    /** Whether the copy could be stored; false in some private windows. */
    private readonly onKept: (kept: boolean) => void,
  ) {
    this.close = markOpen(this.id, editor);
  }

  /** Stores the document soon. */
  changed(): void {
    if (this.stopped) return;
    this.timer ??= setTimeout(() => void this.write(), WRITE_AFTER_MS);
  }

  /** Stores the document now, if it changed since it was last stored. */
  writePending(): void {
    if (this.timer) void this.write();
  }

  /** Resolves once the document as it is now is stored, or couldn't be. */
  write(): Promise<unknown> {
    this.cancelTimer();
    if (this.stopped) return this.last;
    const copy = {
      editor: this.id,
      userId: this.editor.userId,
      place: this.place(),
      epoch: this.epoch,
      state: encodeStateAsUpdate(this.document),
      ...(this.words !== undefined && { words: this.words }),
      at: Date.now(),
    };
    return this.queue(async () => {
      const kept = await keepCopy(copy);
      if (!this.stopped) this.onKept(kept);
    });
  }

  /** Deletes the copy, because the server has everything. */
  clear(): void {
    this.cancelTimer();
    void this.queue(() => dropCopy(this.id));
  }

  /** Marks the copy as one to read only: the server won't take its changes. */
  neverMerge(): Promise<unknown> {
    this.epoch = null;
    return this.write();
  }

  /** The same for words that couldn't be written into the document. */
  keepWords(words: string): Promise<unknown> {
    this.words = words;
    return this.neverMerge();
  }

  /** Stores nothing more. The copy, if there is one, stays for later. */
  stop(): void {
    this.writePending();
    this.stopped = true;
    this.close();
  }

  /** Stops, and deletes the copy. */
  drop(): void {
    this.stopped = true;
    this.clear();
    this.close();
  }

  private cancelTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private queue(work: () => Promise<unknown>): Promise<unknown> {
    this.last = this.last.then(work);
    return this.last;
  }
}
