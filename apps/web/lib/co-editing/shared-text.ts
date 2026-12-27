import { HocuspocusProvider } from "@hocuspocus/provider";
import { applyUpdate, Doc, getState, type Transaction } from "yjs";
import {
  COLLAB_CLOSE,
  COLLAB_CONTENT_REMOVED,
  COLLAB_SCHEMA_VERSION,
  type CollabMode,
  type CollabNotice,
  type CollabPerson,
  type CollabRefusal,
  type CollabRequest,
  type CollabTextRefusal,
  type CollabTicket,
  type CollabTicketRequest,
  type Project,
} from "@loreum/types";
import { api, ApiError } from "@/lib/api";
import { CopyKeeper } from "./copy-keeper";
import {
  removedWords,
  sectionsIn,
  wordsOf,
  wordsOfCopy,
} from "./document-text";
import {
  dealWithCopiesOf,
  dropCopy,
  isSameText,
  leftCopies,
  type KeptCopy,
  type OpenEditor,
  type TextPlace,
} from "./kept-copies";
import { Socket, SOCKET_TIMES, waitBeforeRetry } from "./socket";

/*
 * One text that is written together, as this tab has it open: its document,
 * its connection to the server, and what the server said about saving it.
 *
 * - Every connection asks for a new ticket first. The ticket names the
 *   document's epoch, which is compared before the document joins: merging
 *   two documents that don't share a history would repeat the text.
 * - Changes count as saved only when the server says so ("saved", or
 *   "unsaved" when it keeps them without readers seeing them). Until then a
 *   copy is kept in this browser.
 * - Changes that the server won't take are never dropped silently: their
 *   words go to `setAside`, for the author to copy.
 */

/** Why there is no connection, or "open" when there is one. */
export type Connection =
  | "connecting"
  | "open"
  /** The browser has no network. */
  | "offline"
  /** The server doesn't answer. */
  | "unreachable"
  /** The server has too much to do to open the text now. */
  | "busy"
  /** The server closed the connection to restart or to open the text again. */
  | "restarting"
  /** This tab sent too much, or this person has too many texts open. */
  | "limited"
  /** The text has as many people as it can. */
  | "full";

/** Why the text can no longer be written here. */
export type Ending =
  /** The person may no longer edit the world, or it is gone. */
  | "access"
  /** The record was deleted. */
  | "gone"
  | "signed-out"
  /** Someone signed out in another tab, or another account signed in. */
  | "other-account"
  /** The page is from an earlier release. */
  | "reload"
  /** The record's own form has to be used: it can't be shown with formatting. */
  | "too-complex"
  /** The record's own form has to be used: co-editing was turned off. */
  | "turned-off";

/** Words the server didn't take, for their author to copy. */
export interface SetAside {
  id: string;
  words: string;
  reason:
    | "started-again"
    | "too-large"
    | "not-accepted"
    /** Someone else's change deleted them before they were saved. */
    | "removed"
    | "read-only"
    | "earlier"
    | Exclude<Ending, "other-account">;
  /** Whether this browser still has them after the page closes. */
  kept: boolean;
}

export type SaveStatus =
  /** Nothing is known yet, or this person only reads. */
  | { kind: "none" }
  | { kind: "saving" }
  /** Saving takes long enough that something must be wrong. */
  | { kind: "late" }
  | { kind: "saved" }
  /**
   * The server keeps changes that readers don't see. With `earlier`, the text
   * held them when it was opened, and nothing was typed here since.
   */
  | { kind: "unsaved"; message: string; earlier: boolean };

/**
 * Words typed in a view of the text that writes them into the document later,
 * as the Markdown view does.
 */
export interface UnwrittenWords {
  /**
   * Writes them now. Returns them when they can't be written, and null
   * otherwise.
   */
  write: () => string | null;
}

export interface OpenDocument {
  document: Doc;
  provider: HocuspocusProvider;
}

