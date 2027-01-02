import type { Hocuspocus, WebSocketLike } from "@hocuspocus/server";
import { WebSocket, type RawData } from "ws";
import { COLLAB_CLOSE, type CollabPerson } from "@loreum/types";
import type { AccessAnnouncement } from "./access-changes";
import type { CollabSession } from "./collab-access";
import type { CollabLimits } from "./collab-limits";
import type { Room } from "./room";

/** What Hocuspocus returns for a socket; it doesn't export the type. */
export type ClientConnection = ReturnType<Hocuspocus["handleConnection"]>;

/** Hocuspocus' connection-level messages, which are one byte long. */
const PING = Uint8Array.of(9);
const PONG = 10;

/**
 * One connection to one room. It exists from the moment the ticket is
 * accepted, so that an access change during the join is not missed.
 */
export interface Seat {
  readonly socket: CollabSocket;
  readonly session: CollabSession;
  readonly room: Room;
  readonly name: string;
  /** The document that the ticket was made for; null in the other rooms. */
  readonly epoch: string | null;
  /**
   * checking: access is being looked up; joining: it was granted and the
   * document is loading; joined: in the room.
   */
  state: "checking" | "joining" | "joined";
  /** What was announced while access was being looked up. */
  announced: AccessAnnouncement[];
  /** The person as others in the room see them; null until access is granted. */
  person: CollabPerson | null;
  /** Whether they were a player when access was last confirmed. */
  isPlayer: boolean;
  /** The world's owner, for changes to all of an owner's worlds. */
  ownerId: string | null;
  /** When access was last confirmed, in milliseconds since the epoch. */
  confirmedAt: number;
  /**
   * Whether the client sent everything the server lacks, in answer to its
   * sync request: not yet, in the message being applied, or before it. After
   * that, its changes never lack an earlier one.
   */
  sync: "awaited" | "answering" | "answered";
  /** The one awareness client this connection speaks for. */
  awarenessClient: number | null;
}

/** What the gateway wants to know about a socket. */
export interface SocketEvents {
  closed(socket: CollabSocket): void;
  /** The client went over a limit, and its socket was closed for it. */
  limitReached(socket: CollabSocket, what: string): void;
}

/** Tokens that refill over time; a message costs one, and its bytes. */
class Budget {
  private left: number;
  private countedAt = performance.now();

  constructor(
    private readonly burst: number,
    private readonly perSecond: number,
  ) {
    this.left = burst;
  }

  /** Whether `amount` was left to spend. */
  spend(amount: number): boolean {
    const now = performance.now();
    this.left = Math.min(
      this.burst,
      this.left + ((now - this.countedAt) / 1000) * this.perSecond,
    );
    this.countedAt = now;
    this.left -= amount;
    return this.left >= 0;
  }
}

/**
 * One WebSocket and the rooms it joined. Hocuspocus queues and sends without
 * bounds, so this class limits what a client may send and how much output
 * waits for it, and closes the whole socket where Hocuspocus would only
 * leave one room.
 */
export class CollabSocket {
  readonly seats = new Set<Seat>();
  /** The person and session of the first accepted ticket. */
  session: Pick<CollabSession, "userId" | "sessionId"> | null = null;
  /**
   * Set when messages already received must not be applied: the person lost
   * access, or went over a limit.
   */
  discarding = false;

  private hocuspocus: ClientConnection | null = null;
  private readonly messages: Budget;
  private readonly bytes: Budget;
  private refusedTickets = 0;
  private bytesBeforeJoining = 0;
  private closing = false;
  private answered = true;

  constructor(
    private readonly ws: WebSocket,
    /** The client's IP address, or its IPv6 network. */
    readonly address: string,
    private readonly limits: CollabLimits,
    private readonly events: SocketEvents,
  ) {
    this.messages = new Budget(limits.messageBurst, limits.messagesPerSecond);
    this.bytes = new Budget(limits.byteBurst, limits.bytesPerSecond);
  }

