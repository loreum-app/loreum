import { Injectable, Logger, OnModuleDestroy } from "@nestjs/common";
import { AppConfig } from "../config/app.config";
import { PrismaService } from "../prisma/prisma.service";

/** How long the API waits for the web app before giving up on a request. */
const REQUEST_TIMEOUT_MS = 5000;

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
  /** Projects with a request scheduled, so a burst of writes sends one. */
  private readonly scheduled = new Map<
    string,
    { timer: NodeJS.Timeout; cancel: () => void }
  >();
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
    if (!this.config.wikiRevalidation || this.scheduled.has(projectId)) return;
    const sent = new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        this.scheduled.delete(projectId);
        void this.sendForProject(projectId).finally(resolve);
      }, this.coalesceMs);
      timer.unref();
      this.scheduled.set(projectId, { timer, cancel: resolve });
    });
    this.track(sent);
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
