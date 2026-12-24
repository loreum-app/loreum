import { setTimeout as wait } from "timers/promises";
import { Injectable, Logger } from "@nestjs/common";
import {
  Hocuspocus,
  isTransactionOrigin,
  type Document,
  type WebSocketLike,
} from "@hocuspocus/server";
import { encodeStateAsUpdate, type Doc, type Transaction } from "yjs";
import {
  COLLAB_CLOSE,
  COLLAB_SAVE_NOW,
  type CollabNotice,
  type CollabPerson,
  type CollabRefusal,
} from "@loreum/types";
import type { RecordsChanged } from "../audit/record-changes";
import { reportServerError } from "../common/filters/error-reporting.filter";
import { enforceIdentity } from "./awareness-identity";
import { CollabLimits } from "./collab-limits";
import type { ClientConnection, CollabSocket, Seat } from "./collab-socket";
import { isTextRoom, JoinRefused, roomOf, type TextRoom } from "./room";
import {
  RoomDocuments,
  RoomGone,
  RoomRestarted,
  type SaveResult,
  type Unsaved,
} from "./room-documents";

/** The y-protocols sync message types that beforeSync reports. */
const SYNC_STEP_1 = 0;
const SYNC_STEP_2 = 1;

/** How often waiting for every room to be stored looks again. */
const SETTLE_MS = 500;

/** What Hocuspocus keeps for each connection and passes to the hooks. */
interface Context {
  socket: CollabSocket;
  /** Set by onAuthenticate, so present in every hook after it. */
  seat: Seat;
}

/** What this process keeps about an open text, next to its document. */
interface OpenText {
  room: TextRoom;
  epoch: string;
  /** The document's size when stored, or a little more. */
  bytes: number;
  /** Who typed since the last save, in the order they last did. */
  contributors: Set<string>;
  saves: number;
  /** False while the document has changes that no save has stored. */
  stored: boolean;
  /** Why the last save could not save the text. */
  unsaved: Unsaved | null;
  /**
   * Set once the room closed for good (RoomGone) or to open again with
   * another document (RoomRestarted). It is no longer stored.
   */
  ended: "gone" | "restarted" | null;
}

/** Decides who joins, and is told when a room could not be opened. */
export interface RoomKeeper {
  /**
   * The seat that a ticket gives its holder in the room `name`. Throws
   * JoinRefused.
   */
  admit(socket: CollabSocket, ticket: string, name: string): Promise<Seat>;
  /** The document didn't load, so nobody waiting for it gets in. */
  loadFailed(name: string): void;
}

/**
 * The open rooms of this process and their documents, on Hocuspocus. Loads
 * and saves through RoomDocuments, stamps everyone's identity on their
 * presence, and keeps a document in memory until it is stored.
 */
@Injectable()
export class CollabRooms {
  private readonly logger = new Logger("Collab");
  private readonly server: Hocuspocus<Context>;
  private readonly texts = new WeakMap<Doc, OpenText>();
  /** Rooms dropped from memory whose last work isn't finished. */
  private readonly closing = new Set<Promise<void>>();
  private keeper: RoomKeeper | null = null;

  constructor(
    private readonly documents: RoomDocuments,
    private readonly limits: CollabLimits,
  ) {
    this.server = this.createServer();
  }

  /** Sets who decides about joins; all are refused before. */
  keepWith(keeper: RoomKeeper): void {
    this.keeper = keeper;
  }

  /** Rooms with a document in memory, including those without people. */
  get size(): number {
    return this.server.documents.size;
  }

  connect(socket: CollabSocket, ws: WebSocketLike): ClientConnection {
    // Hocuspocus hands the request to its hooks and keeps it; none of them
    // reads it, so it doesn't get the real one with its cookies.
    const request = new Request("http://collab.invalid/");
    return this.server.handleConnection(ws, request, { socket } as Context);
  }

  /**
   * Stores every text with unsaved changes. A save that fails is logged and
   * tried again later.
   */
  async saveAll(): Promise<void> {
    await Promise.all(
      [...this.server.documents.values()].map((document) =>
        this.saveNow(document),
      ),
    );
  }

  /** Tries again to store the texts whose last save failed. */
  async retryFailedSaves(): Promise<void> {
    await Promise.all(
      [...this.server.failedStores.keys()].map((name) => {
        const document = this.server.documents.get(name);
        return document && this.saveNow(document);
      }),
    );
  }

  /** Merges what was written to these records into their open texts. */
  async refreshRecords({ projectId, records }: RecordsChanged): Promise<void> {
    const changed = new Set(records.map(({ model, id }) => `${model}/${id}`));
    await this.refreshRooms(
      ({ room }) =>
        room.projectId === projectId && changed.has(`${room.model}/${room.id}`),
    );
  }

