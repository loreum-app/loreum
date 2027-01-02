import type { AddressInfo } from "node:net";
import {
  HocuspocusProvider,
  HocuspocusProviderWebsocket,
} from "@hocuspocus/provider";
import type { INestApplication } from "@nestjs/common";
import type { TestingModuleBuilder } from "@nestjs/testing";
import {
  COLLAB_SCHEMA_VERSION,
  type CollabAwarenessState,
  type CollabNotice,
  type CollabPageTicketRequest,
  type CollabPerson,
  type CollabTicket,
  type CollabTicketRequest,
} from "@loreum/types";
import { expect, vi } from "vitest";
import { WebSocket } from "ws";
import * as Y from "yjs";
import { CollabLimits } from "../collab/collab-limits";
import { type TextRoom, roomName } from "../collab/room";
import {
  RoomDocuments,
  type LoadedText,
  RoomGone,
  type Unsaved,
} from "../collab/room-documents";
import { createTestApp } from "./helpers";
import type { Session } from "./world-members";

export const WEB_ORIGIN = "http://localhost:3020";

/** Keeps the documents of text rooms in memory, as Yjs updates. */
export class InMemoryRoomDocuments extends RoomDocuments {
  readonly stored = new Map<string, Uint8Array>();
  readonly contributors: string[][] = [];
  readonly closedRooms: string[] = [];
  /** Rooms whose record was deleted. */
  readonly gone = new Set<string>();
  /** While set, saves fail with it. */
  failure: Error | null = null;
  failedSaves = 0;

  open(): Promise<string> {
    return Promise.resolve("in-memory");
  }

  async load(room: TextRoom, document: Y.Doc): Promise<LoadedText> {
    const name = roomName(room);
    if (this.gone.has(name)) throw new RoomGone();
    const update = this.stored.get(name);
    if (update) Y.applyUpdate(document, update);
    return { epoch: await this.open(), unsaved: null };
  }

  save(
    room: TextRoom,
    document: Y.Doc,
    contributorIds: string[],
  ): Promise<Unsaved | null> {
    const name = roomName(room);
    if (this.gone.has(name)) return Promise.reject(new RoomGone());
    if (this.failure) {
      this.failedSaves += 1;
      return Promise.reject(this.failure);
    }
    const update = Y.encodeStateAsUpdate(document);
    const before = this.stored.get(name);
    this.stored.set(name, before ? Y.mergeUpdates([before, update]) : update);
    this.contributors.push(contributorIds);
    return Promise.resolve(null);
  }

  async storeUnsaved(room: TextRoom, document: Y.Doc): Promise<void> {
    if (this.failure) throw this.failure;
    this.stored.set(roomName(room), Y.encodeStateAsUpdate(document));
  }

  removeUnreadable(): boolean {
    return false;
  }

  unshared(): Promise<string[]> {
    return Promise.resolve([]);
  }

  sectionsSeen(): Promise<void> {
    return Promise.resolve();
  }

  refresh(): Promise<void> {
    return Promise.resolve();
  }

  closed(room: TextRoom): Promise<void> {
    this.closedRooms.push(roomName(room));
    return Promise.resolve();
  }

  /** The stored text of a room, or null when nothing was stored. */
  textOf(name: string): string | null {
    const update = this.stored.get(name);
    if (!update) return null;
    const document = new Y.Doc();
    Y.applyUpdate(document, update);
    return document.getText("text").toString();
  }
}

/** The API with co-editing on, its texts in memory, and these limits. */
export async function createCollabApp(limits: Partial<CollabLimits> = {}) {
  const documents = new InMemoryRoomDocuments();
  const test = await createCoEditingApp(limits, (builder) =>
    builder.overrideProvider(RoomDocuments).useValue(documents),
  );
  return { ...test, documents };
}

