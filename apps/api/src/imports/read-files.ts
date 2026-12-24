import { extname, join } from "node:path";
import { Worker } from "node:worker_threads";
import type { ImportTableChoice } from "@loreum/types";
import { FileRefusal } from "./files/refusal";
import type { Proposal } from "./proposal";
import type { InputFile } from "./readers/input";

export interface ReadJob {
  files: InputFile[];
  /** What the author chose for the sheets, by table id. */
  tables: Record<string, ImportTableChoice>;
  maxRecords: number;
}

export type ReadAnswer =
  | { picture: number; contents: Uint8Array }
  | { proposal: Proposal }
  | { refused: string };

/** JavaScript memory that one import's reader may use. */
const MAX_HEAP_MB = 768;
/** How long the reader may work without an answer. */
const LIMIT_MS = 120_000;

const TOO_LARGE = "These files are too large to read. Import them in parts.";

/**
 * Reads an author's files in a thread of its own. The queue's jobs run in the
 * API's process, so reading here would stop every other request for as long as
 * a file made to do harm can take. Throws a FileRefusal for files that can't
 * be used, or that take too much time or memory.
 */
export async function readFiles(
  job: ReadJob,
  keepPicture: (picture: number, contents: Uint8Array) => Promise<void>,
  { limitMs = LIMIT_MS }: { limitMs?: number } = {},
): Promise<Proposal> {
  const worker = startWorker(job);
  let timer: NodeJS.Timeout | undefined;
  try {
    return await new Promise<Proposal>((resolve, reject) => {
      const watch = () => {
        clearTimeout(timer);
        timer = setTimeout(() => reject(new FileRefusal(TOO_LARGE)), limitMs);
      };
      watch();
      worker.on("message", (answer: ReadAnswer) => {
        if ("proposal" in answer) resolve(answer.proposal);
        else if ("refused" in answer) reject(new FileRefusal(answer.refused));
        else {
          clearTimeout(timer);
          keepPicture(answer.picture, answer.contents).then(() => {
            watch();
            worker.postMessage("kept");
          }, reject);
        }
      });
      worker.on("error", (error: NodeJS.ErrnoException) =>
        reject(
          error.code === "ERR_WORKER_OUT_OF_MEMORY"
            ? new FileRefusal(TOO_LARGE)
            : error,
        ),
      );
      // Later than the answer or the error, unless there was neither.
      worker.on("exit", () =>
        reject(new Error("The reader of an import ended early")),
      );
    });
  } finally {
    clearTimeout(timer);
    await worker.terminate();
  }
}

const SOURCE = extname(__filename);
const WORKER = join(__dirname, `read-files-worker${SOURCE}`);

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
