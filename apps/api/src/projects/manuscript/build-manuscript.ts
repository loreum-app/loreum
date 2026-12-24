import { extname, join } from "path";
import { Worker } from "worker_threads";
import { WrittenSizeError, type ManuscriptJob } from "./manuscript";

/** JavaScript memory one file may use; its pictures are apart from it. */
const MAX_HEAP_MB = 768;

const SOURCE = extname(__filename);
const WORKER = join(__dirname, `manuscript-worker${SOURCE}`);

function startWorker(job: ManuscriptJob): Worker {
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

/** The text took more time, memory, space, or nesting than one file may. */
export class ManuscriptTooLarge extends Error {
  constructor(readonly limit: "time" | "memory" | "size" | "nesting") {
    super(`The manuscript passed the ${limit} limit`);
  }
}

/** The person who asked for the file left before it was ready. */
export class ManuscriptAborted extends Error {}

/**
 * Writes the file in a thread of its own, stopped at `limitMs` or when
 * `signal` aborts. Reading and writing a long book takes seconds of work
 * that can't be interrupted, during which the API could answer nobody.
 */
export function buildManuscript(
  job: ManuscriptJob,
  { limitMs, signal }: { limitMs: number; signal: AbortSignal },
): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new ManuscriptAborted());
    const worker = startWorker(job);
    const settle = (finish: () => void) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      void worker.terminate();
      finish();
    };
    const fail = (error: Error) => settle(() => reject(error));
    const onAbort = () => fail(new ManuscriptAborted());
    const timer = setTimeout(
      () => fail(new ManuscriptTooLarge("time")),
      limitMs,
    );
    signal.addEventListener("abort", onAbort);
    worker.on("message", (file: Uint8Array) => settle(() => resolve(file)));
    worker.on("error", (error: NodeJS.ErrnoException) =>
      fail(
        error.code === "ERR_WORKER_OUT_OF_MEMORY"
          ? new ManuscriptTooLarge("memory")
          : // An error from another thread has its name but not its class.
            error.name === WrittenSizeError.name
            ? new ManuscriptTooLarge("size")
            : error.name === "RangeError"
              ? new ManuscriptTooLarge("nesting")
              : error,
      ),
    );
    // Later than the message or the error, unless there was neither.
    worker.on("exit", () =>
      fail(new Error("The manuscript worker ended without a file")),
    );
  });
}
