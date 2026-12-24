import { createHash } from "node:crypto";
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

/** After this long, half of a person's use is forgotten. */
const USE_HALF_LIFE_MS = 60_000;
/** The shortest wait before a conversion's time is looked at again. */
const CHECK_AGAIN_MS = 20;
/** Failures and people remembered at most; the oldest are forgotten first. */
const REMEMBERED = 1_000;

/** The conversion can't be made now; the same call can succeed later. */
export class MarkdownBusy extends Error {}

interface Job {
  task: MarkdownTask;
  key: string;
  people: readonly string[];
  resolve: (answer: MarkdownAnswer) => void;
  reject: (error: Error) => void;
}

/** One worker thread, started for its first conversion. */
interface Lane {
  /** Takes only the texts of people who used little lately. */
  reserved: boolean;
  worker: Worker | null;
  running: Run | null;
}

interface Run {
  job: Job;
  startedAt: number;
  /** The processor time the thread had used before. */
  usedBefore: Promise<number>;
  timer: NodeJS.Timeout;
}

/**
 * Converts shared texts from and to Markdown without holding up the API: long
 * ones run in worker threads.
 *
 * The threads are shared between people by how long their texts took lately.
 * Whoever used least goes first, nobody has more than one thread at a time,
 * and one thread is reserved for people who used little. So someone whose
 * texts take long, on purpose or not, waits mostly for themselves.
 */
@Injectable()
export class MarkdownThread implements OnModuleDestroy {
  // Fields, so that tests can lower them.
  /**
   * The most processor time a conversion may use; the known worst use less
   * than 15 s. Time that its thread waits for a processor doesn't count, so
   * a busy server doesn't make a text too complex.
   */
  taskMs = 25_000;
  /** The longest a conversion may take; then the server is too busy for it. */
  waitMs = 60_000;
  /** How long a text that took too long is refused without trying again. */
  forgetTimeoutMs = 10 * 60_000;
  /** Someone who used more than this lately isn't given the reserved thread. */
  littleUseMs = 2_000;
  /** More than one person's 30 rooms can wait to save at once. */
  waitingPerPerson = 40;
  waitingAtMost = 200;

  private readonly lanes: Lane[] = [
    { reserved: false, worker: null, running: null },
    { reserved: true, worker: null, running: null },
  ];
  private readonly waiting: Job[] = [];
  /** Conversions that wait or run, for others who ask for the same. */
  private readonly unfinished = new Map<string, Promise<MarkdownAnswer>>();
  private readonly failures = new Map<
    string,
    { error: RichTextError; until: number }
  >();
  private readonly use = new Map<string, { ms: number; at: number }>();
  private stopped = false;

