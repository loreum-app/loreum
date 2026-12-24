import path from "node:path";
import { Worker } from "node:worker_threads";
import { Injectable, OnModuleDestroy } from "@nestjs/common";
import { RichTextError, type MarkdownSnapshot } from "@loreum/rich-text";
import {
  changeShared,
  parseShared,
  sharedSchema,
  type ChangeTask,
  type MarkdownAnswer,
  type MarkdownTask,
  type ParseTask,
  type SnapshotMessage,
} from "./markdown-worker";

/**
 * A text up to this size is converted on the main thread, which takes a few
 * milliseconds and about 0.3 s at worst, for very dense formatting.
 */
const INLINE_CHARACTERS = 4_000;
/** The longest a conversion may take; the known worst are under 10 s. */
const TASK_MS = 25_000;
/** Parsed texts kept for a caller that asks again, such as under a lock. */
const KEPT_PARSES = 8;

interface Waiting {
  task: MarkdownTask;
  resolve: (answer: MarkdownAnswer) => void;
  reject: (error: Error) => void;
}

/**
 * Converts shared texts from Markdown without holding up the API: long ones
 * run in one worker thread, one after another.
 */
@Injectable()
export class MarkdownThread implements OnModuleDestroy {
  private worker: Worker | null = null;
  private readonly queue: Waiting[] = [];
  private running: (Waiting & { timer: NodeJS.Timeout }) | null = null;
  private readonly parses = new Map<string, Promise<MarkdownSnapshot>>();

  /**
   * Parses a text for its shared document. Throws RichTextError when it is
   * too complex. The latest results are kept, so a caller can parse a text
   * before it takes a lock and have it at once under the lock.
   */
  parse(input: Omit<ParseTask, "kind">): Promise<MarkdownSnapshot> {
    const { text, sections, tables } = input;
    const key = JSON.stringify([text, sections, tables ?? null]);
    const known = this.parses.get(key);
    if (known) return known;
    const parsed = this.parseNow({ kind: "parse", text, sections, tables });
    this.parses.set(key, parsed);
    parsed.catch(() => this.parses.delete(key));
    if (this.parses.size > KEPT_PARSES) {
      this.parses.delete(this.parses.keys().next().value!);
    }
    return parsed;
  }

  /** The update that makes the stored `state` hold `doc` (outsideWriteUpdate). */
  async change(
    state: Uint8Array,
    snapshot: MarkdownSnapshot,
    sections: boolean,
  ): Promise<Uint8Array> {
    const task: ChangeTask = {
      kind: "change",
      state,
      doc: snapshot.doc.toJSON(),
      sections,
    };
    if (snapshot.doc.content.size <= INLINE_CHARACTERS) {
      return changeShared(task);
    }
    const answer = await this.run(task);
    if (!("update" in answer)) throw errorOf(answer);
    return answer.update;
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.terminate();
  }

  private async parseNow(task: ParseTask): Promise<MarkdownSnapshot> {
    const size = (task.sections ?? []).reduce(
      (sum, { body }) => sum + body.length,
      task.text.length,
    );
    if (size <= INLINE_CHARACTERS) return parseShared(task);
    const answer = await this.run(task);
    if (!("snapshot" in answer)) throw errorOf(answer);
    return snapshotOf(answer.snapshot, sharedSchema(task.sections !== null));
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
      () => this.stopped(worker, new Error("Converting a text took too long")),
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

function errorOf(answer: MarkdownAnswer): Error {
  if (!("error" in answer)) return new Error("Unexpected answer");
  const { reason, message } = answer.error;
  return reason ? new RichTextError(reason, message) : new Error(message);
}

function snapshotOf(
  { doc, ranges, sections, rest }: SnapshotMessage,
  schema: ReturnType<typeof sharedSchema>,
): MarkdownSnapshot {
  const node = schema.nodeFromJSON(doc);
  return {
    ...rest,
    doc: node,
    blocks: ranges.map(([start, end], index) => ({
      node: node.child(index),
      start,
      end,
    })),
    sections: new Map(
      sections.map(([id, body]) => [id, snapshotOf(body, schema)]),
    ),
  };
}
