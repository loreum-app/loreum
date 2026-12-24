import { getSchema } from "@tiptap/core";
import {
  Hocuspocus,
  type Document,
  type WebSocketLike,
} from "@hocuspocus/server";
import {
  COLLAB_CONTENT_REMOVED,
  COLLAB_FRAGMENT,
  type CollabNotice,
  type CollabPerson,
  type CollabRequest,
  type CollabTicket,
} from "@loreum/types";
import { parseMarkdown, serializeMarkdown } from "@loreum/rich-text";
import {
  readSharedDocument,
  sharedDocumentExtensions,
  writeSharedDocument,
} from "@loreum/rich-text/shared";
import { applyUpdate, Doc, encodeStateAsUpdate, XmlElement } from "yjs";
import { ApiError } from "@/lib/api";

/*
 * The co-editing server for tests of the web app: Hocuspocus itself behind a
 * WebSocket that needs no network, with one text. A test says how the server
 * answers ticket requests, saves when it wants, and closes connections.
 */

const schema = getSchema(sharedDocumentExtensions({ sections: true }));

/** Stands in for the browser's WebSocket. Set `server` before it is used. */
export class PageSocket extends EventTarget {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static server: CoEditingServer | null = null;

  readyState: number = PageSocket.CONNECTING;
  binaryType = "arraybuffer";
  /** Hands what the page sends to the server. */
  receiver: ((data: Uint8Array) => void) | null = null;
  onServerClose: ((code: number) => void) | null = null;

  constructor(readonly url: string) {
    super();
    const { server } = PageSocket;
    queueMicrotask(() => {
      if (this.readyState !== PageSocket.CONNECTING) return;
      if (!server || server.offline) {
        this.closeWith(1006);
        return;
      }
      this.readyState = PageSocket.OPEN;
      server.accept(this);
      this.dispatchEvent(new Event("open"));
    });
  }

  send(data: Uint8Array): void {
    const sent = data.slice();
    queueMicrotask(() => this.receiver?.(sent));
  }

  close(): void {
    this.closeWith(1000);
  }

  closeWith(code: number, reason = ""): void {
    if (this.readyState === PageSocket.CLOSED) return;
    this.readyState = PageSocket.CLOSED;
    this.onServerClose?.(code);
    this.dispatchEvent(Object.assign(new Event("close"), { code, reason }));
  }
}

export const TIDES = {
  projectSlug: "saltmere",
  projectId: "project-1",
  model: "LoreArticle",
  id: "article-1",
  field: "content",
  label: "Tides",
  href: "/projects/saltmere/lore/tides",
} as const;

const ROOM = "project-1/LoreArticle/article-1/content";
/** The rooms of a page and its record, which hold no text. */
const PAGE_ROOM = "project-1/page";
const RECORD_ROOM = "project-1/record/LoreArticle/article-1";

export class CoEditingServer {
  offline = false;
  /** A larger message closes its connection as one that makes a text too large. */
  messageBytes = Infinity;
  /** While true, "save now" gets no answer, as when saves fail. */
  savesFail = false;
  /** Said in place of "saved" while set. */
  unsaved: Pick<
    Extract<CollabNotice, { type: "unsaved" }>,
    "reason" | "message"
  > | null = null;
  userId = "dana";
  mode: CollabTicket["mode"] = "edit";
  epoch = "first";
  /** Thrown for a ticket request in place of a ticket. */
  ticketError: Error | null = null;
  /** What GET /projects/:slug answers, or throws. */
  project: { coEditingEnabled?: boolean } | Error = { coEditingEnabled: true };
  /** The reason the room refuses the next tickets with. */
  refusal: string | null = null;
  ticketRequests = 0;
  /** Whether each author with the record open said that they are editing. */
  editing: boolean[] = [];
  /** What the room says to everyone who joins, before their first sync. */
  noticesOnJoining: CollabNotice[] = [];
  /** The sections that authors said they have seen. */
  seen: string[] = [];
  /** Removes each change with this word in it, and says so to its sender. */
  refusedWord: string | null = null;
  /** The stored text's Yjs state. */
  stored: Uint8Array;

  private readonly sockets = new Set<PageSocket>();
  private saves = 0;
  private hocuspocus = this.createHocuspocus();

  constructor(text = "") {
    this.stored = stateOf(text);
  }

  /** Answers the web app's calls to `api`. */
  api = async (path: string, init?: RequestInit): Promise<unknown> => {
    if (this.offline) throw new TypeError("Failed to fetch");
    if (/\/collab\/(page-)?tickets$/.test(path)) {
      this.ticketRequests += 1;
      if (this.ticketError) throw this.ticketError;
      const request = JSON.parse(String(init?.body ?? "{}")) as {
        field?: string;
      };
      return {
        room: path.endsWith("page-tickets")
          ? PAGE_ROOM
          : request.field
            ? ROOM
            : RECORD_ROOM,
        ticket: "ticket",
        userId: this.userId,
        mode: this.mode,
        epoch: this.epoch,
      } satisfies CollabTicket;
    }
    if (this.project instanceof Error) throw this.project;
    return this.project;
  };

