import { readFile } from "fs/promises";

/** The slot this process belongs to; see AppConfig.deploymentSlot. */
export interface DeploymentSlot {
  slot: string;
  liveSlotFile: string;
}

/**
 * The slot the live-slot file names ("none" before the first switch), or
 * null when the file is missing. Throws when it can't be read.
 */
export async function readLiveSlot(
  deployment: DeploymentSlot,
): Promise<string | null> {
  try {
    return (await readFile(deployment.liveSlotFile, "utf8")).trim();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}