  /** The same for every open text, as the news of a change can be missed. */
  refreshAll(): Promise<void> {
    return this.refreshRooms(() => true);
  }

  /**
   * Stores and drops every room, after their sockets were closed. Resolves to
   * the number still open when `timeoutMs` passed.
   */
  async settle(timeoutMs: number): Promise<number> {
    const deadline = Date.now() + timeoutMs;
    const orDeadline = (work: Promise<unknown>) =>
      Promise.race([
        work,
        wait(Math.max(0, deadline - Date.now()), undefined, { ref: false }),
      ]);
    while (this.size > 0 && Date.now() < deadline) {
      await orDeadline(this.saveAll());
      if (this.size > 0) await wait(SETTLE_MS);
    }
    await orDeadline(Promise.all(this.closing));
    return this.size;
  }

  private createServer(): Hocuspocus<Context> {
    const { limits } = this;
    return new Hocuspocus<Context>({
      quiet: true,
      // Sockets answer the heartbeat, so this only finds a broken one.
      timeout: limits.heartbeatMs * 3,
      authenticationTimeout: limits.joinMs,
      debounce: limits.saveAfterMs,
      maxDebounce: limits.saveAtLeastMs,
      maxUnauthenticatedQueueSize: limits.messageBytes,
      maxUnauthenticatedQueueMessages: 200,
      maxPendingDocuments: limits.roomsPerSocket,

      onAuthenticate: async ({
        token,
        documentName,
        context,
        connectionConfig,
      }) => {
        if (!this.keeper) throw new JoinRefused("unavailable");
        const seat = await this.keeper.admit(
          context.socket,
          token,
          documentName,
        );
        // Only after the ticket was accepted, so that nobody else learns
        // that the record existed.
        const existing = this.server.documents.get(documentName);
        const open = existing && this.texts.get(existing);
        const refusal = open && refusalFor(open, seat);
        if (refusal) {
          context.socket.seats.delete(seat);
          throw new JoinRefused(refusal);
        }
        connectionConfig.readOnly =
          !isTextRoom(seat.room) || seat.person?.mode !== "edit";
        return { seat };
      },

      onLoadDocument: async ({ document, documentName, context }) => {
        const { room } = context.seat;
        if (!isTextRoom(room)) return;
        let loaded: { epoch: string; stored: boolean };
        try {
          loaded = await this.documents.load(room, document);
        } catch (error) {
          this.keeper?.loadFailed(documentName);
          if (error instanceof RoomGone) throw new JoinRefused("gone");
          this.reportFailure("load", room, error);
          throw new JoinRefused("unavailable");
        }
        dropWaitingParts(document);
        document.on("afterTransaction", ({ origin }: Transaction) =>
          this.keepNoneWaiting(document, origin),
        );
        this.texts.set(document, {
          room,
          ...loaded,
          unsaved: null,
          bytes: encodeStateAsUpdate(document).byteLength,
          contributors: new Set(),
          saves: 0,
          ended: null,
        });
      },

      connected: async ({ connection, context }) => {
        const { seat, socket } = context;
        if (!socket.seats.has(seat)) return;
        const { document } = connection;
        const text = this.texts.get(document);
        // People who joined while the document loaded can have tickets for
        // the one before it.
        if (text && text.epoch !== seat.epoch) {
          restart(socket);
          return;
        }
        seat.state = "joined";
        this.announceRoster(document);
        // What was written to the text while it loaded was announced before
        // the room was open.
        if (text) void this.refresh(document);
      },

      onDisconnect: async ({ document, context }) => {
        context.socket.seats.delete(context.seat);
        this.announceRoster(document);
      },

      beforeHandleMessage: async ({ documentName, document, context }) => {
        if (context.socket.discarding) throw new Discarded();
        // Someone who joined in the instant the room was being dropped holds
        // a document that is no longer saved. They connect again.
        const text = this.texts.get(document);
        if (
          this.server.documents.get(documentName) !== document ||
          (text && text.epoch !== context.seat.epoch)
        ) {
          restart(context.socket);
          throw new Discarded();
        }
      },

      beforeSync: async ({ type, payload, document, context }) => {
        const text = this.texts.get(document);
        if (!text) return;
        const { socket, seat } = context;
        const mayType = seat.person?.mode === "edit";
        // Both make the server go through the whole document.
        const readsAll =
          type === SYNC_STEP_1 || (type === SYNC_STEP_2 && !mayType);
        if (readsAll && !socket.spend(text.bytes)) throw new Discarded();
        if (type === SYNC_STEP_1 || !mayType) return;
        if (type === SYNC_STEP_2) seat.sync = "answering";
        else if (seat.sync === "answering") seat.sync = "answered";
        if (text.bytes + payload.byteLength <= limits.roomBytes) return;
        // The count only grows, while deleting text makes the document
        // smaller, so count again before refusing.
        if (!socket.spend(text.bytes)) throw new Discarded();
        text.bytes = encodeStateAsUpdate(document).byteLength;
        if (text.bytes + payload.byteLength <= limits.roomBytes) return;
        socket.close(COLLAB_CLOSE.tooLarge, "text too large", {
          discard: true,
        });
        throw new Discarded();
      },

      beforeHandleAwareness: async ({
        states,
        removedClients,
        context,
        document,
      }) => {
        if (!context) return;
        enforceIdentity(
          context.seat,
          seatsIn(document).filter((seat) => seat !== context.seat),
          states,
          removedClients,
        );
      },

      onChange: async ({ document, update, connection }) => {
        const text = this.texts.get(document);
        if (!text) return;
        text.stored = false;
        text.bytes += update.byteLength;
        const seat = (connection?.context as Context | undefined)?.seat;
        if (!seat) return;
        text.contributors.delete(seat.session.userId);
        text.contributors.add(seat.session.userId);
      },

      onStateless: async ({ payload, document, connection }) => {
        const text = this.texts.get(document);
        if (!text || payload !== COLLAB_SAVE_NOW) return;
        const { seat, socket } = connection.context as Context;
        // A save goes through the whole document.
        if (seat.person?.mode !== "edit" || !socket.spend(text.bytes)) return;
        await this.saveNow(document);
        if (!text.stored && !this.savesLater(document)) {
          await document.saveMutex.runExclusive(() => this.save(document));
        }
        if (!text.stored || text.ended || this.savesLater(document)) return;
        const { saves: save, unsaved } = text;
        for (const notice of [
          { type: "saving", save },
          resultNotice(save, unsaved),
        ] satisfies CollabNotice[]) {
          connection.sendStateless(JSON.stringify(notice));
        }
      },

      onStoreDocument: ({ document }) => this.save(document),

      beforeUnloadDocument: async ({ documentName }) => {
        // Hocuspocus would drop a document whose last save failed.
        if (this.server.failedStores.has(documentName)) throw new Discarded();
      },

      afterUnloadDocument: async ({ documentName }) => {
        const room = roomOf(documentName);
        if (!isTextRoom(room)) return;
        const closing = this.documents
          .closed(room)
          .catch((error) => this.reportFailure("close", room, error));
        this.closing.add(closing);
        await closing;
        this.closing.delete(closing);
      },
    });
  }