  /** Starts passing messages to Hocuspocus, through `connect`. */
  start(connect: (socket: WebSocketLike) => ClientConnection): void {
    const { ws } = this;
    this.hocuspocus = connect({
      send: (data) => this.send(data as Uint8Array),
      close: (code, reason) => this.close(code ?? 1000, reason ?? ""),
      get readyState() {
        return ws.readyState;
      },
    });
    ws.on("message", (data, isBinary) => this.receive(data, isBinary));
    ws.on("pong", () => this.alive());
    // ws closes the socket after an error, such as a message over the limit.
    ws.on("error", (error: Error & { code?: string }) => {
      if (error.code === "WS_ERR_UNSUPPORTED_MESSAGE_LENGTH") {
        this.discarding = true;
        this.events.limitReached(this, "message size");
      }
    });
    ws.on("close", (code) => {
      this.closing = true;
      this.hocuspocus?.handleClose({ code, reason: "" });
      this.events.closed(this);
    });
  }

  /**
   * Closes the socket and leaves its rooms at once. Messages received before
   * are still applied unless `discard` is set.
   */
  close(code: number, reason: string, { discard = false } = {}): void {
    if (discard) this.discarding = true;
    if (this.closing) return;
    this.closing = true;
    // Before Hocuspocus leaves the rooms, so that it doesn't tell the client
    // to close each document, which the provider would take for its own doing.
    this.ws.close(code, reason);
    this.hocuspocus?.handleClose({ code, reason });
    setTimeout(() => this.ws.terminate(), this.limits.closeMs).unref();
  }

  terminate(): void {
    this.ws.terminate();
  }

  /** Counts work this client caused; closes the socket when it is too much. */
  spend(bytes: number): boolean {
    if (this.bytes.spend(bytes)) return true;
    this.overLimit("message volume");
    return false;
  }

  ticketRefused(): void {
    this.refusedTickets += 1;
    if (this.refusedTickets >= this.limits.refusedTicketsPerSocket) {
      this.overLimit("refused tickets");
    }
  }

  /** Cuts a socket that didn't answer the last heartbeat, and sends the next. */
  heartbeat(): void {
    if (!this.answered) {
      this.ws.terminate();
      return;
    }
    this.answered = false;
    if (this.closing) return;
    this.ws.ping();
    // The provider reconnects unless a message arrives every 30 seconds, and
    // browsers don't show it WebSocket pings.
    this.send(PING);
  }

  private overLimit(what: string): void {
    if (this.closing) return;
    this.close(COLLAB_CLOSE.limit, "limit", { discard: true });
    this.events.limitReached(this, what);
  }

  private receive(data: RawData, isBinary: boolean): void {
    if (this.closing) return;
    if (!isBinary) {
      this.close(1003, "binary messages only", { discard: true });
      return;
    }
    // ws hands over one Buffer with its default binaryType.
    const message = data as Buffer;
    if (!this.messages.spend(1)) {
      this.overLimit("message rate");
      return;
    }
    if (!this.spend(message.byteLength)) return;
    if (!this.session) {
      this.bytesBeforeJoining += message.byteLength;
      if (this.bytesBeforeJoining > this.limits.unauthenticatedBytes) {
        this.overLimit("messages before joining");
        return;
      }
    }
    // Hocuspocus would read a pong as a message for a room and hang up.
    if (message.byteLength === 1 && message[0] === PONG) {
      this.alive();
      return;
    }
    this.hocuspocus?.handleMessage(message);
  }

  private alive(): void {
    this.answered = true;
    this.hocuspocus?.touch();
  }

  private send(data: Uint8Array): void {
    if (this.ws.readyState !== WebSocket.OPEN) return;
    if (this.ws.bufferedAmount + data.byteLength > this.limits.outputBytes) {
      // It reads too slowly to receive a close message as well.
      this.discarding = true;
      this.events.limitReached(this, "unread output");
      this.ws.terminate();
      return;
    }
    this.ws.send(data);
  }
}