/** What the editor shows. A new object after every change. */
export interface SharedTextState {
  /** The document to edit; null until its first sync, and after an ending. */
  open: OpenDocument | null;
  connection: Connection;
  mode: CollabMode;
  status: SaveStatus;
  /** Whether this browser has a copy of the unsaved changes. */
  kept: boolean;
  hasUnsavedChanges: boolean;
  people: CollabPerson[];
  /** This tab's own connection id. */
  you: string | null;
  ending: Ending | null;
  setAside: SetAside[];
  /** Counts the saves by anyone in the text, after which readers see more. */
  saves: number;
  /**
   * The secret sections of the text that nobody can read, though no author
   * decided that, until an author says that they have seen it.
   */
  unshared: string[];
  /** Nothing uses it any more. Whoever wants the text opens it again. */
  closed: boolean;
}

export const TIMES = {
  /**
   * After the server removed something from this many syncs in a row, it won't
   * take the document as it is here.
   */
  removals: 4,
  /** The server saves at least every 10 s. */
  lateMs: 30_000,
};

const NOBODY: CollabPerson[] = [];
const NO_SECTIONS: string[] = [];

/** The origin of changes that come from a copy. */
const KEPT_COPY = "kept copy";

/** The document that is joined, with what belongs to it alone. */
interface Joined extends OpenDocument {
  epoch: string;
  socket: Socket;
  copy: CopyKeeper;
  /**
   * Copies of earlier visits that were merged into it, by id. They stay until
   * the server has saved their words.
   */
  merged: string[];
  /** Whether it was synced once, so that it holds the whole text. */
  loaded: boolean;
  /** Counts the changes made in this tab. */
  edits: number;
  /** How many of them the server had acknowledged on this connection. */
  acknowledged: number;
  /** How many of them the server saved, or keeps as unsaved. */
  stored: number;
  /** The save that is under way, and the changes it covers. */
  saving: { save: number; covers: number; clock: number } | null;
  /** This tab's Yjs clock in what was acknowledged, and in what was saved. */
  acknowledgedClock: number;
  storedClock: number;
  unsaved: string | null;
  /** The whole list of the last "sections-separated" on this connection. */
  unshared: string[];
  /** Whether this connection asked how the text stands, and got an answer. */
  asked: boolean;
  answered: boolean;
}

export class SharedText {
  private state: SharedTextState = {
    open: null,
    connection: "connecting",
    mode: "edit",
    status: { kind: "none" },
    kept: true,
    hasUnsavedChanges: false,
    people: [],
    you: null,
    ending: null,
    setAside: [],
    saves: 0,
    unshared: NO_SECTIONS,
    closed: false,
  };
  private readonly listeners = new Set<() => void>();
  private joined: Joined | null = null;
  private ticket = "";
  /** Changes with every connection, so that a late answer is ignored. */
  private attempt = 0;
  private failures = 0;
  /** Times in a row that the server removed something this tab sent. */
  private removals = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private joinTimer: ReturnType<typeof setTimeout> | null = null;
  private steadyTimer: ReturnType<typeof setTimeout> | null = null;
  private lateTimer: ReturnType<typeof setTimeout> | null = null;
  private late = false;
  private started = false;
  private unwritten: UnwrittenWords | null = null;
  /** While this tab closes a connection itself. */
  private dropping = false;
  /** Whether the copies of earlier visits were merged or set aside here. */
  private tookCopies = false;
  /** Lets the page offer the text's copies again. */
  private leaveCopies = () => {};
  /** Editors on the page that show it. */
  private viewers = 0;
  /** What is kept in this browser of the words in `state.setAside`, by id. */
  private readonly keepers = new Map<
    string,
    Pick<CopyKeeper, "drop" | "stop">
  >();

  constructor(
    private at: TextPlace,
    readonly userId: string,
    /** Called once it is closed. */
    private readonly onClosed: () => void,
  ) {}

  /** Not before an editor shows it, or it would close again at once. */
  private start(): void {
    this.started = true;
    this.leaveCopies = dealWithCopiesOf(this.at);
    window.addEventListener("online", this.connectNow);
    window.addEventListener("offline", this.wentOffline);
    window.addEventListener("pagehide", this.keepNow);
    document.addEventListener("visibilitychange", this.keepNow);
    window.addEventListener("beforeunload", this.warn);
    void this.connect();
  }