  /**
   * Drops the parts of the last change that build on changes the document
   * doesn't have. Yjs would keep them without a limit, and go through them
   * again for every later change, whoever makes it.
   *
   * A client sends such parts when someone types between joining and the first
   * sync, after writing offline. Its answer to the server's sync request then
   * repeats everything the server lacks, so nothing is lost. After that
   * answer, messages arrive in the order they were made and a change never
   * lacks an earlier one. A client that sends one anyway must connect again,
   * which repeats the sync.
   */
  private keepNoneWaiting(document: Document, origin: unknown): void {
    const bytes = dropWaitingParts(document);
    if (bytes === 0) return;
    if (!isTransactionOrigin(origin) || origin.source !== "connection") return;
    const { seat, socket } = origin.connection.context as Context;
    // Yjs decoded them and encoded them again.
    socket.spend(bytes);
    if (seat.sync === "answered") {
      socket.close(COLLAB_CLOSE.restart, "out of sync");
    }
  }

  private async save(document: Document): Promise<void> {
    const text = this.texts.get(document);
    if (!text || text.ended) return;
    const contributors = [...text.contributors];
    text.contributors.clear();
    const save = ++text.saves;
    text.stored = true;
    broadcast(document, { type: "saving", save });
    let result: SaveResult;
    try {
      result = await this.documents.save(text.room, document, contributors);
    } catch (error) {
      if (this.ends(document, text, error)) return;
      text.stored = false;
      text.contributors = new Set(
        [...contributors, ...text.contributors].filter(
          (id, index, all) => all.lastIndexOf(id) === index,
        ),
      );
      this.reportFailure("save", text.room, error);
      throw new SaveFailed();
    }
    const { unsaved, separated } = result;
    text.unsaved = unsaved;
    broadcast(document, resultNotice(save, unsaved));
    if (separated.length) {
      broadcast(document, { type: "sections-separated", ids: separated });
    }
  }

