import {
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from "@nestjs/common";
import type { Worker } from "bullmq";
import { readLiveSlot, type DeploymentSlot } from "./live-slot";

/** What this process's queue workers are doing, reported by /v1/health. */
export type QueueWorkerState = "running" | "pausing" | "paused";

/** A processor whose worker the gate starts and pauses. */
export interface GatedWorker {
  readonly worker: Pick<Worker, "pause" | "resume" | "isRunning" | "isPaused">;
}

/** How often a process in a slot reads the live-slot file. */
const POLL_MS = 2000;

/**
 * Starts this process's queue workers and, during blue/green deploys, runs
 * them only while this process's slot is live.
 *
 * A blue/green deploy runs two API processes against one Redis and one
 * database (ops/deploy/loreum-deploy). Each is started with its slot's name
 * in LOREUM_SLOT and the path of a file holding the live slot's name in
 * LOREUM_LIVE_SLOT_FILE; the deploy script rewrites that file when it moves
 * traffic. Only the live slot's workers take jobs, so the old release
 * stops taking them when a deploy moves on, and the idle slot keeps serving
 * HTTP so a rollback is a proxy switch. Pausing waits for the jobs a worker
 * is running. The file holds "none" between a slot's first start and the
 * first switch, which pauses every slot's workers. A missing file pauses
 * them too, and is logged: running them would let both slots take jobs. An
 * unreadable file leaves them as they are. Without LOREUM_SLOT the workers
 * always run.
 *
 * The processors are declared with `autorun: false`, so no job is taken
 * before the first check.
 */
export class QueueWorkerGate
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(QueueWorkerGate.name);
  private current: QueueWorkerState = "paused";
  /** Whether the live-slot file last said to run; null before it was read. */
  private shouldRunWorkers: boolean | null = null;
  private syncing: Promise<void> | null = null;
  private timer: NodeJS.Timeout | null = null;
  private readFailureLogged = false;
  private stopped = false;

  constructor(
    private readonly deployment: DeploymentSlot | null,
    private readonly processors: readonly GatedWorker[],
  ) {}

  get state(): QueueWorkerState {
    return this.current;
  }

  /**
   * Whether the workers are doing what the gate wants, for the readiness
   * check: true while the gate holds them paused in the idle slot, and
   * otherwise only while every worker is running and not paused. A worker
   * that lost Redis still counts as running; readiness tests Redis
   * separately.
   */
  workersAsIntended(): boolean {
    if (this.shouldRunWorkers === false) return true;
    if (this.shouldRunWorkers === null || this.current !== "running") {
      return false;
    }
    return this.processors.every((processor) => {
      try {
        return processor.worker.isRunning() && !processor.worker.isPaused();
      } catch {
        // WorkerHost throws until its worker has been created.
        return false;
      }
    });
  }

  async onApplicationBootstrap(): Promise<void> {
    await this.sync();
    if (!this.deployment) return;
    this.timer = setInterval(() => {
      this.sync().catch((error: Error) =>
        this.logger.error(
          `Could not start or pause queue workers: ${error.message}`,
        ),
      );
    }, POLL_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /**
   * Stops following the live-slot file and pauses the workers, resolving
   * once their running jobs finish. Called at shutdown, before the
   * application closes its database and Redis connections.
   */
  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    await this.syncing;
    if (this.current === "paused") return;
    this.current = "pausing";
    this.logger.log("Shutting down; waiting for active queue jobs");
    await Promise.all(this.processors.map((p) => p.worker.pause()));
    this.current = "paused";
  }

  /**
   * Starts or pauses the workers to match the live-slot file. Calls made
   * while one is under way wait for it instead of starting another.
   */
  sync(): Promise<void> {
    this.syncing ??= this.apply().finally(() => {
      this.syncing = null;
    });
    return this.syncing;
  }

  private async apply(): Promise<void> {
    if (this.stopped) return;
    const run = await this.shouldRun();
    if (run === undefined) return;
    this.shouldRunWorkers = run;
    const where = this.deployment ? ` in slot ${this.deployment.slot}` : "";
    if (run && this.current !== "running") {
      await Promise.all(this.processors.map((p) => p.worker.resume()));
      this.current = "running";
      this.logger.log(`Queue workers running${where}`);
    } else if (!run && this.current === "running") {
      this.current = "pausing";
      this.logger.log(`Pausing queue workers${where}; waiting for active jobs`);
      await Promise.all(this.processors.map((p) => p.worker.pause()));
      this.current = "paused";
      this.logger.log(`Queue workers paused${where}`);
    }
  }

  /** Whether the workers should run, or undefined when that can't be read. */
  private async shouldRun(): Promise<boolean | undefined> {
    if (!this.deployment) return true;
    const { slot, liveSlotFile } = this.deployment;
    let live: string | null;
    try {
      live = await readLiveSlot(this.deployment);
    } catch (error) {
      this.logReadFailure(
        `Cannot read ${liveSlotFile}; queue workers stay ${this.current}: ${(error as Error).message}`,
      );
      return undefined;
    }
    if (live === null) {
      this.logReadFailure(
        `${liveSlotFile} is missing; queue workers pause until it names slot ${slot}`,
      );
      return false;
    }
    this.readFailureLogged = false;
    return live === slot;
  }

  private logReadFailure(message: string): void {
    if (this.readFailureLogged) return;
    this.readFailureLogged = true;
    this.logger.error(message);
  }
}
