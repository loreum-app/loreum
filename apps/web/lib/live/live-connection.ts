import { HocuspocusProvider } from "@hocuspocus/provider";
import { Doc } from "yjs";
import {
  COLLAB_CLOSE,
  type CollabModel,
  type CollabNotice,
  type CollabPageTicketRequest,
  type CollabPerson,
  type CollabRequest,
  type CollabTicket,
  type CollabTicketRequest,
} from "@loreum/types";
import { api, ApiError } from "@/lib/api";
import { Socket, SOCKET_TIMES, waitBeforeRetry } from "../co-editing/socket";

/*
 * What an open page hears from the server: when to load again, and who else
 * has its record open. It carries no text. Losing the connection takes
 * nothing from the page, so it is tried again quietly; on every joining the
 * server says to load again, which makes up for what was missed.
 */

export interface LiveRooms {
  projectSlug: string;
  /** The page's own room, or undefined for a dialog on a page that has one. */
  page?: CollabPageTicketRequest;
  /** The record whose room to join, which only authors may. */
  record?: { model: CollabModel; id: string };
}

export interface LiveListener {
  /**
   * What the page shows may have changed. With `texts`, only the texts of the
   * records with these ids did.
   */
  changed: (texts?: string[]) => void;
  /** Who has the record open, this tab included; nobody without a connection. */
  people: (people: CollabPerson[]) => void;
  /** What the person may do in the world may have changed. */
  accessChanged: () => void;
}

type RoomKind = "page" | "record";

export class LiveConnection {
  private connection: {
    socket: Socket;
    providers: HocuspocusProvider[];
  } | null = null;
  private recordRoom: HocuspocusProvider | null = null;
  /** The rooms the server hasn't refused for good. */
  private readonly wanted: Set<RoomKind>;
  /** Changes with every connection, so that a late answer is ignored. */
  private attempt = 0;
  private failures = 0;
  private editing = false;
  private closed = false;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private joinTimer: ReturnType<typeof setTimeout> | null = null;
  private steadyTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly rooms: LiveRooms,
    private readonly listener: LiveListener,
  ) {
    this.wanted = new Set(
      (["page", "record"] as const).filter((kind) => rooms[kind]),
    );
    window.addEventListener("online", this.connectNow);
    window.addEventListener("offline", this.wentOffline);
    void this.connect();
  }

  close(): void {
    this.closed = true;
    this.attempt += 1;
    this.disconnect();
    window.removeEventListener("online", this.connectNow);
    window.removeEventListener("offline", this.wentOffline);
  }

  /** Whether this tab has one of the record's forms or texts open. */
  setEditing(editing: boolean): void {
    if (this.editing === editing) return;
    this.editing = editing;
    if (this.recordRoom?.synced) this.sayEditing();
  }

  private sayEditing(): void {
    const request: CollabRequest = { type: "editing", editing: this.editing };
    this.recordRoom?.sendStateless(JSON.stringify(request));
  }

  private connect = async (): Promise<void> => {
    this.disconnect();
    if (this.closed || this.wanted.size === 0) return;
    const attempt = (this.attempt += 1);
    const isCurrent = () => attempt === this.attempt;
    const kinds = [...this.wanted];
    const answers = await Promise.allSettled(
      kinds.map((kind) => this.requestTicket(kind)),
    );
    if (!isCurrent()) return;

    const tickets: { kind: RoomKind; ticket: CollabTicket }[] = [];
    let failed = false;
    let limited = false;
    answers.forEach((answer, i) => {
      const kind = kinds[i]!;
      if (answer.status === "fulfilled") {
        tickets.push({ kind, ticket: answer.value });
        return;
      }
      const error: unknown = answer.reason;
      if (!(error instanceof ApiError) || error.status >= 500) failed = true;
      else if (error.status === 429) failed = limited = true;
      else {
        this.wanted.delete(kind);
        // The page itself finds out what became of it.
        if (kind === "page") this.listener.changed();
      }
    });
    if (failed) {
      this.retry(limited);
      return;
    }
    if (tickets.length > 0) this.join(tickets, isCurrent);
  };

  private requestTicket(kind: RoomKind): Promise<CollabTicket> {
    const { projectSlug, page, record } = this.rooms;
    const body: CollabPageTicketRequest | CollabTicketRequest =
      kind === "page" ? page! : record!;
    return api<CollabTicket>(
      `/projects/${encodeURIComponent(projectSlug)}/collab/${kind === "page" ? "page-tickets" : "tickets"}`,
      {
        method: "POST",
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(SOCKET_TIMES.joinMs),
      },
    );
  }

  private join(
    tickets: { kind: RoomKind; ticket: CollabTicket }[],
    isCurrent: () => boolean,
  ): void {
    const socket = new Socket();
    let missing = tickets.length;
    const lost = (limited: boolean) => {
      if (isCurrent()) this.retry(limited);
    };
    const providers = tickets.map(({ kind, ticket }) => {
      const provider = new HocuspocusProvider({
        websocketProvider: socket,
        name: ticket.room,
        document: new Doc(),
        token: ticket.ticket,
        onAuthenticationFailed: () => lost(true),
        onClose: ({ event }) => {
          if (!isCurrent()) return;
          if (event.code === COLLAB_CLOSE.accessChanged)
            this.listener.accessChanged();
          if (
            event.code === COLLAB_CLOSE.accessChanged &&
            this.failures === 0
          ) {
            // The answer to the ticket request usually says what changed.
            this.failures = 1;
            void this.connect();
          } else this.retry(event.code === COLLAB_CLOSE.limit);
        },
        onSynced: () => {
          if (!isCurrent()) return;
          if (kind === "record" && this.editing) this.sayEditing();
          missing -= 1;
          if (missing > 0) return;
          if (this.joinTimer) clearTimeout(this.joinTimer);
          this.steadyTimer = setTimeout(() => {
            this.failures = 0;
          }, SOCKET_TIMES.steadyMs);
        },
        onStateless: ({ payload }) => {
          if (!isCurrent()) return;
          const notice = JSON.parse(payload) as CollabNotice;
          if (notice.type === "changed") this.listener.changed(notice.texts);
          else if (notice.type === "roster")
            this.listener.people(notice.people);
        },
      });
      if (kind === "record") this.recordRoom = provider;
      provider.attach();
      return provider;
    });
    this.connection = { socket, providers };
    this.joinTimer = setTimeout(() => lost(false), SOCKET_TIMES.joinMs);
    void socket.connect();
  }

  private disconnect(): void {
    for (const timer of [this.retryTimer, this.joinTimer, this.steadyTimer])
      if (timer) clearTimeout(timer);
    this.retryTimer = this.joinTimer = this.steadyTimer = null;
    const { connection } = this;
    if (!connection) return;
    this.connection = null;
    this.recordRoom = null;
    for (const provider of connection.providers) provider.destroy();
    connection.socket.destroy();
    if (this.rooms.record && !this.closed) this.listener.people([]);
  }

  private retry(limited: boolean): void {
    // What the lost connection still says is ignored.
    this.attempt += 1;
    this.disconnect();
    if (this.closed) return;
    this.retryTimer = setTimeout(
      () => void this.connect(),
      waitBeforeRetry(this.failures, limited),
    );
    this.failures += 1;
  }

  private connectNow = (): void => {
    if (this.connection) return;
    this.failures = 0;
    void this.connect();
  };

  private wentOffline = (): void => this.retry(false);
}