  private async refreshRooms(matches: (text: OpenText) => boolean) {
    // One after another, so that many rooms don't use up the database's
    // connections.
    for (const document of [...this.server.documents.values()]) {
      const text = this.texts.get(document);
      if (text && matches(text)) await this.refresh(document);
    }
  }

  private async refresh(document: Document): Promise<void> {
    const text = this.texts.get(document);
    if (!text || text.ended) return;
    try {
      await this.documents.refresh(text.room, document);
    } catch (error) {
      if (this.ends(document, text, error)) return;
      this.reportFailure("refresh", text.room, error);
    }
  }

  /** Stores the document now if it has changes that are not stored. */
  private async saveNow(document: Document): Promise<void> {
    const { debouncer, failedStores } = this.server;
    const id = `onStoreDocument-${document.name}`;
    const failed = failedStores.get(document.name);
    if (debouncer.isDebounced(id)) await debouncer.executeNow(id);
    else if (debouncer.isCurrentlyExecuting(id)) {
      await document.saveMutex.waitForUnlock();
    } else if (failed) {
      await this.server.storeDocumentHooks(
        document,
        { ...failed, document },
        true,
      );
    }
  }

  /** Whether a save of the document is waiting or running. */
  private savesLater(document: Document): boolean {
    const { debouncer, failedStores } = this.server;
    const id = `onStoreDocument-${document.name}`;
    return (
      debouncer.isDebounced(id) ||
      debouncer.isCurrentlyExecuting(id) ||
      failedStores.has(document.name)
    );
  }

  /** Closes the room when `error` says its document is of no more use. */
  private ends(document: Document, text: OpenText, error: unknown): boolean {
    if (error instanceof RoomGone) text.ended = "gone";
    else if (error instanceof RoomRestarted) text.ended = "restarted";
    else return false;
    for (const { socket } of seatsIn(document)) {
      if (text.ended === "restarted") restart(socket);
      else {
        socket.close(COLLAB_CLOSE.accessChanged, "access changed", {
          discard: true,
        });
      }
    }
    return true;
  }

  private announceRoster(document: Document): void {
    const people = seatsIn(document)
      .map((seat) => seat.person)
      .filter((person): person is CollabPerson => person !== null);
    for (const connection of document.getConnections()) {
      const you = (connection.context as Context).seat.person?.connectionId;
      if (!you) continue;
      connection.sendStateless(
        JSON.stringify({ type: "roster", you, people } satisfies CollabNotice),
      );
    }
  }

  /**
   * Reports what kind of error it was and never its message, which for a failed
   * query can hold the text.
   */
  private reportFailure(what: string, room: TextRoom, error: unknown): void {
    const { name, code } = error as Error & { code?: string };
    const failure = `Could not ${what} ${room.model} ${room.id} ${room.field}: ${name}${code ? ` ${code}` : ""}`;
    this.logger.error(failure);
    reportServerError(new Error(failure));
  }
}

/**
 * Stops Hocuspocus from handling a message or dropping a document. Its
 * message is empty because Hocuspocus logs errors that have one.
 */
class Discarded extends Error {
  constructor() {
    super();
    // For a message it logs the error anyway, and a stack says nothing here.
    this.stack = "its socket was closed";
  }
}

/** Makes Hocuspocus keep the document. The cause is already logged. */
class SaveFailed extends Error {
  constructor() {
    super("The save failed; it will be tried again");
  }
}

/**
 * Makes a document forget the changes that wait for ones it doesn't have.
 * Returns their size in bytes.
 */
function dropWaitingParts({ store }: Doc): number {
  const bytes =
    (store.pendingStructs?.update.byteLength ?? 0) +
    (store.pendingDs?.byteLength ?? 0);
  store.pendingStructs = null;
  store.pendingDs = null;
  return bytes;
}

/** Why nobody gets into the open text with this seat, or null. */
function refusalFor(text: OpenText, seat: Seat): CollabRefusal | null {
  if (text.ended === "gone") return "gone";
  // Until its document is dropped, which its last save delays.
  if (text.ended === "restarted") return "unavailable";
  return text.epoch === seat.epoch ? null : "ticket";
}

/** Makes the client connect again; nothing more it sent is applied. */
function restart(socket: CollabSocket): void {
  socket.close(COLLAB_CLOSE.restart, "document changed", { discard: true });
}

function seatsIn(document: Document): Seat[] {
  return document
    .getConnections()
    .map((connection) => (connection.context as Context).seat);
}

function resultNotice(save: number, unsaved: Unsaved | null): CollabNotice {
  return unsaved
    ? { type: "unsaved", save, ...unsaved }
    : { type: "saved", save };
}

function broadcast(document: Document, notice: CollabNotice): void {
  document.broadcastStateless(JSON.stringify(notice));
}
