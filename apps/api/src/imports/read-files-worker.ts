import { once } from "node:events";
import { parentPort, workerData } from "node:worker_threads";
import { FileRefusal } from "./files/refusal";
import type { ReadAnswer, ReadJob } from "./read-files";
import { readProposal } from "./readers/read-proposal";

/** Reads the files of one import and answers with its proposal; see read-files.ts. */
async function main(port: NonNullable<typeof parentPort>): Promise<void> {
  const { files, tables, maxRecords } = workerData as ReadJob;
  const answer = (message: ReadAnswer) => port.postMessage(message);
  try {
    const proposal = await readProposal(files, tables, {
      maxRecords,
      keepPicture: async (picture, contents) => {
        // Waits until it is kept, so that the pictures don't fill the memory.
        const kept = once(port, "message");
        answer({ picture, contents });
        await kept;
      },
    });
    answer({ proposal });
  } catch (error) {
    // A class doesn't survive the way to another thread.
    if (!(error instanceof FileRefusal)) throw error;
    answer({ refused: error.message });
  } finally {
    port.close();
  }
}

if (parentPort) void main(parentPort);