  // ── For the editor ──

  private get closed(): boolean {
    return this.state.closed;
  }

  get place(): TextPlace {
    return this.at;
  }

  /** The record or its world was renamed. */
  moveTo(place: TextPlace): void {
    this.at = place;
  }

  getState = (): SharedTextState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Shows the text on the page until the returned function is called. */
  view(): () => void {
    // The page is about to show another one in its place.
    if (this.closed) return () => {};
    this.viewers += 1;
    if (!this.started) this.start();
    return () => {
      this.viewers -= 1;
      // Waits, because React shows an editor again at once in development,
      // and a page can put the text into another editor.
      setTimeout(() => this.leave(), 0);
    };
  }

  /** Connects without waiting for the next try. */
  connectNow = (): void => {
    if (this.state.ending || this.state.connection === "open") return;
    this.failures = 0;
    void this.connect();
  };

  /** Says that there are words to write into the document, or none any more. */
  setUnwritten(words: UnwrittenWords | null): void {
    this.unwritten = words;
    this.update({});
  }

  /**
   * Writes the unwritten words into the document now. Returns them when they
   * can't be written, and null otherwise.
   */
  writeWords(): string | null {
    const left = this.unwritten?.write() ?? null;
    if (left === null) this.unwritten = null;
    return left;
  }

  /**
   * The same as their editor closes. Words that can't be written are set
   * aside, for the author may not have been told that yet.
   */
  closeWords(): void {
    const left = this.writeWords();
    this.unwritten = null;
    const { joined } = this;
    if (left !== null && joined) {
      const keeper: CopyKeeper = new CopyKeeper(
        joined.document,
        () => this.place,
        null,
        {
          userId: this.userId,
          hasUnsavedChanges: () => true,
          forget: () => this.forget(),
        },
        (kept) =>
          this.update({
            setAside: this.state.setAside.map((words) =>
              words.id === keeper.id ? { ...words, kept } : words,
            ),
          }),
      );
      this.keepers.set(keeper.id, keeper);
      this.state = {
        ...this.state,
        setAside: [
          ...this.state.setAside,
          { id: keeper.id, words: left, reason: "too-complex", kept: false },
        ],
      };
      void keeper.keepWords(left);
    }
    this.update({});
  }

  /**
   * Asks the server to save now. Resolves to true once it has everything, and
   * to false when `timeoutMs` passed before, or the text was closed.
   */
  saveNow(timeoutMs: number): Promise<boolean> {
    const { joined } = this;
    if (!joined) return Promise.resolve(false);
    this.writeWords();
    if (!this.hasUnsavedChanges) return Promise.resolve(true);
    this.askToSave();
    return new Promise((resolve) => {
      const done = (saved: boolean) => {
        clearTimeout(timer);
        unsubscribe();
        resolve(saved);
      };
      const timer = setTimeout(() => done(false), timeoutMs);
      const unsubscribe = this.subscribe(() => {
        if (this.joined !== joined) done(false);
        else if (!this.hasUnsavedChanges) done(true);
      });
    });
  }

  /** Forgets words that their author has copied or doesn't need. */
  dismiss(id: string): void {
    this.keepers.get(id)?.drop();
    this.keepers.delete(id);
    this.update({
      setAside: this.state.setAside.filter((words) => words.id !== id),
    });
  }

  /** The author has seen which sections nobody can read. */
  sectionsSeen(): void {
    const { joined } = this;
    if (!joined) return;
    const { unshared: ids } = this.state;
    this.ask({ type: "sections-seen", ids });
    joined.unshared = joined.unshared.filter((id) => !ids.includes(id));
    this.update({});
  }

  // ── Connecting ──

