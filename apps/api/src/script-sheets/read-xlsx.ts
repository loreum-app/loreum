import {
  BadRequestException,
  HttpException,
  HttpStatus,
  ServiceUnavailableException,
} from "@nestjs/common";
import { extname, join } from "path";
import { Worker } from "worker_threads";
import { TOO_LARGE, type ReadOptions, type SheetRow } from "./xlsx-reader";

export interface ReadJob {
  file: Uint8Array;
  options: ReadOptions;
}
export type ReadResult = { rows: SheetRow[] } | { refused: string };

/** Whose upload is read, and the signal that their request has closed. */
export interface ReadFor {
  userId: string;
  signal: AbortSignal;
}

/** JavaScript memory one workbook may use. */
const MAX_HEAP_MB = 512;
/** From the call to the rows, with the time spent waiting. */
const LIMIT_MS = 20_000;
/** How many workbooks are read at the same time. */
const AT_ONCE = 2;
/** How many more may wait; each keeps its file in memory. */
const MAX_WAITING = 8;

const BUSY =
  "Loreum is reading other uploads right now. Try again in a moment.";

let reading = 0;
const waiting = new Set<() => void>();
/** The people with a read that runs or waits. */
const readers = new Set<string>();

/**
 * Reads the rows of an uploaded workbook that hold anything, in a thread of
 * its own, so that the API answers other requests meanwhile whatever the file
 * holds. Refuses what can't be read, or takes too much time or memory. A
 * person has one read at a time, and one that waits too long, or whose
 * request has closed, is dropped.
 */
export async function readXlsx(
  file: Uint8Array,
  options: ReadOptions,
  { userId, signal }: ReadFor,
  { limitMs = LIMIT_MS }: { limitMs?: number } = {},
): Promise<SheetRow[]> {
  if (readers.has(userId)) {
    throw new HttpException(
      "Another file of yours is still being read. Wait for it to finish, then try again.",
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
  const mustWait = reading >= AT_ONCE;
  if (mustWait && waiting.size >= MAX_WAITING) {
    throw new ServiceUnavailableException(BUSY);
  }
  const stop = new AbortController();
  const onStop = () => stop.abort();
  const timer = setTimeout(onStop, limitMs);
  signal.addEventListener("abort", onStop);
  if (signal.aborted) onStop();
  readers.add(userId);
  try {
    const result = await inTurn(stop.signal, () =>
      readInThread({ file, options }, stop.signal),
    );
    if (result === null) {
      if (signal.aborted) throw new BadRequestException("The upload stopped.");
      // After a wait, the time ran out through no fault of the file.
      throw mustWait
        ? new ServiceUnavailableException(BUSY)
        : new BadRequestException(TOO_LARGE);
    }
    if ("refused" in result) throw new BadRequestException(result.refused);
    return result.rows;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", onStop);
    readers.delete(userId);
  }
}

/** Runs a read once there is a place, or gives null when stopped before. */
async function inTurn(
  stop: AbortSignal,
  read: () => Promise<ReadResult | null>,
): Promise<ReadResult | null> {
  if (reading < AT_ONCE) reading += 1;
  else if (!(await handedPlace(stop))) return null;
  try {
    return await read();
  } finally {
    // The read that ends hands its place to the one that waited longest.
    const [next] = waiting;
    if (next) next();
    else reading -= 1;
  }
}

/** Waits for another read's place. False when stopped before. */
function handedPlace(stop: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    const settle = (isHanded: boolean) => {
      waiting.delete(start);
      stop.removeEventListener("abort", drop);
      resolve(isHanded);
    };
    const start = () => settle(true);
    const drop = () => settle(false);
    waiting.add(start);
    stop.addEventListener("abort", drop);
    if (stop.aborted) drop();
  });
}

const SOURCE = extname(__filename);
const WORKER = join(__dirname, `xlsx-worker${SOURCE}`);

function startWorker(job: ReadJob): Worker {
  const options = {
    workerData: job,
    resourceLimits: { maxOldGenerationSizeMb: MAX_HEAP_MB },
  };
  return SOURCE === ".ts"
    ? // Tests run it from its TypeScript source.
      new Worker(
        `require("tsx/cjs/api").register(); require(${JSON.stringify(WORKER)});`,
        { ...options, eval: true },
      )
    : // The thread needs none of the API's secrets.
      new Worker(WORKER, { ...options, env: {} });
}

/** What the thread answers, or null when it was stopped before. */
function readInThread(
  job: ReadJob,
  stop: AbortSignal,
): Promise<ReadResult | null> {
  if (stop.aborted) return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    const worker = startWorker(job);
    const settle = (finish: () => void) => {
      stop.removeEventListener("abort", onStop);
      void worker.terminate();
      finish();
    };
    const onStop = () => settle(() => resolve(null));
    stop.addEventListener("abort", onStop);
    worker.on("message", (result: ReadResult) => settle(() => resolve(result)));
    worker.on("error", (error: NodeJS.ErrnoException) =>
      settle(() =>
        error.code === "ERR_WORKER_OUT_OF_MEMORY"
          ? resolve({ refused: TOO_LARGE })
          : reject(error),
      ),
    );
    // Later than the message or the error, unless there was neither.
    worker.on("exit", () =>
      settle(() => reject(new Error("The workbook reader ended early"))),
    );
  });
}
