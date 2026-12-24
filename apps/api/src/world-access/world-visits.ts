import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";

/** How often the visits noted since the last write are saved. */
export const VISIT_FLUSH_MS = 30_000;

/**
 * When each person last had each world open: the latest request their
 * signed-in session made to one of its workspace routes (WorldAccessGuard).
 * API keys and AI connections don't count, since the person sees nothing of
 * what those read. Emails about a world leave out what happened before it.
 *
 * Requests only note the time in memory. The latest time per person and
 * world is written every VISIT_FLUSH_MS and at shutdown, so requests never
 * wait for it and the stored time is exact. A process that crashes loses at
 * most that much.
 */
@Injectable()
export class WorldVisits implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WorldVisits.name);
  private noted = new Map<
    string,
    { userId: string; projectId: string; openedAt: Date }
  >();
  private timer: NodeJS.Timeout | null = null;

  constructor(private prisma: PrismaService) {}

  onModuleInit(): void {
    this.timer = setInterval(() => void this.flush(), VISIT_FLUSH_MS);
    this.timer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.flush();
  }

  note(userId: string, projectId: string, openedAt = new Date()): void {
    this.noted.set(`${userId}:${projectId}`, { userId, projectId, openedAt });
  }

  /** Writes the noted visits. A failed write keeps them for the next one. */
  async flush(): Promise<void> {
    if (this.noted.size === 0) return;
    const visits = this.noted;
    this.noted = new Map();
    // In one order, so two processes writing the same rows can't deadlock.
    const rows = [...visits.entries()]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([, visit]) => visit);
    try {
      // The joins leave out worlds and accounts deleted since.
      await this.prisma.$executeRaw`
        INSERT INTO "world_visits" ("userId", "projectId", "openedAt")
        SELECT v."userId", v."projectId", v."openedAt"
        FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
          AS v("userId" text, "projectId" text, "openedAt" timestamp(3))
        JOIN "users" u ON u."id" = v."userId"
        JOIN "projects" p ON p."id" = v."projectId"
        ORDER BY v."userId", v."projectId"
        ON CONFLICT ("userId", "projectId") DO UPDATE
          SET "openedAt" = GREATEST("world_visits"."openedAt", EXCLUDED."openedAt")`;
    } catch (error) {
      this.logger.warn(
        `Could not save ${rows.length} world visits: ${(error as Error).message}`,
      );
      for (const [key, visit] of visits) {
        if (!this.noted.has(key)) this.noted.set(key, visit);
      }
    }
  }
}
