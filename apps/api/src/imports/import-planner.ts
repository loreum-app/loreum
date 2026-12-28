import { join } from "node:path";
import type { Worker } from "node:worker_threads";
import {
  Injectable,
  OnModuleDestroy,
  UnprocessableEntityException,
} from "@nestjs/common";
import { ranOutOfMemory, startThread } from "../common/worker-thread";
import type { PlanAnswer, PlanCalls, PlanInput } from "./plan-thread-worker";

const MAX_HEAP_MB = 384;
/** How long one question to a plan may take. */
const LIMIT_MS = 20_000;
/** How many threads answer requests. A save has one of its own. */
const MAX_THREADS = 1;
/** How long a thread waits for more work before it ends. */
const IDLE_MS = 60_000;

const TOO_LARGE =
  "This import is too large to work with. Import the files in parts.";

/** An ImportPlan in a thread of its own. It answers one question at a time. */
export class PlanThread {
  private readonly worker: Worker;
  private waiting: {
    resolve: (value: unknown) => void;
    reject: (error: unknown) => void;
  } | null = null;
  /** Why it can't answer any more. */
  private ended: Error | null = null;

  constructor(private readonly limitMs = LIMIT_MS) {
    this.worker = startThread(join(__dirname, "plan-thread-worker"), {
      heapMb: MAX_HEAP_MB,
    });
    this.worker.on("message", (answer: PlanAnswer) => {
      const asked = this.waiting;
      this.waiting = null;
      if ("value" in answer) asked?.resolve(answer.value);
      else
        asked?.reject(new Error(`Planning an import failed: ${answer.failed}`));
    });
    this.worker.on("error", (error) =>
      this.end(
        ranOutOfMemory(error)
          ? new UnprocessableEntityException(TOO_LARGE)
          : (error as Error),
      ),
    );
    this.worker.on("exit", () =>
      this.end(new Error("The thread that plans an import ended")),
    );
  }

  get hasEnded(): boolean {
    return this.ended !== null;
  }

  async ask<Name extends keyof PlanCalls>(
    name: Name,
    ...args: Parameters<PlanCalls[Name]>
  ): Promise<ReturnType<PlanCalls[Name]>> {
    if (this.ended) throw this.ended;
    const timer = setTimeout(
      () => this.end(new UnprocessableEntityException(TOO_LARGE)),
      this.limitMs,
    );
    try {
      return (await new Promise((resolve, reject) => {
        this.waiting = { resolve: resolve as (value: unknown) => void, reject };
        this.worker.postMessage({ name, args });
      })) as ReturnType<PlanCalls[Name]>;
    } finally {
      clearTimeout(timer);
    }
  }

  async close(): Promise<void> {
    this.end(new Error("The thread that plans an import was closed"));
    await this.worker.terminate();
  }

  private end(reason: Error): void {
    this.ended ??= reason;
    this.waiting?.reject(this.ended);
    this.waiting = null;
    void this.worker.terminate();
  }
}

/**
 * Plans imports outside the API's main thread. A proposal can be tens of
 * megabytes, and every look at a review reads and plans it again.
 */
@Injectable()
export class ImportPlanner implements OnModuleDestroy {
  private readonly idle = new Map<PlanThread, NodeJS.Timeout>();
  private running = 0;
  private readonly waiting: (() => void)[] = [];
  /** The last request of each person. */
  private readonly last = new Map<string, Promise<void>>();

  async onModuleDestroy(): Promise<void> {
    await Promise.all([...this.idle.keys()].map((thread) => this.drop(thread)));
  }

  /**
   * Answers a person's request with a plan. Their requests wait for each
   * other, so that nobody waits behind more than one of them.
   */
  async answer<T>(
    userId: string,
    load: () => Promise<PlanInput>,
    use: (plan: PlanThread) => Promise<T>,
  ): Promise<T> {
    const answer = (this.last.get(userId) ?? Promise.resolve()).then(() =>
      this.withThread(async (thread) => {
        await thread.ask("open", await load());
        return use(thread);
      }),
    );
    const settled = answer.then(
      () => {},
      () => {},
    );
    this.last.set(userId, settled);
    void settled.then(() => {
      if (this.last.get(userId) === settled) this.last.delete(userId);
    });
    return answer;
  }

  /** A plan for as long as `use` runs, as saving needs it. */
  async hold<T>(
    input: PlanInput,
    use: (plan: PlanThread) => Promise<T>,
  ): Promise<T> {
    const thread = new PlanThread();
    try {
      await thread.ask("open", input);
      return await use(thread);
    } finally {
      await thread.close();
    }
  }

  private async withThread<T>(
    use: (thread: PlanThread) => Promise<T>,
  ): Promise<T> {
    if (this.running >= MAX_THREADS) {
      // The one that ends hands over its place.
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    } else this.running += 1;
    const thread = this.take();
    try {
      return await use(thread);
    } finally {
      if (!thread.hasEnded) {
        const timer = setTimeout(() => void this.drop(thread), IDLE_MS);
        this.idle.set(thread, timer.unref());
      }
      const next = this.waiting.shift();
      if (next) next();
      else this.running -= 1;
    }
  }

  private take(): PlanThread {
    for (const [thread, timer] of this.idle) {
      clearTimeout(timer);
      this.idle.delete(thread);
      if (!thread.hasEnded) return thread;
    }
    return new PlanThread();
  }

  private async drop(thread: PlanThread): Promise<void> {
    clearTimeout(this.idle.get(thread));
    this.idle.delete(thread);
    await thread.close();
  }
}
