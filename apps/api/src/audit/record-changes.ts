import { Injectable, Logger } from "@nestjs/common";
import { AppConfig } from "../config/app.config";
import { SharedRedis } from "../redis/shared-redis";
import type { WrittenEntry } from "../world-access/reveals";

/**
 * The Redis channel that says which records a committed change touched. The
 * processes that share a queue share it, such as both slots of a deploy.
 */
export function recordsChangedChannel({
  queuePrefix,
}: Pick<AppConfig, "queuePrefix">): string {
  return `${queuePrefix}:records-changed`;
}

/**
 * A message on the recordsChangedChannel: records of one world that one
 * committed transaction changed, by the model and id their history entries
 * have. It never holds content. The ids can be those of secret records, so a
 * subscriber passes a message on only to people who may know the record.
 */
export interface RecordsChanged {
  projectId: string;
  records: { model: string; id: string }[];
  /**
   * Set when only texts of the records changed, by saves of co-editing, and
   * nothing that other records show, such as a name or who may read them.
   */
  textsOnly?: true;
  /**
   * Set when the whole world was restored to an earlier moment. `records` is
   * empty then, which a release that doesn't know the flag takes for no news.
   */
  everything?: true;
}

/**
 * Tells every API process which records a committed ledger transaction
 * changed. A message is a hint that a record is worth reading again: one that
 * can't be sent is logged and lost, and nothing waits for it.
 */
@Injectable()
export class RecordChanges {
  private readonly logger = new Logger(RecordChanges.name);

  constructor(
    private redis: SharedRedis,
    private config: AppConfig,
  ) {}

  /**
   * Call after the commit, so that a subscriber reads the new state.
   * `autosavedProjects` are the worlds in which a text was saved by itself.
   */
  announce(
    written: readonly WrittenEntry[],
    autosavedProjects: ReadonlySet<string> = new Set(),
  ): void {
    if (!this.redis.ready) return;
    const worlds = new Map<string, Map<string, RecordsChanged["records"][0]>>();
    for (const { projectId, targetModel, targetId } of written) {
      const records = worlds.get(projectId) ?? new Map();
      records.set(`${targetModel}:${targetId}`, {
        model: targetModel,
        id: targetId,
      });
      worlds.set(projectId, records);
    }
    for (const [projectId, records] of worlds) {
      const message: RecordsChanged = {
        projectId,
        records: [...records.values()],
        // An automatic save writes one record, and has a transaction of its own.
        ...(autosavedProjects.has(projectId) &&
          records.size === 1 && { textsOnly: true }),
      };
      this.publish(message);
    }
  }

  /** The same for a restore of a world, which can change all of it. */
  announceWorld(projectId: string): void {
    if (this.redis.ready) {
      this.publish({ projectId, records: [], everything: true });
    }
  }

  private publish(message: RecordsChanged): void {
    this.redis
      .publish(recordsChangedChannel(this.config), JSON.stringify(message))
      .catch((error: unknown) =>
        this.logger.warn(
          `Couldn't announce the records changed in world ${message.projectId}: ${error instanceof Error ? error.message : String(error)}`,
        ),
      );
  }
}
