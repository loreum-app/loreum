/** Asks the queue to run the next step of an import. */
export const IMPORT_JOB_EVENT = "import.job";

export type ImportJobName = "read-import" | "save-import" | "undo-import";

export interface ImportJob {
  name: ImportJobName;
  importId: string;
}
