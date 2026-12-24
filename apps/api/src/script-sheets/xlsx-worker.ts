import { parentPort, workerData } from "worker_threads";
import { readSheet, WorkbookRefused, type SheetRow } from "./xlsx-reader";
import type { ReadJob, ReadResult } from "./read-xlsx";

/** Reads one workbook and answers with its rows; see read-xlsx.ts. */
function read({ file, options }: ReadJob): ReadResult {
  let rows: SheetRow[];
  try {
    rows = readSheet(file, options);
  } catch (error) {
    // A class doesn't survive the way to another thread.
    if (error instanceof WorkbookRefused) return { refused: error.message };
    throw error;
  }
  return { rows };
}

parentPort?.postMessage(read(workerData as ReadJob));
