import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  ServiceUnavailableException,
} from "@nestjs/common";
import { AppConfig } from "../config/app.config";
import { SharedRedis } from "../redis/shared-redis";

/** How often the worker's process says that it takes jobs, and for how long. */
const EVERY_MS = 10_000;
const LASTS_SECONDS = 45;

/**
 * Whether anything runs the jobs of restores. With WORLD_RESTORE_WORKER set to
 * "separate" they wait for a process of their own (restore-worker.ts). That
 * process notes in Redis that it takes jobs; without the note the API refuses
 * a restore at once, or its author would look at a preview that never comes.
 */
@Injectable()
export class RestoreWorkerPresence implements OnModuleDestroy {
  private readonly logger = new Logger(RestoreWorkerPresence.name);
  private readonly key: string;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly config: AppConfig,
    private readonly redis: SharedRedis,
  ) {
    this.key = `${config.queuePrefix}:world-restore-worker`;
  }

  /** Notes that this process takes jobs while `isRunning` says so. */
  async announceWhile(isRunning: () => boolean): Promise<void> {
    const announce = async () => {
      if (!isRunning()) return;
      try {
        await this.redis.set(this.key, "running", "EX", LASTS_SECONDS);
      } catch (error) {
        this.logger.warn(
          `Could not note that the restore worker runs: ${(error as Error).message}`,
        );
      }
    };
    this.timer = setInterval(() => void announce(), EVERY_MS);
    this.timer.unref();
    await announce();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async assertRunning(): Promise<void> {
    if (this.config.worldRestore.worker === "in-process") return;
    if (this.redis.ready && (await this.redis.exists(this.key))) return;
    this.logger.error(
      "WORLD_RESTORE_WORKER is separate, and no restore worker is running",
    );
    throw new ServiceUnavailableException(
      "Loreum can't restore worlds at the moment. Nothing was changed. Try again in a few minutes.",
    );
  }
}