  /**
   * `people` are the users the conversion is for, at least one. A text that
   * several people write waits as long as the one of them who used most.
   *
   * Throws RichTextError, with the reason "too-complex" also when the
   * conversion takes too long, and at once when the same text failed before.
   * Throws MarkdownBusy when too many conversions wait, or when the server is
   * too busy to finish this one.
   */
  async convert<T extends MarkdownTask>(
    task: T,
    people: readonly string[],
  ): Promise<ResultOf<T>> {
    if (this.stopped) throw new MarkdownBusy("The Markdown threads stopped");
    const content = contentKey(task);
    const failure = this.failures.get(content);
    if (failure && failure.until > Date.now()) throw failure.error;
    this.failures.delete(content);
    try {
      if (isShort(task) && this.usedLittle(people)) {
        return this.convertHere(task, people);
      }
      const answer = await this.queue(task, content, people);
      if ("result" in answer) return answer.result as ResultOf<T>;
      const { reason, message } = answer.error;
      throw reason ? new RichTextError(reason, message) : new Error(message);
    } catch (error) {
      if (error instanceof RichTextError) {
        const until =
          error instanceof TookTooLong
            ? Date.now() + this.forgetTimeoutMs
            : Infinity;
        this.failures.set(content, { error, until });
        dropOldest(this.failures);
      }
      throw error;
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    const error = new MarkdownBusy("The Markdown threads stopped");
    for (const { reject } of this.waiting.splice(0)) reject(error);
    await Promise.all(this.lanes.map((lane) => this.stop(lane, error)));
  }

  private convertHere<T extends MarkdownTask>(
    task: T,
    people: readonly string[],
  ): ResultOf<T> {
    const startedAt = performance.now();
    try {
      return convert(task) as ResultOf<T>;
    } finally {
      this.charge(people, startedAt);
    }
  }

  private queue(
    task: MarkdownTask,
    content: string,
    people: readonly string[],
  ): Promise<MarkdownAnswer> {
    const key = `${content} ${openKey(task)}`;
    const same = this.unfinished.get(key);
    if (same) return same;
    const waitingFor = (person: string) =>
      this.waiting.filter((job) => job.people.includes(person)).length;
    if (
      this.waiting.length >= this.waitingAtMost ||
      people.some((person) => waitingFor(person) >= this.waitingPerPerson)
    ) {
      throw new MarkdownBusy("Too many texts wait to be converted");
    }
    const answer = new Promise<MarkdownAnswer>((resolve, reject) => {
      this.waiting.push({ task, key, people, resolve, reject });
    });
    this.unfinished.set(key, answer);
    this.startNext();
    return answer;
  }

  private startNext(): void {
    if (this.stopped) return;
    for (const lane of this.lanes) {
      if (lane.running) continue;
      const job = this.nextFor(lane);
      if (!job) continue;
      this.waiting.splice(this.waiting.indexOf(job), 1);
      const worker = (lane.worker ??= this.startWorker(lane));
      lane.running = {
        job,
        startedAt: performance.now(),
        // A thread that is still starting can't say, and used next to nothing.
        usedBefore: processorTimeOf(worker).catch(() => 0),
        timer: setTimeout(() => void this.checkTime(lane), this.taskMs),
      };
      worker.postMessage(job.task);
    }
  }

  /** The first text of those who used least, that this thread may take. */
  private nextFor(lane: Lane): Job | null {
    const busy = new Set(
      this.lanes.flatMap(({ running }) => running?.job.people ?? []),
    );
    // One moment for all, so that equal use stays equal and the first goes.
    const now = performance.now();
    let next: { job: Job; use: number } | null = null;
    for (const job of this.waiting) {
      if (job.people.some((person) => busy.has(person))) continue;
      const use = this.useOf(job.people, now);
      if (lane.reserved && use > this.littleUseMs) continue;
      if (!next || use < next.use) next = { job, use };
    }
    return next?.job ?? null;
  }

  private startWorker(lane: Lane): Worker {
    // The compiled file in production, and the source file in tests.
    const file = `markdown-worker${path.extname(__filename)}`;
    const worker = new Worker(path.join(__dirname, file), {
      workerData: { markdownThread: true },
      resourceLimits: { maxOldGenerationSizeMb: 512 },
    });
    worker.unref();
    const failed = (error: Error) => {
      if (worker === lane.worker) void this.stop(lane, error);
    };
    worker.on("message", (answer: MarkdownAnswer) => {
      if (worker === lane.worker) this.finish(lane)?.resolve(answer);
      this.startNext();
    });
    worker.on("error", (error: Error & { code?: string }) =>
      failed(
        error.code === "ERR_WORKER_OUT_OF_MEMORY" ? new TookTooMuch() : error,
      ),
    );
    worker.on("exit", () => failed(new Error("The Markdown thread stopped")));
    return worker;
  }

  /** Stops the conversion that runs, if it used its time or waited too long. */
  private async checkTime(lane: Lane): Promise<void> {
    const { worker, running } = lane;
    if (!worker || !running) return;
    const used = await Promise.all([
      processorTimeOf(worker),
      running.usedBefore,
    ])
      .then(([now, before]) => now - before)
      // The thread ended, which its "exit" event handles.
      .catch(() => 0);
    if (lane.running !== running) return;
    const waited = performance.now() - running.startedAt;
    if (used >= this.taskMs) {
      await this.stop(lane, new TookTooLong());
    } else if (waited >= this.waitMs) {
      await this.stop(
        lane,
        new MarkdownBusy("The server is too busy to convert the text"),
      );
    } else {
      const left = Math.min(this.taskMs - used, this.waitMs - waited);
      running.timer = setTimeout(
        () => void this.checkTime(lane),
        Math.max(left, CHECK_AGAIN_MS),
      );
    }
  }

  /** Ends the thread and fails its conversion; the next one starts another. */
  private async stop(lane: Lane, error: Error): Promise<void> {
    const { worker } = lane;
    lane.worker = null;
    this.finish(lane)?.reject(error);
    this.startNext();
    await worker?.terminate();
  }

  private finish(lane: Lane): Job | null {
    const { running } = lane;
    if (!running) return null;
    clearTimeout(running.timer);
    lane.running = null;
    this.unfinished.delete(running.job.key);
    this.charge(running.job.people, running.startedAt);
    return running.job;
  }

  // -------------------------------------------------------------------------
  // Who used how much
  // -------------------------------------------------------------------------

  private charge(people: readonly string[], startedAt: number): void {
    const ms = (performance.now() - startedAt) / people.length;
    for (const person of people) {
      const used = this.useOf([person]);
      this.use.delete(person);
      this.use.set(person, { ms: used + ms, at: performance.now() });
    }
    dropOldest(this.use);
  }

  private useOf(people: readonly string[], now = performance.now()): number {
    return Math.max(
      ...people.map((person) => {
        const use = this.use.get(person);
        if (!use) return 0;
        const age = now - use.at;
        return use.ms * 0.5 ** (age / USE_HALF_LIFE_MS);
      }),
    );
  }

  private usedLittle(people: readonly string[]): boolean {
    return this.useOf(people) <= this.littleUseMs;
  }
}

class TookTooLong extends RichTextError {
  constructor() {
    super("too-complex", "The text takes too long to convert");
  }
}

class TookTooMuch extends RichTextError {
  constructor() {
    super("too-complex", "The text takes too much memory to convert");
  }
}

/** The processor time a thread used so far, in milliseconds. */
async function processorTimeOf(worker: Worker): Promise<number> {
  const { user, system } = await worker.cpuUsage();
  return (user + system) / 1_000;
}

function dropOldest(map: Map<string, unknown>): void {
  if (map.size > REMEMBERED) map.delete(map.keys().next().value!);
}

/** Names what is converted, by its content. */
function contentKey(task: MarkdownTask): string {
  const [text, states, rest] =
    task.kind === "write"
      ? [task.written, [task.state], [task.tables]]
      : [task.base, task.states, [task.tables, task.newIds]];
  return digestOf([task.kind, text, rest], states);
}

/** Names the open document that a conversion takes into account. */
function openKey(task: MarkdownTask): string {
  return digestOf([], [task.kind === "write" ? task.live : task.liveVector]);
}

function digestOf(
  values: unknown[],
  states: readonly (Uint8Array | undefined)[],
): string {
  const hash = createHash("sha256").update(JSON.stringify(values));
  for (const state of states) {
    hash.update(`/${state?.byteLength ?? "none"}/`);
    if (state) hash.update(state);
  }
  return hash.digest("base64");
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