/** The API with co-editing on, as it stores texts, and these limits. */
export async function createCoEditingApp(
  limits: Partial<CollabLimits> = {},
  override = (builder: TestingModuleBuilder) => builder,
) {
  process.env.CO_EDITING_ENABLED = "true";
  try {
    return await createTestApp({
      override: (builder) =>
        override(builder)
          .overrideProvider(CollabLimits)
          .useValue(Object.assign(new CollabLimits(), limits)),
    });
  } catch (error) {
    delete process.env.CO_EDITING_ENABLED;
    throw error;
  }
}

export function portOf(app: INestApplication): number {
  return (app.getHttpServer().address() as AddressInfo).port;
}

export function socketUrl(app: INestApplication): string {
  return `ws://127.0.0.1:${portOf(app)}/v1/collab`;
}

/** Opens a bare socket as a page of the web app would. */
export function openSocket(
  app: INestApplication,
  origin: string | undefined = WEB_ORIGIN,
  headers: Record<string, string> = {},
): WebSocket {
  return new WebSocket(socketUrl(app), { origin, headers });
}

/** The status an upgrade request got: 101 when the socket opened. */
export function upgradeStatus(socket: WebSocket): Promise<number> {
  return new Promise((resolve, reject) => {
    socket.on("open", () => resolve(101));
    socket.on("unexpected-response", (_req, res) => {
      resolve(res.statusCode ?? 0);
      res.destroy();
    });
    socket.on("error", reject);
  });
}

class PageSocket extends WebSocket {
  constructor(url: string) {
    super(url, { origin: WEB_ORIGIN });
  }
}

/** Someone's open tab: one socket, on which it joins rooms. */
export class CollabTab {
  readonly connection: HocuspocusProviderWebsocket;
  readonly closed: Promise<{ code: number; reason: string }>;
  private readonly rooms: HocuspocusProvider[] = [];

  constructor(url: string) {
    this.connection = new HocuspocusProviderWebsocket({
      url,
      WebSocketPolyfill: PageSocket,
      // Long enough that no test sees the provider connect again.
      delay: 60_000,
    });
    this.closed = new Promise((resolve) => {
      this.connection.on(
        "close",
        ({ event }: { event: { code: number; reason: string } }) =>
          resolve({ code: event.code, reason: event.reason }),
      );
    });
  }

  /**
   * Joins a room; resolves once in it, or with the reason it was refused.
   * `whenAdmitted` runs before the document's first sync.
   */
  async join(
    { room, ticket }: Pick<CollabTicket, "room" | "ticket">,
    document = new Y.Doc(),
    whenAdmitted: () => void = () => undefined,
  ): Promise<CollabRoomTab> {
    const provider = new HocuspocusProvider({
      websocketProvider: this.connection,
      name: room,
      token: ticket,
      document,
    });
    this.rooms.push(provider);
    provider.on("authenticated", whenAdmitted);
    const joined = new CollabRoomTab(provider, room);
    const settled = Promise.race([
      new Promise<void>((resolve) => provider.on("synced", () => resolve())),
      new Promise<void>((resolve) =>
        provider.on("authenticationFailed", () => resolve()),
      ),
    ]);
    provider.attach();
    await settled;
    return joined;
  }

  /** Sends bytes as they are, as a client that breaks the rules could. */
  sendRaw(data: Uint8Array | string): void {
    (this.connection.webSocket as unknown as WebSocket).send(data);
  }

  leave(): void {
    this.rooms.forEach((provider) => provider.destroy());
    this.connection.destroy();
  }
}

export class CollabRoomTab {
  readonly notices: CollabNotice[] = [];
  refusal: string | null = null;

  constructor(
    readonly provider: HocuspocusProvider,
    readonly room: string,
  ) {
    provider.on("stateless", ({ payload }: { payload: string }) =>
      this.notices.push(JSON.parse(payload) as CollabNotice),
    );
    provider.on("authenticationFailed", ({ reason }: { reason: string }) => {
      this.refusal = reason;
    });
  }

