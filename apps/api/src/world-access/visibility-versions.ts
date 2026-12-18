import { Injectable, Logger, OnModuleInit } from "@nestjs/common";
import { SharedRedis } from "../redis/shared-redis";
import { forgetWorldHiding, useWorldVersions } from "./visibility";

const key = (projectId: string) => `visibility:version:${projectId}`;

/**
 * A version per world that moves whenever what its readers may see can
 * change: every committed change to its records (AuditLedgerService) and
 * every change to who plays which character (MembersService). Visibility
 * caches each world's hidden records by this version, so every API process
 * drops its copy at the next request after a change. Kept in Redis, which
 * all processes share; while Redis is down no version is known and every
 * request loads afresh.
 */
@Injectable()
export class VisibilityVersions implements OnModuleInit {
  private readonly logger = new Logger(VisibilityVersions.name);

  constructor(private redis: SharedRedis) {}

  onModuleInit(): void {
    useWorldVersions(async (projectId) =>
      this.redis.ready ? ((await this.redis.get(key(projectId))) ?? "0") : null,
    );
  }

  /** Moves the world's version on; call after the change has committed. */
  async changed(projectId: string): Promise<void> {
    forgetWorldHiding(projectId);
    if (!this.redis.ready) return;
    try {
      await this.redis.incr(key(projectId));
    } catch (err) {
      // Other processes then use their copy until it ages out.
      this.logger.warn(
        `Couldn't move world ${projectId}'s visibility version: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}
