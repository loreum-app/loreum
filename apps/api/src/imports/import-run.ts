import type { Prisma, WorldImport } from "../../generated/prisma/client";
import type { PrismaService } from "../prisma/prisma.service";

/** A job that changes the world for an import, and which run of it this is. */
export interface ImportRun {
  importId: string;
  state: Extract<WorldImport["state"], "SAVING" | "UNDOING">;
  run: string;
}

/** Stops the job with a reason that the author can do something about. */
export class ImportStopped extends Error {}

/** This run may not write any more: it stalled, and another one goes on. */
export class RunTakenOver extends Error {}

/**
 * Writes to the import's row while this run is the one that works on it. It
 * also shows that the run goes on (see ImportsService.freeStalled). Inside a
 * transaction it takes everything back when another run has taken over.
 */
export async function keepRun(
  prisma: PrismaService,
  { importId, state, run }: ImportRun,
  data: Prisma.WorldImportUncheckedUpdateManyInput,
): Promise<void> {
  const { count } = await prisma.worldImport.updateMany({
    where: { id: importId, state, savingRun: run },
    data,
  });
  if (!count) throw new RunTakenOver();
}