  private connect = async (): Promise<void> => {
    if (this.closed || this.state.ending) return;
    this.stopTimers();
    const attempt = (this.attempt += 1);
    const isCurrent = () => attempt === this.attempt && !this.closed;
    this.dropConnection();

    let ticket: CollabTicket;
    try {
      ticket = await this.requestTicket();
    } catch (error) {
      if (!isCurrent()) return;
      const outcome = await this.outcomeOf(error);
      if (!isCurrent()) return;
      if ("ending" in outcome) this.end(outcome.ending);
      else this.retry(outcome.connection);
      return;
    }
    if (!isCurrent()) return;
    if (ticket.userId !== this.userId) {
      this.end("other-account");
      return;
    }
    if (this.joined && this.joined.epoch !== ticket.epoch)
      this.startAgain("started-again");
    else if (ticket.mode === "read" && this.hasUnsavedChanges)
      this.startAgain("read-only");
    this.ticket = ticket.ticket;
    this.joined ??= this.createDocument(ticket);
    const { socket, provider } = this.joined;
    // A page that the browser brought back has no presence any more.
    if (!provider.awareness?.getLocalState())
      provider.awareness?.setLocalState({});
    this.update({ mode: ticket.mode });
    this.joinTimer = setTimeout(() => {
      this.dropConnection();
      this.retry("unreachable");
    }, SOCKET_TIMES.joinMs);
    void socket.connect();
  };

  private requestTicket(): Promise<CollabTicket> {
    const { projectSlug, model, id, field } = this.place;
    const body: CollabTicketRequest = {
      model,
      id,
      field,
      schemaVersion: COLLAB_SCHEMA_VERSION,
    };
    return api<CollabTicket>(
      `/projects/${encodeURIComponent(projectSlug)}/collab/tickets`,
      {
        method: "POST",
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(SOCKET_TIMES.joinMs),
      },
    );
  }

  /** What a refused or failed ticket request means. */
  private async outcomeOf(
    error: unknown,
  ): Promise<{ ending: Ending } | { connection: Connection }> {
    if (!(error instanceof ApiError))
      return { connection: navigator.onLine ? "unreachable" : "offline" };
    switch (error.status) {
      case 401:
        return { ending: "signed-out" };
      case 409:
        return {
          ending: refusalOf(error) === "too_complex" ? "too-complex" : "reload",
        };
      case 429:
        return { connection: "limited" };
      case 503:
        return { connection: "busy" };
      case 403:
      case 404:
        return this.whatIsLeft(error.status);
      default:
        // The API doesn't understand the request of an earlier release.
        return error.status === 400
          ? { ending: "reload" }
          : { connection: "unreachable" };
    }
  }

  /**
   * The answer to a ticket request is the same for a world, a record, and a
   * route that isn't there, so the world itself is asked for.
   */
  private async whatIsLeft(
    status: number,
  ): Promise<{ ending: Ending } | { connection: Connection }> {
    try {
      const project = await api<Project>(
        `/projects/${encodeURIComponent(this.place.projectSlug)}`,
        { signal: AbortSignal.timeout(SOCKET_TIMES.joinMs) },
      );
      if (project.coEditingEnabled === false) return { ending: "turned-off" };
      // It is left out for players.
      if (project.coEditingEnabled === undefined || status === 403)
        return { ending: "access" };
      return { ending: "gone" };
    } catch (error) {
      if (!(error instanceof ApiError)) return { connection: "unreachable" };
      if (error.status === 401) return { ending: "signed-out" };
      return error.status === 403 || error.status === 404
        ? { ending: "access" }
        : { connection: "unreachable" };
    }
  }

