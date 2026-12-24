import { Injectable, Logger } from "@nestjs/common";
import { SharedRedis } from "../redis/shared-redis";
import type { WrittenEntry } from "../world-access/reveals";

/** The Redis channel that says which records a committed change touched. */
export const RECORDS_CHANGED_CHANNEL = "loreum:records-changed";

/**
 * A message on RECORDS_CHANGED_CHANNEL: records of one world that one
 * committed transaction changed, by the model and id their history entries
 * have. It never holds content. The ids can be those of secret records, so a
 * subscriber passes a message on only to people who may know the record.
 */
export interface RecordsChanged {
  projectId: string;
  records: { model: string; id: string }[];
}

/**
 * Tells every API process which records a committed ledger transaction
 * changed. A message is a hint that a record is worth reading again: one that
 * can't be sent is logged and lost, and nothing waits for it.
 */
@Injectable()
export class RecordChanges {
  private readonly logger = new Logger(RecordChanges.name);

  constructor(private redis: SharedRedis) {}

  /** Call after the commit, so that a subscriber reads the new state. */
  announce(written: readonly WrittenEntry[]): void {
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
      };
      this.redis
        .publish(RECORDS_CHANGED_CHANNEL, JSON.stringify(message))
        .catch((error: unknown) =>
          this.logger.warn(
            `Couldn't announce the records changed in world ${projectId}: ${error instanceof Error ? error.message : String(error)}`,
          ),
        );
    }
  }
}
