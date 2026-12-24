import { Injectable, Logger, OnModuleDestroy } from "@nestjs/common";
import { AppConfig } from "../config/app.config";
import { PrismaService } from "../prisma/prisma.service";

/** How long the API waits for the web app before giving up on a request. */
const REQUEST_TIMEOUT_MS = 5000;

/** A request that is waiting for more writes to join it. */
interface ScheduledRequest {
  timer: NodeJS.Timeout;
  /** In milliseconds since the epoch. */
  dueAt: number;
  send: () => void;
  /** Resolves once the request finished or was canceled. */
  done: Promise<void>;
  cancel: () => void;
}

/**
 * Asks the web app to drop a world's cached public wiki pages after the world
 * changes, so readers see an edit on their next visit instead of after the
 * wiki's cache time (WIKI_REVALIDATE_SECONDS in the web app). Requests go to
 * the web app's /api/wiki-revalidate route with WIKI_REVALIDATE_SECRET; with
 * no secret configured this does nothing.
 *
 * A failed request is logged and not retried: the wiki's cache time still
 * bounds how stale a page can be.
 */
@Injectable()
export class WikiRevalidationService implements OnModuleDestroy {
  private readonly logger = new Logger(WikiRevalidationService.name);
  /** How long to gather a burst of writes into one request; tests change it. */
  coalesceMs = 500;
  /**
   * The same for automatic saves, which come every few seconds while people
   * write together, and each refresh rebuilds the world's pages.
   */
  autosavedMs = 30_000;
  /** Projects with a request scheduled, so a burst of writes sends one. */
  private readonly scheduled = new Map<string, ScheduledRequest>();
  /** Requests scheduled or under way, which idle waits for. */
  private readonly pending = new Set<Promise<void>>();

  constructor(
    private prisma: PrismaService,
    private config: AppConfig,
  ) {}

  /**
   * Called after a write to a project commits. Schedules one request for the
   * project's current slug when the project is on the public wiki; writes in
   * the next moment join it.
   */
  projectChanged(projectId: string): void {
    this.schedule(projectId, this.coalesceMs);
  }

  /**
   * Called after an automatic save commits. Like projectChanged, with a wait
   * of autosavedMs; an ordinary write meanwhile sends the request sooner.
   */
  projectAutosaved(projectId: string): void {
    this.schedule(projectId, this.autosavedMs);
  }

  /** Sends the project's scheduled request now; resolves once it is done. */
  async flush(projectId: string): Promise<void> {
    const scheduled = this.scheduled.get(projectId);
    scheduled?.send();
    await scheduled?.done;
  }

  private schedule(projectId: string, waitMs: number): void {
    if (!this.config.wikiRevalidation) return;
    const dueAt = Date.now() + waitMs;
    const known = this.scheduled.get(projectId);
    if (known) {
      if (known.dueAt <= dueAt) return;
      clearTimeout(known.timer);
      known.timer = setTimeout(known.send, waitMs).unref();
      known.dueAt = dueAt;
      return;
    }
    let finish!: () => void;
    const done = this.track(new Promise<void>((resolve) => (finish = resolve)));
    const request: ScheduledRequest = {
      dueAt,
      done,
      cancel: finish,
      send: () => {
        clearTimeout(request.timer);
        this.scheduled.delete(projectId);
        void this.sendForProject(projectId).finally(finish);
      },
      timer: setTimeout(() => request.send(), waitMs).unref(),
    };
    this.scheduled.set(projectId, request);
  }

  /**
   * Sends a request for a slug at once: for changes the project's current
   * state can't describe, such as a world leaving the wiki, a rename that
   * retires its old slug, or a deleted world.
   */
  worldChanged(slug: string): Promise<void> {
    return this.track(this.send(slug));
  }

  /** Resolves once every scheduled or running request has finished. */
  async idle(): Promise<void> {
    while (this.pending.size > 0) await Promise.all([...this.pending]);
  }

  private track(request: Promise<void>): Promise<void> {
    this.pending.add(request);
    void request.finally(() => this.pending.delete(request));
    return request;
  }

  private async send(slug: string): Promise<void> {
    const target = this.config.wikiRevalidation;
    if (!target) return;
    try {
      const response = await fetch(target.url, {
        method: "POST",
        headers: {
          authorization: `Bearer ${target.secret}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ slug }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!response.ok) {
        this.logger.warn(
          `Wiki revalidation for "${slug}" returned ${response.status}`,
        );
      }
    } catch (err) {
      this.logger.warn(
        `Wiki revalidation for "${slug}" failed: ${(err as Error).message}`,
      );
    }
  }

  onModuleDestroy() {
    for (const { timer, cancel } of this.scheduled.values()) {
      clearTimeout(timer);
      cancel();
    }
    this.scheduled.clear();
  }

  private async sendForProject(projectId: string) {
    try {
      const project = await this.prisma.project.findUnique({
        where: { id: projectId },
        select: { slug: true, visibility: true },
      });
      if (!project || project.visibility === "PRIVATE") return;
      await this.send(project.slug);
    } catch (err) {
      this.logger.warn(
        `Wiki revalidation for project ${projectId} failed: ${(err as Error).message}`,
      );
    }
  }
}