  private createDocument({ room, epoch }: CollabTicket): Joined {
    const document = new Doc();
    const socket = new Socket();
    const provider = new HocuspocusProvider({
      websocketProvider: socket,
      name: room,
      document,
      token: () => this.ticket,
      onAuthenticationFailed: ({ reason }) => {
        if (this.joined !== joined) return;
        this.dropConnection();
        this.retry(
          reason === ("full" satisfies CollabRefusal) ? "full" : "connecting",
        );
      },
      // Also when the server closes the room and leaves the socket open.
      onClose: ({ event }) => {
        if (this.joined === joined && !this.dropping)
          this.disconnected(joined, event);
      },
      onSynced: () => {
        if (this.joined === joined) void this.synced(joined);
      },
      onUnsyncedChanges: ({ number }) => {
        if (this.joined === joined && number === 0) this.acknowledged(joined);
      },
      onStateless: ({ payload }) => {
        if (this.joined === joined)
          this.receive(joined, JSON.parse(payload) as CollabNotice);
      },
    });
    const editor: OpenEditor = {
      userId: this.userId,
      hasUnsavedChanges: () => this.hasUnsavedChanges,
      forget: () => this.forget(),
    };
    const joined: Joined = {
      document,
      provider,
      epoch: epoch!,
      socket,
      copy: new CopyKeeper(
        document,
        () => this.place,
        epoch,
        editor,
        (kept) => this.update({ kept }),
      ),
      merged: [],
      loaded: false,
      edits: 0,
      acknowledged: 0,
      stored: 0,
      saving: null,
      acknowledgedClock: 0,
      storedClock: 0,
      unsaved: null,
      unshared: NO_SECTIONS,
      asked: false,
      answered: false,
    };
    document.on("update", (_update: Uint8Array, origin: unknown) => {
      if (this.joined !== joined) return;
      if (origin === provider) {
        // It can bring or remove a section that nobody can read.
        if (joined.unshared.length > 0) this.update({});
        return;
      }
      joined.edits += 1;
      joined.copy.changed();
      this.lateTimer ??= setTimeout(() => {
        this.late = true;
        this.update({});
      }, TIMES.lateMs);
      this.update({});
    });
    document.on("afterTransaction", (transaction: Transaction) => {
      if (this.joined !== joined || transaction.origin !== provider) return;
      if (joined.edits > joined.stored) this.offerRemoved(joined, transaction);
    });
    provider.attach();
    return joined;
  }

  private async synced(joined: Joined): Promise<void> {
    if (this.joinTimer) clearTimeout(this.joinTimer);
    this.joinTimer = null;
    this.steadyTimer = setTimeout(() => {
      this.failures = 0;
      this.removals = 0;
    }, SOCKET_TIMES.steadyMs);
    if (!joined.loaded) {
      const copies = await this.copiesOfThisText();
      // Without the connection, the next one starts here again.
      if (this.joined !== joined || !joined.provider.synced) return;
      // That one can also have finished before this one.
      if (!joined.loaded) this.takeOver(joined, copies);
      joined.loaded = true;
    }
    this.update({ connection: "open" });
  }

  /** The server or the network closed the connection. */
  private disconnected(
    joined: Joined,
    { code, reason }: { code: number; reason: string },
  ): void {
    this.lostConnection(joined);
    if (code === COLLAB_CLOSE.accessChanged && this.failures === 0) {
      // The answer to the ticket request usually says what changed.
      this.failures = 1;
      void this.connect();
    } else if (code === COLLAB_CLOSE.tooLarge || code === MESSAGE_TOO_BIG) {
      this.startAgain("too-large");
      this.retry("connecting");
    } else if (code === COLLAB_CLOSE.limit) this.retry("limited");
    else if (code === COLLAB_CLOSE.restart) {
      // Every sync sends removed content again, so connecting doesn't help.
      if (reason === COLLAB_CONTENT_REMOVED) this.removals += 1;
      if (this.removals >= TIMES.removals) {
        this.removals = 0;
        this.startAgain("not-accepted");
      }
      this.retry("restarting");
    } else this.retry(navigator.onLine ? "connecting" : "offline");
  }

  /** Closes the connection from this side, if there is one. */
  private dropConnection(): void {
    const { joined } = this;
    if (!joined) return;
    this.dropping = true;
    joined.socket.drop();
    this.dropping = false;
    this.lostConnection(joined);
  }

  private lostConnection(joined: Joined): void {
    this.stopTimers();
    joined.saving = null;
    joined.asked = false;
    joined.answered = false;
    joined.acknowledged = joined.stored;
    joined.acknowledgedClock = joined.storedClock;
    // Joining again brings the list again.
    joined.unshared = NO_SECTIONS;
    this.update({ people: NOBODY, you: null });
  }

