import { join } from "node:path";
import type {
  ImportSource,
  ImportTable,
  ImportTableChoice,
} from "@loreum/types";
import { ranOutOfMemory, startThread } from "../common/worker-thread";
import { FileRefusal } from "./files/refusal";
import type { InputFile } from "./readers/input";

export interface ReadJob {
  files: InputFile[];
  /** What the author chose for the sheets, by table id. */
  tables: Record<string, ImportTableChoice>;
  maxRecords: number;
  /** The custom types of the world that the records go to. */
  typeNames: string[];
}

export interface ReadResult {
  source: ImportSource;
  tables: ImportTable[];
  /** The Proposal as JSON. Only planning reads it, in a thread of its own. */
  proposal: Uint8Array;
}

export type ReadAnswer =
  | { picture: number; contents: Uint8Array }
  | { result: ReadResult }
  | { refused: string };

const MAX_HEAP_MB = 512;
/** How long the reader may work, without the time that storing pictures takes. */
const WORK_MS = 60_000;
/** How long a read may take in all. */
const TOTAL_MS = 10 * 60_000;

const TOO_LARGE =
  "These files are too large to read. Split them into smaller imports.";

/**
 * Reads an author's files in a thread of its own. The queue's jobs run in the
 * API's process, so reading here would stop every other request for as long as
 * a file made to do harm can take. Throws a FileRefusal for files that can't
 * be used, or that take too much time or memory. `signal` ends the thread.
 */
export async function readFiles(
  job: ReadJob,
  keepPicture: (picture: number, contents: Uint8Array) => Promise<void>,
  {
    workMs = WORK_MS,
    totalMs = TOTAL_MS,
    signal,
  }: { workMs?: number; totalMs?: number; signal?: AbortSignal } = {},
): Promise<ReadResult> {
  signal?.throwIfAborted();
  const worker = startThread(join(__dirname, "read-files-worker"), {
    heapMb: MAX_HEAP_MB,
    workerData: job,
  });
  let working: NodeJS.Timeout | undefined;
  let total: NodeJS.Timeout | undefined;
  let ended = false;
  try {
    return await new Promise<ReadResult>((resolve, reject) => {
      const giveUp = () => reject(new FileRefusal(TOO_LARGE));
      total = setTimeout(giveUp, totalMs);
      signal?.addEventListener("abort", () => reject(signal.reason));
      let left = workMs;
      let since = 0;
      const work = () => {
        since = performance.now();
        working = setTimeout(giveUp, left);
      };
      const pause = () => {
        clearTimeout(working);
        left = Math.max(0, left - (performance.now() - since));
      };
      work();
      worker.on("message", (answer: ReadAnswer) => {
        if ("result" in answer) resolve(answer.result);
        else if ("refused" in answer) reject(new FileRefusal(answer.refused));
        else {
          pause();
          keepPicture(answer.picture, answer.contents).then(() => {
            if (ended) return;
            work();
            worker.postMessage("kept");
          }, reject);
        }
      });
      worker.on("error", (error) =>
        reject(ranOutOfMemory(error) ? new FileRefusal(TOO_LARGE) : error),
      );
      // Later than the answer or the error, unless there was neither.
      worker.on("exit", () =>
        reject(new Error("The reader of an import ended early")),
      );
    });
  } finally {
    ended = true;
    clearTimeout(working);
    clearTimeout(total);
    await worker.terminate();
  }
}
