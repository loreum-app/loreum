import { setTimeout as sleep } from "node:timers/promises";
import {
  HocuspocusProvider,
  HocuspocusProviderWebsocket,
} from "@hocuspocus/provider";
import {
  COLLAB_SCHEMA_VERSION,
  type CollabNotice,
  type CollabTicket,
} from "@loreum/types";
import { WebSocket } from "ws";
import * as Y from "yjs";
import { addBlock } from "../../src/test/shared-text";
import type { Article, Person } from "./world";

/** The waits of the web app's SharedText. */
const FIRST_RETRY_MS = 500;
const LONGEST_RETRY_MS = 30_000;
const LIMITED_MS = 30_000;
const KEY_MS = 150;

export interface WriterTimes {
  /** From the last key of a burst until everything typed was saved. */
  afterLastKey: number[];
  /** The age of the oldest unsaved key when a save stored it. */
  oldestUnsaved: number[];
  /** From a lost connection until the text was in sync again. */
  reconnected: number[];
}

/**
 * Someone who writes in an article as the web editor does: one socket, one
 * message and one cursor position for each key, and a new ticket for each
 * connection. Every word they type is numbered, so that a check of the stored
 * text finds each one that is missing or doubled.
 */
export class Writer {
  readonly document = new Y.Doc();
  readonly times: WriterTimes = {
    afterLastKey: [],
    oldestUnsaved: [],
    reconnected: [],
  };
  readonly closeCodes: number[] = [];
  readonly refusedTickets: number[] = [];
  readonly unsavedNotices: string[] = [];
  /** Words typed so far. */
  words = 0;

  private provider: HocuspocusProvider | null = null;
  private socket: HocuspocusProviderWebsocket | null = null;
  private readonly own = new Y.XmlText();
  private epoch: string | null = null;
  private lostAt: number | null = null;
  private failures = 0;
  private left = false;
  private edits = 0;
  private saved = 0;
  private saving: number | null = null;
  private lastKeyAt = 0;
  private unsavedKeys: { edit: number; at: number }[] = [];

  constructor(
    private readonly person: Person,
    readonly article: Article,
    /** Where requests go now, as the reverse proxy decides it. */
    private readonly origin: () => string,
    readonly tag: string,
  ) {
    this.document.on("update", (_update: Uint8Array, by: unknown) => {
      if (by instanceof HocuspocusProvider) return;
      this.edits += 1;
      this.lastKeyAt = performance.now();
      this.unsavedKeys.push({ edit: this.edits, at: this.lastKeyAt });
    });
  }

  get synced(): boolean {
    return this.provider?.isSynced ?? false;
  }

  get allSaved(): boolean {
    return this.saved === this.edits;
  }

  /** Opens the text and starts a paragraph of this writer's own. */
  async open(): Promise<void> {
    void this.connect();
    await until(() => this.synced, 120_000, `${this.tag} joins`);
    const block = new Y.XmlElement("paragraph");
    block.insert(0, [this.own]);
    addBlock(this.document, block);
  }

  /** Types this many words, one key after another. */
  async type(count: number, keyMs = KEY_MS): Promise<void> {
    for (let i = 0; i < count; i++) {
      const word = `${this.tag}n${(this.words += 1)} `;
      for (const key of word) {
        this.document.transact(() => this.own.insert(this.own.length, key));
        const { awareness } = this.provider ?? {};
        const at = Y.createRelativePositionFromTypeIndex(
          this.own,
          this.own.length,
        );
        awareness?.setLocalStateField("cursor", { anchor: at, head: at });
        await sleep(keyMs);
      }
    }
  }

  /** Types bursts with pauses in which everything is saved, until `end`. */
  async writeUntil(end: number): Promise<void> {
    while (performance.now() < end) {
      await this.type(2 + Math.floor(Math.random() * 5));
      const lastKeyAt = this.lastKeyAt;
      await this.untilSaved();
      this.times.afterLastKey.push(performance.now() - lastKeyAt);
      await sleep(Math.random() * 3_000);
    }
  }

  untilSaved(timeoutMs = 180_000): Promise<void> {
    return until(() => this.allSaved, timeoutMs, `${this.tag} is saved`);
  }

  /** Cuts the connection, as a network that fails does. */
  cut(): void {
    (this.socket?.webSocket as unknown as WebSocket | null)?.terminate();
  }

  leave(): void {
    this.left = true;
    this.disconnect();
  }

