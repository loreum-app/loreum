import path from "node:path";
import { Worker } from "node:worker_threads";
import { Injectable, OnModuleDestroy } from "@nestjs/common";
import { RichTextError } from "@loreum/rich-text";
import {
  convert,
  type MarkdownAnswer,
  type MarkdownTask,
  type ResultOf,
  type SharedText,
} from "./markdown-worker";

/**
 * A text up to this size is converted on the main thread, which takes a few
 * milliseconds and about 0.3 s at worst, for very dense formatting.
 */
const INLINE_CHARACTERS = 4_000;
/** The same for Yjs states, which also hold what was deleted. */
const INLINE_STATE_BYTES = 10_000;
/** The longest a conversion may take; the known worst are under 15 s. */
const TASK_MS = 25_000;

interface Waiting {
  task: MarkdownTask;
  resolve: (answer: MarkdownAnswer) => void;
  reject: (error: Error) => void;
}

/**
 * Converts shared texts from and to Markdown without holding up the API: long
 * ones run in one worker thread, one after another.
 */
@Injectable()
export class MarkdownThread implements OnModuleDestroy {
  private worker: Worker | null = null;
  private readonly queue: Waiting[] = [];
  private running: (Waiting & { timer: NodeJS.Timeout }) | null = null;

  /**
   * Throws RichTextError, with the reason "too-complex" also when the
   * conversion takes too long.
   */
  async convert<T extends MarkdownTask>(task: T): Promise<ResultOf<T>> {
    if (isShort(task)) return convert(task) as ResultOf<T>;
    const answer = await this.run(task);
    if ("result" in answer) return answer.result as ResultOf<T>;
    const { reason, message } = answer.error;
    throw reason ? new RichTextError(reason, message) : new Error(message);
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.terminate();
  }

  private run(task: MarkdownTask): Promise<MarkdownAnswer> {
    return new Promise((resolve, reject) => {
      this.queue.push({ task, resolve, reject });
      this.next();
    });
  }

  private next(): void {
    if (this.running) return;
    const waiting = this.queue.shift();
    if (!waiting) return;
    const worker = (this.worker ??= this.start());
    const timer = setTimeout(
      () =>
        this.stopped(
          worker,
          new RichTextError(
            "too-complex",
            "The text takes too long to convert",
          ),
        ),
      TASK_MS,
    );
    this.running = { ...waiting, timer };
    worker.postMessage(waiting.task);
  }

  private start(): Worker {
    // The compiled file in production, and the source file in tests.
    const file = `markdown-worker${path.extname(__filename)}`;
    const worker = new Worker(path.join(__dirname, file), {
      workerData: { markdownThread: true },
      resourceLimits: { maxOldGenerationSizeMb: 512 },
    });
    worker.unref();
    worker.on("message", (answer: MarkdownAnswer) => {
      const done = this.running;
      if (!done || worker !== this.worker) return;
      clearTimeout(done.timer);
      this.running = null;
      done.resolve(answer);
      this.next();
    });
    worker.on("error", (error: Error) => this.stopped(worker, error));
    worker.on("exit", () =>
      this.stopped(worker, new Error("The Markdown thread stopped")),
    );
    return worker;
  }

  /** Fails the conversion that ran; the next one starts a new thread. */
  private stopped(worker: Worker, error: Error): void {
    if (worker !== this.worker) return;
    this.worker = null;
    void worker.terminate();
    const failed = this.running;
    this.running = null;
    if (failed) {
      clearTimeout(failed.timer);
      failed.reject(error);
    }
    this.next();
  }
}

function isShort(task: MarkdownTask): boolean {
  const { text, states } =
    task.kind === "write"
      ? { text: task.written, states: [task.state, task.live] }
      : { text: task.base, states: task.states };
  const bytes = states.reduce(
    (sum, state) => sum + (state?.byteLength ?? 0),
    0,
  );
  return lengthOf(text) <= INLINE_CHARACTERS && bytes <= INLINE_STATE_BYTES;
}

function lengthOf({ text, sections }: SharedText): number {
  return (sections ?? []).reduce(
    (sum, { body }) => sum + body.length,
    text.length,
  );
}