  private retry(connection: Connection): void {
    this.stopTimers();
    this.update({ connection });
    const waits = connection === "limited" || connection === "full";
    const wait = waitBeforeRetry(this.failures, waits);
    this.failures += 1;
    this.retryTimer = setTimeout(() => void this.connect(), wait);
  }

  private wentOffline = (): void => {
    if (this.state.ending || this.closed) return;
    // The browser would notice a dead socket only after a while.
    this.attempt += 1;
    this.dropConnection();
    this.retry("offline");
  };

  private stopTimers(): void {
    for (const timer of [this.retryTimer, this.joinTimer, this.steadyTimer])
      if (timer) clearTimeout(timer);
    this.retryTimer = this.joinTimer = this.steadyTimer = null;
  }

  // ── Saving ──

  private get hasUnsavedChanges(): boolean {
    return (
      this.unsavedEdits || (this.joined !== null && this.unwritten !== null)
    );
  }

  /** Whether the document has changes of this tab that the server lacks. */
  private get unsavedEdits(): boolean {
    return this.joined !== null && this.joined.edits > this.joined.stored;
  }

  /** The server has every change made so far in memory. */
  private acknowledged(joined: Joined): void {
    joined.acknowledged = joined.edits;
    const { document } = joined;
    joined.acknowledgedClock = getState(document.store, document.clientID);
    // A save that ended while the page was away was not announced to it.
    if (!joined.asked) {
      joined.asked = true;
      this.askToSave();
    }
    this.update({});
  }

  private askToSave(): void {
    this.ask({ type: "save-now" });
  }

  private ask(request: CollabRequest): void {
    this.joined?.provider.sendStateless(JSON.stringify(request));
  }

  private receive(joined: Joined, notice: CollabNotice): void {
    switch (notice.type) {
      case "roster":
        this.update({ people: notice.people, you: notice.you });
        return;
      case "saving":
        joined.saving = {
          save: notice.save,
          covers: joined.acknowledged,
          clock: joined.acknowledgedClock,
        };
        return;
      case "saved":
      case "unsaved":
        if (joined.saving?.save !== notice.save) {
          // How the text stood on joining. It says nothing about the changes
          // made here.
          if (notice.type === "saved") return;
          joined.unsaved = notice.message;
          this.update({});
          return;
        }
        joined.stored = Math.max(joined.stored, joined.saving.covers);
        joined.storedClock = Math.max(joined.storedClock, joined.saving.clock);
        joined.saving = null;
        joined.answered = true;
        joined.unsaved = notice.type === "unsaved" ? notice.message : null;
        this.restartLateTimer();
        if (!this.hasUnsavedChanges) {
          joined.copy.clear();
          for (const id of joined.merged.splice(0)) void dropCopy(id);
        }
        this.update({
          saves: this.state.saves + (notice.type === "saved" ? 1 : 0),
        });
        return;
      case "sections-separated":
        joined.unshared = notice.ids;
        this.update({});
    }
  }

  private restartLateTimer(): void {
    if (this.lateTimer) clearTimeout(this.lateTimer);
    this.late = false;
    this.lateTimer = this.hasUnsavedChanges
      ? setTimeout(() => {
          this.late = true;
          this.update({});
        }, TIMES.lateMs)
      : null;
  }

  private statusNow(): SaveStatus {
    const { joined } = this;
    if (!joined?.loaded || this.state.mode === "read") return { kind: "none" };
    if (joined.unsaved !== null)
      return {
        kind: "unsaved",
        message: joined.unsaved,
        earlier: joined.edits === 0,
      };
    if (this.hasUnsavedChanges || joined.provider.hasUnsyncedChanges)
      return { kind: this.late ? "late" : "saving" };
    return { kind: joined.answered ? "saved" : "none" };
  }

  // ── Copies in this browser, and words set aside ──

  private async copiesOfThisText(): Promise<KeptCopy[]> {
    return (await leftCopies(this.userId)).filter(({ place }) =>
      isSameText(place, this.place),
    );
  }