  private disconnect(): void {
    this.provider?.destroy();
    this.socket?.destroy();
    this.provider = null;
    this.socket = null;
    this.saving = null;
  }

  private async connect(): Promise<void> {
    if (this.left) return;
    let ticket: CollabTicket;
    try {
      ticket = await this.ticket();
    } catch (error) {
      return this.retry(error instanceof Limited ? LIMITED_MS : undefined);
    }
    if (this.epoch !== null && this.epoch !== ticket.epoch) {
      throw new Error(`${this.tag}: the document was started again`);
    }
    this.epoch = ticket.epoch;
    const { person } = this;
    const origin = this.origin();
    class PageSocket extends WebSocket {
      constructor(url: string) {
        super(url, {
          origin: process.env.CORS_ORIGIN,
          headers: { "x-forwarded-for": person.headers["x-forwarded-for"] },
        });
      }
    }
    const socket = new HocuspocusProviderWebsocket({
      url: `${origin.replace("http", "ws")}/v1/collab`,
      WebSocketPolyfill: PageSocket,
      // Every connection needs a new ticket, so connect() makes them.
      delay: 24 * 60 * 60 * 1000,
    });
    const provider = new HocuspocusProvider({
      websocketProvider: socket,
      name: ticket.room,
      token: ticket.ticket,
      document: this.document,
    });
    this.socket = socket;
    this.provider = provider;
    provider.on("stateless", ({ payload }: { payload: string }) =>
      this.noticed(JSON.parse(payload) as CollabNotice),
    );
    provider.on("synced", () => {
      this.failures = 0;
      if (this.lostAt !== null) {
        this.times.reconnected.push(performance.now() - this.lostAt);
        this.lostAt = null;
      }
      provider.sendStateless(JSON.stringify({ type: "save-now" }));
    });
    provider.on("authenticationFailed", () => this.lost(provider));
    socket.on("close", ({ event }: { event: { code: number } }) => {
      this.closeCodes.push(event.code);
      this.lost(provider);
    });
    provider.attach();
  }

  private lost(provider: HocuspocusProvider): void {
    if (this.left || this.provider !== provider) return;
    this.lostAt ??= performance.now();
    this.disconnect();
    this.retry();
  }

  private retry(longest?: number): void {
    longest ??= Math.min(LONGEST_RETRY_MS, FIRST_RETRY_MS * 2 ** this.failures);
    this.failures += 1;
    setTimeout(() => void this.connect(), longest * (0.5 + Math.random() / 2));
  }

  private async ticket(): Promise<CollabTicket> {
    const { article, person } = this;
    const res = await fetch(
      `${this.origin()}/v1/projects/${article.world}/collab/tickets`,
      {
        method: "POST",
        headers: { ...person.headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "LoreArticle",
          id: article.id,
          field: "content",
          schemaVersion: COLLAB_SCHEMA_VERSION,
        }),
        signal: AbortSignal.timeout(20_000),
      },
    );
    if (res.status === 201) return (await res.json()) as CollabTicket;
    this.refusedTickets.push(res.status);
    const body = await res.text();
    if (res.status === 429) throw new Limited();
    if (res.status !== 503 && res.status < 500) {
      console.error(`${this.tag}: ticket refused with ${res.status} ${body}`);
    }
    throw new Error(`ticket refused with ${res.status}`);
  }

  private noticed(notice: CollabNotice): void {
    if (notice.type === "saving") {
      // Everything the server has by now is in this save.
      this.saving = this.provider?.hasUnsyncedChanges ? null : this.edits;
    } else if (notice.type === "saved" && this.saving !== null) {
      this.saved = this.saving;
      const [oldest] = this.unsavedKeys;
      if (oldest && oldest.edit <= this.saved) {
        this.times.oldestUnsaved.push(performance.now() - oldest.at);
      }
      this.unsavedKeys = this.unsavedKeys.filter(
        ({ edit }) => edit > this.saved,
      );
    } else if (notice.type === "unsaved") {
      this.unsavedNotices.push(notice.message);
    }
  }
}

class Limited extends Error {}

export async function until(
  check: () => boolean | Promise<boolean>,
  timeoutMs: number,
  what: string,
  everyMs = 20,
): Promise<void> {
  const end = performance.now() + timeoutMs;
  while (!(await check())) {
    if (performance.now() > end) {
      throw new Error(`Not within ${timeoutMs / 1000} s: ${what}`);
    }
    await sleep(everyMs);
  }
}
