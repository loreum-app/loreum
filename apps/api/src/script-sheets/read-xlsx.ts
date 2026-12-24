import { BadRequestException } from "@nestjs/common";
import { extname, join } from "path";
import { Worker } from "worker_threads";
import { TOO_LARGE, type ReadOptions, type SheetRow } from "./xlsx-reader";

export interface ReadJob {
  file: Uint8Array;
  options: ReadOptions;
}
export type ReadResult = { rows: SheetRow[] } | { refused: string };

/** JavaScript memory one workbook may use. */
const MAX_HEAP_MB = 512;
const LIMIT_MS = 20_000;
/** How many workbooks are read at the same time. The others wait. */
const AT_ONCE = 2;

let reading = 0;
const waiting: (() => void)[] = [];

/**
 * Reads the rows of an uploaded workbook that hold anything, in a thread of
 * its own, so that the API answers other requests meanwhile whatever the file
 * holds. Refuses what can't be read, or takes too much time or memory.
 */
export async function readXlsx(
  file: Uint8Array,
  options: ReadOptions,
  { limitMs = LIMIT_MS }: { limitMs?: number } = {},
): Promise<SheetRow[]> {
  if (reading < AT_ONCE) reading += 1;
  // The one that ends hands over its place.
  else await new Promise<void>((resolve) => waiting.push(resolve));
  try {
    const result = await readInThread({ file, options }, limitMs);
    if ("refused" in result) throw new BadRequestException(result.refused);
    return result.rows;
  } finally {
    const next = waiting.shift();
    if (next) next();
    else reading -= 1;
  }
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

function readInThread(job: ReadJob, limitMs: number): Promise<ReadResult> {
  return new Promise((resolve, reject) => {
    const worker = startWorker(job);
    const settle = (finish: () => void) => {
      clearTimeout(timer);
      void worker.terminate();
      finish();
    };
    const tooLarge = () => settle(() => resolve({ refused: TOO_LARGE }));
    const timer = setTimeout(tooLarge, limitMs);
    worker.on("message", (result: ReadResult) => settle(() => resolve(result)));
    worker.on("error", (error: NodeJS.ErrnoException) =>
      error.code === "ERR_WORKER_OUT_OF_MEMORY"
        ? tooLarge()
        : settle(() => reject(error)),
    );
    // Later than the message or the error, unless there was neither.
    worker.on("exit", () =>
      settle(() => reject(new Error("The workbook reader ended early"))),
    );
  });
}
