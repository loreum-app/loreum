import type { WorldRestore } from "@loreum/types";
import type request from "supertest";
import { setTimeout as sleep } from "node:timers/promises";
import { expect } from "vitest";
import type { PrismaService } from "../prisma/prisma.service";

type Call = (
  method: "get" | "post" | "patch",
  path: string,
  body?: object,
) => request.Test;

/** Restores a world through the API, as an admin's page does. */
export function restoresOf(call: Call) {
  /**
   * The restore once no job works on it. Only the time limit of the test ends
   * the wait, however slow the machine is.
   */
  const settled = async (id: string): Promise<WorldRestore> => {
    for (;;) {
      const { body } = await call("get", `/restores/${id}`).expect(200);
      if (!["planning", "applying"].includes(body.status)) return body;
      await sleep(50);
    }
  };

  const previewBefore = async (beforeEntryId: string) => {
    const { body } = await call("post", "/restores", { beforeEntryId }).expect(
      201,
    );
    const preview = await settled(body.id as string);
    expect(preview).toMatchObject({ status: "ready", message: null });
    return preview;
  };

  const confirm = async ({ id, preview }: WorldRestore) => {
    await call("post", `/restores/${id}/apply`, { seen: preview!.seen }).expect(
      200,
    );
    return settled(id);
  };

  const restoreBefore = async (entryId: string) => {
    const done = await confirm(await previewBefore(entryId));
    expect(done).toMatchObject({ status: "done", message: null });
    return done;
  };

  return { settled, previewBefore, confirm, restoreBefore };
}

/** The entry of the world's newest change, or the one that opens it. */
export async function latestChange(
  prisma: PrismaService,
  projectId: string,
): Promise<string> {
  const entry = await prisma.ledgerEntry.findFirstOrThrow({
    where: { projectId },
    orderBy: { sequence: "desc" },
  });
  return entry.operationId ?? entry.id;
}

/** Refuses changes to a world as while it is restored, until null is given. */
export async function setPause(
  prisma: PrismaService,
  projectId: string,
  until: Date | null,
): Promise<void> {
  await prisma.project.update({
    where: { id: projectId },
    data: { restoringUntil: until },
  });
}