  /** Asks the server to save now, as a page does for "Done". */
  saveNow(): void {
    this.provider.sendStateless(JSON.stringify({ type: "save-now" }));
  }

  /** Says whether this page has one of the record's forms open. */
  setEditing(editing: boolean): void {
    this.provider.sendStateless(JSON.stringify({ type: "editing", editing }));
  }

  /** How often the page was told to load again, once on joining. */
  get changes(): number {
    return this.notices.filter((notice) => notice.type === "changed").length;
  }

  type(text: string): void {
    this.shared.insert(this.shared.length, text);
  }

  /** Sends a Yjs update that this tab's own document may not contain. */
  sendUpdate(update: Uint8Array): void {
    this.provider.documentUpdateHandler(update, null);
  }

  get text(): string {
    return this.shared.toString();
  }

  private get shared(): Y.Text {
    return this.provider.document.getText("text");
  }

  get people(): CollabPerson[] {
    const rosters = this.notices.filter((notice) => notice.type === "roster");
    return rosters.at(-1)?.people ?? [];
  }

  /** The presence of everyone else, as this tab received it. */
  get others(): CollabAwarenessState[] {
    const { awareness, document } = this.provider;
    return [...awareness!.getStates()]
      .filter(([clientId]) => clientId !== document.clientID)
      .map(([, state]) => state as CollabAwarenessState);
  }
}

/** What a page of this release sends to join a text. */
export function sharedText(
  model: CollabTicketRequest["model"],
  id: string,
  field: string,
): CollabTicketRequest {
  return { model, id, field, schemaVersion: COLLAB_SCHEMA_VERSION };
}

/** Opens tabs in an app and closes them all at the end of a test. */
export function collabTabs(
  app: INestApplication,
  as: (
    session: Session,
    method: "post",
    path: string,
  ) => import("supertest").Test,
) {
  const tabs: CollabTab[] = [];

  function open(): CollabTab {
    const tab = new CollabTab(socketUrl(app));
    tabs.push(tab);
    return tab;
  }

  async function ticket(
    session: Session,
    slug: string,
    record: CollabTicketRequest,
  ): Promise<CollabTicket> {
    const res = await as(session, "post", `/v1/projects/${slug}/collab/tickets`)
      .send(record)
      .expect(201);
    return res.body as CollabTicket;
  }

  /** Opens a tab of `session` in the room of `record`. */
  async function join(
    session: Session,
    slug: string,
    record: CollabTicketRequest,
    document?: Y.Doc,
  ): Promise<CollabRoomTab & { tab: CollabTab }> {
    const issued = await ticket(session, slug, record);
    const tab = open();
    const room = await tab.join(issued, document);
    expect(room.refusal).toBeNull();
    return Object.assign(room, { tab });
  }

  /** Opens a page of `session` that is told when to load again. */
  async function openPage(
    session: Session,
    slug: string,
    request: CollabPageTicketRequest = {},
  ): Promise<CollabRoomTab & { tab: CollabTab }> {
    const res = await as(
      session,
      "post",
      `/v1/projects/${slug}/collab/page-tickets`,
    )
      .send(request)
      .expect(201);
    const tab = open();
    const room = await tab.join(res.body as CollabTicket);
    expect(room.refusal).toBeNull();
    await eventually(() => expect(room.changes).toBe(1));
    return Object.assign(room, { tab });
  }

  function closeAll(): void {
    tabs.splice(0).forEach((tab) => tab.leave());
  }

  return { open, ticket, join, openPage, closeAll };
}

/** The parts of a document, sent or stored, that wait for a missing one. */
export function waitingParts(document: Y.Doc) {
  const { pendingStructs, pendingDs } = document.store;
  return { inserts: pendingStructs, deletions: pendingDs };
}

/** Waits until `check` passes. */
export function eventually(check: () => void | Promise<void>): Promise<void> {
  return vi.waitFor(check, { timeout: 5_000, interval: 20 });
}
