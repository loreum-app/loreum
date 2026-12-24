import { Injectable, Logger, type OnModuleDestroy } from "@nestjs/common";
import { reportServerError } from "../common/filters/error-reporting.filter";
import { CollabLimits } from "./collab-limits";
import { CollabRooms } from "./collab-rooms";
import { PageViews } from "./page-views";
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
}

/**
 * Tells open pages to load again when what they show may have changed. An
 * author's page is told of every change in its world. For a player's page the
 * server first reads the page as the player would, and says something only if
 * that differs from the last time: a message about a hidden record, even one
 * without a name, would tell the player when the authors work on it.
 */
@Injectable()
export class PageUpdates implements OnModuleDestroy {
  private readonly logger = new Logger("Collab");
  private readonly pages = new Map<string, OpenPage>();
  /** Pages are read one after another, to leave the database's connections. */
  private reading: Promise<void> = Promise.resolve();

  constructor(
    private readonly rooms: CollabRooms,
    private readonly views: PageViews,
    private readonly limits: CollabLimits,
  ) {}

  onModuleDestroy(): void {
    for (const { timer } of this.pages.values()) if (timer) clearTimeout(timer);
    this.pages.clear();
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
    };
    page.isPlayer = isPlayer;
    page.joined = true;
    this.pages.set(name, page);
    this.check(name, page);
  }

  /** Something in the world changed, or in any world when it isn't known. */
  worldChanged(projectId: string | null): void {
    for (const [name, page] of this.pages) {
      if (!this.rooms.isOpen(name)) this.forget(name, page);
      else if (projectId === null || page.room.projectId === projectId) {
        this.checkSoon(name, page);
      }
    }
  }

  /** At once, or when the page was looked at a moment ago, after that. */
  private checkSoon(name: string, page: OpenPage): void {
    if (page.timer) return;
    const wait = page.checkedAt + this.limits.pageUpdateMs - Date.now();
    page.timer = setTimeout(() => this.check(name, page), Math.max(0, wait));
    page.timer.unref();
  }

  private check(name: string, page: OpenPage): void {
    if (page.timer) clearTimeout(page.timer);
    page.timer = null;
    page.checkedAt = Date.now();
    if (!page.isPlayer) {
      page.joined = false;
      this.rooms.tell(name, { type: "changed" });
      return;
    }
    this.reading = this.reading.then(() => this.checkForPlayer(name, page));
  }

  private async checkForPlayer(name: string, page: OpenPage): Promise<void> {
    if (this.pages.get(name) !== page) return;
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
