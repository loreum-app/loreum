import { countWords } from "@loreum/references";
import { PrismaClient } from "../../generated/prisma/client";
import { markHistoryIncomplete } from "../audit/history-rows";
import { lockRecord } from "../audit/record-snapshot";
import { whenWorldIsFree } from "../common/database-conflicts";

const BATCH = 200;

/**
 * Stores countWords(content) on every scene whose stored count differs.
 * Scenes saved after the manuscript release already carry a correct count;
 * this covers prose written before it. Safe to run repeatedly. Returns how
 * many scenes were corrected.
 */
export async function backfillWordCounts(
  prisma: PrismaClient,
): Promise<number> {
  let corrected = 0;
  let after: string | undefined;
  for (;;) {
    const batch = await prisma.scene.findMany({
      take: BATCH,
      orderBy: { id: "asc" },
      ...(after ? { cursor: { id: after }, skip: 1 } : {}),
      select: {
        id: true,
        chapter: { select: { work: { select: { projectId: true } } } },
      },
    });
    if (!batch.length) break;
    const recount = () =>
      prisma.$transaction(async (tx) => {
        const changed: string[] = [];
        for (const scene of batch) {
          // The same lock as live scene writes, so an edit that lands during
          // the backfill is counted from its own text.
          await lockRecord(tx, {
            projectId: scene.chapter.work.projectId,
            model: "Scene",
            targetId: scene.id,
          });
          const current = await tx.scene.findUnique({
            where: { id: scene.id },
            select: { content: true, wordCount: true },
          });
          if (!current) continue;
          const wordCount = countWords(current.content);
          if (wordCount === current.wordCount) continue;
          // Raw SQL leaves updatedAt alone, so a recount doesn't look like an
          // edit to the scene.
          await tx.$executeRaw`UPDATE "scenes" SET "wordCount" = ${wordCount} WHERE "id" = ${scene.id}`;
          changed.push(scene.chapter.work.projectId);
        }
        await markHistoryIncomplete(tx, new Set(changed));
        return changed.length;
      });
    corrected += await whenWorldIsFree(recount, Infinity);
    after = batch[batch.length - 1]!.id;
  }
  return corrected;
}
