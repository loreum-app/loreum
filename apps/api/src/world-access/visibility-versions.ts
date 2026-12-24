import { randomInt } from "node:crypto";
import { Injectable, Logger, OnModuleInit } from "@nestjs/common";
import { SharedRedis } from "../redis/shared-redis";
import { forgetWorldHiding, useWorldVersions } from "./visibility";

const key = (projectId: string) => `visibility:version:${projectId}`;

/**
 * A version per world that moves whenever what its readers may see can
 * change: every committed change to its records (AuditLedgerService), and
 * the removal of a member, which deletes what was revealed to them.
 * Visibility caches each world's hiding by this version, so every API
 * process drops its copy at the next request after a change. A reader's
 * own characters come from their membership on each request, so a change
 * to who plays which character needs no version.
 *
 * The version is kept in Redis, which all processes share. While Redis is
 * down no version is known and every request loads afresh. A world whose
 * version is missing, such as after Redis lost its data, starts again from
 * a random number, so it never returns to a version a process may still
 * hold a copy for. The counter stays an integer that INCR moves, as the
 * release before this one expects during a blue/green switch.
 */
@Injectable()
export class VisibilityVersions implements OnModuleInit {
  private readonly logger = new Logger(VisibilityVersions.name);

  constructor(private redis: SharedRedis) {}

  onModuleInit(): void {
    useWorldVersions((projectId) => this.current(projectId));
  }

  /** The world's version, or null while Redis is unavailable. */
  async current(projectId: string): Promise<string | null> {
    if (!this.redis.ready) return null;
    const version = await this.redis.get(key(projectId));
    if (version !== null) return version;
    await this.startFresh(projectId);
    return this.redis.get(key(projectId));
  }

  /**
   * Moves the world's version on; call after the change has committed.
   * False when it couldn't, which the error log records: other processes
   * may then use their copy for up to MAX_CACHE_AGE_MS.
   */
  async changed(projectId: string): Promise<boolean> {
    forgetWorldHiding(projectId);
    try {
      if (!this.redis.ready) throw new Error("Redis is unavailable");
      await this.startFresh(projectId);
      await this.redis.incr(key(projectId));
      return true;
    } catch (err) {
      this.logger.error(
        `Couldn't move world ${projectId}'s visibility version: ${err instanceof Error ? err.message : String(err)}`,
      );
      return false;
    }
  }

  /** Gives a world without a version a random one (a no-op otherwise). */
  private async startFresh(projectId: string): Promise<void> {
    await this.redis.set(key(projectId), String(randomInt(2 ** 47)), "NX");
  }
}
