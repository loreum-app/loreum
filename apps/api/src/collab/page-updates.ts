import { Injectable, Logger, type OnModuleDestroy } from "@nestjs/common";
import { reportServerError } from "../common/filters/error-reporting.filter";
import type { RecordsChanged } from "../audit/record-changes";
import { CollabLimits } from "./collab-limits";
import { CollabRooms } from "./collab-rooms";
import { PageViews, showsTextOf } from "./page-views";
import type { PageRoom } from "./room";

/** What this process keeps about a page's room while it is open. */
interface OpenPage {
  room: PageRoom;
  /** Players hear only of changes to what they may read. */
  isPlayer: boolean;
  /** What the player could read when it was last looked at. */
  digest: string | null;
  /** When the page was last looked at, in milliseconds since the epoch. */
  checkedAt: number;
  timer: NodeJS.Timeout | null;
  /** Someone joined, and has to be told to load the page in any case. */
  joined: boolean;
  /**
   * The records whose texts changed since an author's page was last told, or
   * null when anything else may have changed too.
   */
  texts: Set<string> | null;
}

type Records = RecordsChanged["records"];

/**
 * Tells open pages to load again when what they show may have changed. An
 * author's page is told of every change in its world. For a player's page the
 * server first reads the page as the player would, and says something only if
 * that differs from the last time: a message about a hidden record, even one
 * without a name, would tell the player when the authors work on it.
 *
 * A text that is written together is saved every few seconds. Such a save
 * changes nothing on the pages of other records, so a player's page isn't
 * read for it, and an author's page is told whose text it was. Every other
 * change can reach any page, through a name, a link, or what is hidden.
 */
@Injectable()
export class PageUpdates implements OnModuleDestroy {
  private readonly logger = new Logger("Collab");
  private readonly pages = new Map<string, OpenPage>();
  /**
   * The players' pages that wait to be read, by world. They are read one
   * after another, to leave the database's connections, and the worlds take
   * turns, so that a busy one doesn't hold up the others.
   */
  private readonly waiting = new Map<string, Set<string>>();
  private reading: Promise<void> | null = null;

  constructor(
    private readonly rooms: CollabRooms,
    private readonly views: PageViews,
    private readonly limits: CollabLimits,
  ) {}

  onModuleDestroy(): void {
    for (const { timer } of this.pages.values()) if (timer) clearTimeout(timer);
    this.pages.clear();
    this.waiting.clear();
  }

  /** Someone joined the room, whose page may have loaded before a change. */
  joined(name: string, room: PageRoom, isPlayer: boolean): void {
    const page = this.pages.get(name) ?? {
      room,
      isPlayer,
      digest: null,
      checkedAt: 0,
      timer: null,
      joined: false,
      texts: null,
    };
    page.isPlayer = isPlayer;
    page.joined = true;
    page.texts = null;
    this.pages.set(name, page);
    this.check(name, page);
  }

  /**
   * Something in the world changed, or in any world when it isn't known. With
   * `texts`, only texts of these records did.
   */
  worldChanged(projectId: string | null, texts?: Records): void {
    for (const [name, page] of this.pages) {
      if (!this.rooms.isOpen(name)) this.forget(name, page);
      else if (projectId === null || page.room.projectId === projectId) {
        if (page.isPlayer && texts && !showsTextOf(page.room.page!, texts))
          continue;
        if (!texts) page.texts = null;
        else for (const { id } of texts) page.texts?.add(id);
        this.checkSoon(name, page);
      }
    }
  }

  /** At once, or when the page was looked at a moment ago, after that. */
  private checkSoon(name: string, page: OpenPage): void {
    if (page.timer || this.isWaiting(name, page)) return;
    const wait = page.checkedAt + this.limits.pageUpdateMs - Date.now();
    page.timer = setTimeout(() => this.check(name, page), Math.max(0, wait));
    page.timer.unref();
  }

  private check(name: string, page: OpenPage): void {
    if (page.timer) clearTimeout(page.timer);
    page.timer = null;
    if (!page.isPlayer) {
      page.checkedAt = Date.now();
      page.joined = false;
      const { texts } = page;
      page.texts = new Set();
      this.rooms.tell(name, {
        type: "changed",
        ...(texts && { texts: [...texts] }),
      });
      return;
    }
    const { projectId } = page.room;
    const names = this.waiting.get(projectId) ?? new Set();
    this.waiting.set(projectId, names.add(name));
    this.reading ??= this.readWaiting();
  }

  private isWaiting(name: string, { room }: OpenPage): boolean {
    return this.waiting.get(room.projectId)?.has(name) ?? false;
  }

  private async readWaiting(): Promise<void> {
    for (let next = this.takeNext(); next; next = this.takeNext()) {
      const page = this.pages.get(next);
      if (page) await this.checkForPlayer(next, page);
    }
    this.reading = null;
  }

  /** The page to read now. Its world then waits behind the others. */
  private takeNext(): string | undefined {
    for (const [projectId, names] of this.waiting) {
      const [name] = names;
      this.waiting.delete(projectId);
      names.delete(name!);
      if (names.size > 0) this.waiting.set(projectId, names);
      return name;
    }
    return undefined;
  }

  private async checkForPlayer(name: string, page: OpenPage): Promise<void> {
    // A change from here on may be missing in what is read, so it leads to
    // another read.
    page.checkedAt = Date.now();
    const { projectId, readerId, page: address } = page.room;
    let digest: string | null;
    try {
      digest = await this.views.digest(projectId, readerId, address!);
    } catch (error) {
      const { name: kind, code } = error as Error & { code?: string };
      const failure = `Could not read a player's page: ${kind}${code ? ` ${code}` : ""}`;
      this.logger.error(failure);
      reportServerError(new Error(failure));
      this.checkSoon(name, page);
      return;
    }
    if (this.pages.get(name) !== page) return;
    const changed = page.joined || digest !== page.digest;
    page.joined = false;
    page.digest = digest;
    if (changed) this.rooms.tell(name, { type: "changed" });
  }

  private forget(name: string, page: OpenPage): void {
    if (page.timer) clearTimeout(page.timer);
    this.pages.delete(name);
  }
}