  accept(socket: PageSocket): void {
    this.sockets.add(socket);
    const server: WebSocketLike = {
      send: (data) => {
        const copy = (data as Uint8Array).slice();
        queueMicrotask(() => {
          if (socket.readyState !== PageSocket.OPEN) return;
          socket.dispatchEvent(
            new MessageEvent("message", { data: copy.buffer }),
          );
        });
      },
      close: (code) => socket.closeWith(code ?? 1000),
      get readyState() {
        return socket.readyState;
      },
    };
    const connection = this.hocuspocus.handleConnection(
      server,
      new Request("http://collab.invalid/"),
    );
    socket.receiver = (data) => {
      if (data.byteLength > this.messageBytes) socket.closeWith(4413);
      else connection.handleMessage(data);
    };
    socket.onServerClose = (code) => {
      this.sockets.delete(socket);
      connection.handleClose({ code, reason: "" });
    };
  }

  /** Closes every connection with `code`. */
  closeAll(code: number, reason?: string): void {
    for (const socket of [...this.sockets]) socket.closeWith(code, reason);
  }

  goOffline(): void {
    this.offline = true;
    this.closeAll(1006);
  }

  /** Starts the text again with another document, as after damage. */
  startAgain(text: string, epoch: string): void {
    this.epoch = epoch;
    this.stored = stateOf(text);
    this.hocuspocus = this.createHocuspocus();
    this.closeAll(1012);
  }

  /** Types at the end of the text, as another author's page would. */
  typeElsewhere(change: (document: Doc) => void): void {
    change(this.open);
  }

  /** Saves the open document, and tells everyone. */
  save(): void {
    const document = this.open;
    const save = (this.saves += 1);
    this.stored = encodeStateAsUpdate(document);
    this.tell({ type: "saving", save });
    this.tell(
      this.unsaved
        ? { type: "unsaved", save, ...this.unsaved }
        : { type: "saved", save },
    );
  }

  tell(notice: CollabNotice): void {
    this.open.broadcastStateless(JSON.stringify(notice));
  }

  /** Tells open pages that something in the world changed. */
  tellPages(): void {
    this.hocuspocus.documents
      .get(PAGE_ROOM)
      ?.broadcastStateless(
        JSON.stringify({ type: "changed" } satisfies CollabNotice),
      );
  }

  showPeopleOnRecord(people: CollabPerson[]): void {
    this.hocuspocus.documents.get(RECORD_ROOM)?.broadcastStateless(
      JSON.stringify({
        type: "roster",
        you: "",
        people,
      } satisfies CollabNotice),
    );
  }

  showPeople(people: CollabPerson[], you: string): void {
    this.tell({ type: "roster", you, people });
  }

  /** The text that is open, or stored when nobody has it open. */
  get text(): string {
    const open = this.hocuspocus.documents.get(ROOM);
    return textOf(open ? encodeStateAsUpdate(open) : this.stored);
  }

  private get open(): Document {
    const document = this.hocuspocus.documents.get(ROOM);
    if (!document) throw new Error("Nobody has the text open");
    return document;
  }

  private createHocuspocus(): Hocuspocus {
    return new Hocuspocus({
      quiet: true,
      onAuthenticate: ({ connectionConfig }) => {
        if (this.refusal)
          return Promise.reject(
            Object.assign(new Error(), { reason: this.refusal }),
          );
        connectionConfig.readOnly = this.mode === "read";
        return Promise.resolve();
      },
      onLoadDocument: ({ document, documentName }) => {
        if (documentName === ROOM) applyUpdate(document, this.stored);
        return Promise.resolve();
      },
      connected: ({ connection }) => {
        for (const notice of this.noticesOnJoining)
          connection.sendStateless(JSON.stringify(notice));
        return Promise.resolve();
      },
      beforeSync: ({ payload }) => {
        if (
          this.refusedWord &&
          new TextDecoder().decode(payload).includes(this.refusedWord)
        ) {
          this.closeAll(1012, COLLAB_CONTENT_REMOVED);
          throw new Error();
        }
        return Promise.resolve();
      },
      onStateless: ({ payload }) => {
        const request = JSON.parse(payload) as CollabRequest;
        if (request.type === "sections-seen") this.seen.push(...request.ids);
        else if (request.type === "editing") this.editing.push(request.editing);
        else if (!this.savesFail) this.save();
        return Promise.resolve();
      },
    });
  }
}

/** The Yjs state of a Markdown text. */
export function stateOf(text: string): Uint8Array {
  const document = new Doc();
  writeSharedDocument(
    document.getXmlFragment(COLLAB_FRAGMENT),
    parseMarkdown(schema, text, []).doc,
  );
  return encodeStateAsUpdate(document);
}

export function textOf(state: Uint8Array | Doc): string {
  let document = state;
  if (!(document instanceof Doc)) {
    document = new Doc();
    applyUpdate(document, state as Uint8Array);
  }
  return serializeMarkdown(
    readSharedDocument(document.getXmlFragment(COLLAB_FRAGMENT), schema),
  );
}

/** Adds a paragraph at the end, as an editor would. */
export function typeParagraph(document: Doc, words: string): void {
  const state = new Doc();
  applyUpdate(state, stateOf(words));
  const [paragraph] = state.getXmlFragment(COLLAB_FRAGMENT).toArray();
  const fragment = document.getXmlFragment(COLLAB_FRAGMENT);
  fragment.insert(fragment.length, [paragraph!.clone() as never]);
}

/** Adds an empty secret section at the start. */
export function addSection(document: Doc, id: string): void {
  const section = new XmlElement("restrictedSection");
  section.setAttribute("id", id);
  section.insert(0, [new XmlElement("paragraph")]);
  document.getXmlFragment(COLLAB_FRAGMENT).insert(0, [section]);
}

export const apiError = (status: number, error?: string) =>
  new ApiError(status, { statusCode: status, error }, `Refused with ${status}`);
