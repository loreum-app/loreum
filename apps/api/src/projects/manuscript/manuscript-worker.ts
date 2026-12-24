import { parentPort, workerData } from "worker_threads";
import { epubFile } from "./epub-file";
import type { ManuscriptJob } from "./manuscript";
import { wordFile } from "./word-file";

/** Writes one file and answers with its bytes; see build-manuscript.ts. */
async function main({ format, layout, manuscript }: ManuscriptJob) {
  const file =
    format === "docx"
      ? await wordFile(manuscript, layout)
      : epubFile(manuscript);
  parentPort?.postMessage(file);
}

void main(workerData as ManuscriptJob);
