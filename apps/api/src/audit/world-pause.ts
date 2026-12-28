import { ConflictException, HttpStatus } from "@nestjs/common";
import { WORLD_BUSY } from "@loreum/types";
import type { PrismaClient } from "../../generated/prisma/client";
import type { Tx } from "./record-snapshot";

/*
 * Holding a world still while it is restored to an earlier moment. Changes are
 * refused from pauseWorld on, and lockWorldForRestore (record-snapshot.ts)
 * waits for those already under way. A pause ends by itself, so a restore that
 * stops without ending it can't leave a world closed.
 */

export const WORLD_PAUSED_MESSAGE =
  "This world is being restored. Try again in a minute.";

/**
 * A 409 like other changes in progress: automatic saves keep what was written
 * and try again.
 */
export function assertNotPaused(project: { restoringUntil: Date | null }) {
  if (project.restoringUntil && project.restoringUntil > new Date()) {
    throw new ConflictException({
      statusCode: HttpStatus.CONFLICT,
      code: WORLD_BUSY,
      message: WORLD_PAUSED_MESSAGE,
    });
  }
}

/**
 * Refuses every change to the world until `until`. Call it outside the
 * restore's transaction, or no other request sees it. False when the restore
 * was ended by something else, which leaves the world open.
 */
export async function pauseWorld(
  prisma: PrismaClient,
  projectId: string,
  restoreId: string,
  until: Date,
): Promise<boolean> {
  // Raw SQL leaves updatedAt alone: nothing in the world changed.
  const count = await prisma.$executeRaw`
    WITH "pausing" AS (
      UPDATE "world_restores" SET "pausedUntil" = ${until}
      WHERE "id" = ${restoreId} AND "projectId" = ${projectId}
        AND "status" = 'APPLYING'
      RETURNING "projectId"
    )
    UPDATE "projects" p SET "restoringUntil" = ${until}
    FROM "pausing" WHERE p."id" = "pausing"."projectId"`;
  return count > 0;
}

/**
 * Lets Postgres stop a statement of this transaction after this long. Prisma
 * gives up on a transaction that takes too long, but a statement that is
 * running then goes on and keeps the locks until it is done.
 */
export async function stopStatementsAfter(tx: Tx, ms: number): Promise<void> {
  await tx.$executeRaw`SELECT set_config('statement_timeout', ${String(ms)}, true)`;
}

/** Ends the pause of this restore, and leaves one that another set since. */
export async function resumeWorld(
  prisma: PrismaClient | Tx,
  projectId: string,
  restoreId: string,
): Promise<void> {
  await prisma.$executeRaw`
    UPDATE "projects" p SET "restoringUntil" = NULL FROM "world_restores" r
    WHERE p."id" = ${projectId} AND r."id" = ${restoreId}
      AND p."restoringUntil" = r."pausedUntil"`;
}