  /** Brings back what an earlier visit couldn't send. */
  private takeOver(joined: Joined, copies: KeptCopy[]): void {
    const earlier: SetAside[] = [];
    for (const copy of copies) {
      if (copy.epoch === joined.epoch && this.state.mode === "edit") {
        applyUpdate(joined.document, copy.state, KEPT_COPY);
        joined.merged.push(copy.editor);
        continue;
      }
      const words = wordsOfCopy(copy);
      this.keepers.set(copy.editor, {
        drop: () => void dropCopy(copy.editor),
        stop: () => {},
      });
      earlier.push({ id: copy.editor, words, reason: "earlier", kept: true });
    }
    this.tookCopies = true;
    this.update({ setAside: [...this.state.setAside, ...earlier] });
    // The server can have the words of a merged copy without having saved
    // them, and only the answer to this says that it has.
    if (joined.merged.length > 0) this.askToSave();
  }

  /**
   * Offers words that someone else's change deleted before they were saved,
   * such as a restored version without the paragraph they were typed in. The
   * history doesn't have them either.
   */
  private offerRemoved(joined: Joined, transaction: Transaction): void {
    const words = removedWords(transaction, joined.storedClock);
    // One letter is a corrected typing error rather than a loss.
    if (words.length < 2) return;
    this.update({
      setAside: [
        ...this.state.setAside,
        { id: crypto.randomUUID(), words, reason: "removed", kept: false },
      ],
    });
  }

  /** Closes the document, which the next connection replaces. */
  private startAgain(reason: SetAside["reason"]): void {
    this.closeAndSetAside(reason, true);
    this.update({});
  }

  private closeDocument(): Joined | null {
    const { joined } = this;
    if (!joined) return null;
    this.stopTimers();
    this.joined = null;
    this.late = false;
    if (this.lateTimer) clearTimeout(this.lateTimer);
    this.lateTimer = null;
    joined.provider.destroy();
    joined.socket.destroy();
    return joined;
  }

  /**
   * Closes the document. The words of one with changes that readers don't see
   * are set aside, and with `keep` they stay in this browser too, until their
   * author dismisses them.
   */
  private closeAndSetAside(reason: SetAside["reason"], keep: boolean): void {
    const unwritten = this.writeWords();
    this.unwritten = null;
    const loses =
      unwritten !== null ||
      this.hasUnsavedChanges ||
      (this.joined?.unsaved != null && this.joined.edits > 0);
    const joined = this.closeDocument();
    if (!joined) return;
    const { copy, document } = joined;
    if (!loses) {
      copy.drop();
      return;
    }
    // What is kept now has the words of the merged copies too.
    const dropMerged = () => {
      for (const id of joined.merged) void dropCopy(id);
    };
    if (!keep) {
      copy.drop();
      dropMerged();
    } else {
      const kept =
        unwritten !== null
          ? copy.keepWords(unwritten)
          : reason === "too-large" || reason === "not-accepted"
            ? copy.neverMerge()
            : copy.write();
      void kept.then(() => {
        if (this.state.kept) dropMerged();
      });
    }
    if (keep) this.keepers.set(copy.id, copy);
    const words = unwritten ?? wordsOf(document, this.place.model);
    this.state = {
      ...this.state,
      setAside: [
        ...this.state.setAside,
        { id: copy.id, words, reason, kept: keep && this.state.kept },
      ],
    };
  }

  private end(ending: Ending): void {
    if (this.state.ending || this.closed) return;
    this.attempt += 1;
    this.stopTimers();
    if (!this.tookCopies) this.leaveCopies();
    if (ending === "other-account") {
      // Whoever reads this page now must not see the text. The copies stay
      // for the account that made them.
      this.writeWords();
      this.unwritten = null;
      this.closeDocument()?.copy.stop();
      for (const keeper of this.keepers.values()) keeper.stop();
      this.keepers.clear();
      this.state = { ...this.state, setAside: [] };
    } else {
      // Someone who lost access, or whose record is gone, doesn't keep the
      // text in the browser. It stays when no editor shows the words now, and
      // the list of unsaved texts offers them later.
      const keep =
        (ending !== "access" && ending !== "gone") || this.viewers === 0;
      this.closeAndSetAside(ending, keep);
    }
    this.update({ ending, people: NOBODY, you: null });
    this.leave();
  }

