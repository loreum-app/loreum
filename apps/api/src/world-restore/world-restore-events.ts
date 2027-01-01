export const WORLD_RESTORE_JOB_EVENT = "world-restore.job";

/** Works out the preview of a restore, or restores the world as confirmed. */
export interface WorldRestoreJob {
  name: "plan-restore" | "apply-restore";
  restoreId: string;
}
