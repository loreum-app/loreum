import { ConflictException, HttpStatus } from "@nestjs/common";
import { WORLD_BUSY } from "@loreum/types";
import type { PrismaClient } from "../../generated/prisma/client";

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
 * restore's transaction, or no other request sees it.
 */
export async function pauseWorld(
  prisma: PrismaClient,
  projectId: string,
  until: Date,
): Promise<void> {
  // Raw SQL leaves updatedAt alone: nothing in the world changed.
  await prisma.$executeRaw`
    UPDATE "projects" SET "restoringUntil" = ${until} WHERE "id" = ${projectId}`;
}

export async function resumeWorld(
  prisma: PrismaClient,
  projectId: string,
): Promise<void> {
  await prisma.$executeRaw`
    UPDATE "projects" SET "restoringUntil" = NULL WHERE "id" = ${projectId}`;
}