  /** The account signed out: its copies are deleted, and nothing is shown. */
  private forget(): void {
    this.joined?.copy.drop();
    for (const keeper of this.keepers.values()) keeper.drop();
    this.keepers.clear();
    this.end("other-account");
  }

  // ── Leaving ──

  /** Closes the text once no editor shows it and nothing is left to save. */
  private leave(): void {
    if (this.closed || this.viewers > 0) return;
    if (!this.state.ending && this.hasUnsavedChanges) {
      this.askToSave();
      return;
    }
    this.state = { ...this.state, closed: true };
    this.attempt += 1;
    this.stopTimers();
    for (const keeper of this.keepers.values()) keeper.stop();
    this.closeDocument()?.copy.drop();
    window.removeEventListener("online", this.connectNow);
    window.removeEventListener("offline", this.wentOffline);
    window.removeEventListener("pagehide", this.keepNow);
    document.removeEventListener("visibilitychange", this.keepNow);
    window.removeEventListener("beforeunload", this.warn);
    this.leaveCopies();
    this.onClosed();
    this.update({});
  }

  private keepNow = (): void => {
    this.writeWords();
    this.joined?.copy.writePending();
  };

  /** Asks before the page closes while the server lacks some changes. */
  private warn = (event: BeforeUnloadEvent): void => {
    const lacks =
      this.hasUnsavedChanges &&
      (this.state.connection !== "open" ||
        this.unwritten !== null ||
        this.joined!.provider.hasUnsyncedChanges);
    if (!lacks && this.state.setAside.every(({ kept }) => kept)) return;
    event.preventDefault();
    // Older browsers show the prompt only when returnValue is set.
    event.returnValue = "";
  };

  private update(change: Partial<SharedTextState>): void {
    const { joined } = this;
    const before = this.state;
    const status = this.statusNow();
    const unshared =
      joined && joined.unshared.length > 0
        ? sectionsIn(joined.document, joined.unshared)
        : NO_SECTIONS;
    const next: SharedTextState = {
      ...before,
      ...change,
      open: !joined?.loaded
        ? null
        : before.open?.document === joined.document
          ? before.open
          : { document: joined.document, provider: joined.provider },
      hasUnsavedChanges: this.hasUnsavedChanges,
      status: sameStatus(status, before.status) ? before.status : status,
      unshared:
        unshared.join() === before.unshared.join() ? before.unshared : unshared,
    };
    this.state = next;
    // Typing calls this for every letter, which seldom changes anything.
    const keys = Object.keys(next) as (keyof SharedTextState)[];
    if (keys.some((key) => next[key] !== before[key]))
      for (const listener of [...this.listeners]) listener();
    if (this.viewers === 0 && joined && !this.hasUnsavedChanges)
      setTimeout(() => this.leave(), 0);
  }
}

function sameStatus(a: SaveStatus, b: SaveStatus): boolean {
  if (a.kind !== "unsaved" || b.kind !== "unsaved") return a.kind === b.kind;
  return a.message === b.message && a.earlier === b.earlier;
}

/** The WebSocket standard's code for a message over the size limit. */
const MESSAGE_TOO_BIG = 1009;

function refusalOf({ body }: ApiError): CollabTextRefusal | undefined {
  return (body as { error?: CollabTextRefusal } | null)?.error;
}

// ── The texts that are open ──

const texts = new Map<string, SharedText>();

/**
 * The text at `place` as this tab has it open, opened now if it isn't. An
 * editor that opens again while the last changes are being saved gets the
 * same document.
 */
export function openSharedText(place: TextPlace, userId: string): SharedText {
  const key = [userId, place.model, place.id, place.field].join("/");
  const existing = texts.get(key);
  if (existing && !existing.getState().ending) {
    existing.moveTo(place);
    return existing;
  }
  const text: SharedText = new SharedText(place, userId, () => {
    if (texts.get(key) === text) texts.delete(key);
  });
  texts.set(key, text);
  return text;
}
