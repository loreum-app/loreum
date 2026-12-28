import { PrismaClient } from "../../generated/prisma/client";
import { lockRecord } from "../audit/record-snapshot";
import { whenWorldIsFree } from "../common/database-conflicts";
import { reindexSource, SOURCE_MODELS, SourceModel } from "./reference-index";

const BATCH = 200;

async function idsOf(
  prisma: PrismaClient,
  model: SourceModel,
  after: string | undefined,
): Promise<{ id: string; projectId: string }[]> {
  const page = {
    take: BATCH,
    orderBy: { id: "asc" as const },
    ...(after ? { cursor: { id: after }, skip: 1 } : {}),
  };
  switch (model) {
    case "Entity":
      return prisma.entity.findMany({
        ...page,
        select: { id: true, projectId: true },
      });
    case "LoreArticle":
      return prisma.loreArticle.findMany({
        ...page,
        select: { id: true, projectId: true },
      });
    case "TimelineEvent":
      return prisma.timelineEvent.findMany({
        ...page,
        select: { id: true, projectId: true },
      });
    case "Plotline":
      return prisma.plotline.findMany({
        ...page,
        select: { id: true, projectId: true },
      });
    case "Work":
      return prisma.work.findMany({
        ...page,
        select: { id: true, projectId: true },
      });
    case "Quest":
      return prisma.quest.findMany({
        ...page,
        select: { id: true, projectId: true },
      });
    case "Conversation":
      return prisma.conversation.findMany({
        ...page,
        select: { id: true, projectId: true },
      });
    case "PlotPoint":
      return (
        await prisma.plotPoint.findMany({
          ...page,
          select: { id: true, plotline: { select: { projectId: true } } },
        })
      ).map((p) => ({ id: p.id, projectId: p.plotline.projectId }));
    case "Chapter":
      return (
        await prisma.chapter.findMany({
          ...page,
          select: { id: true, work: { select: { projectId: true } } },
        })
      ).map((c) => ({ id: c.id, projectId: c.work.projectId }));
    case "Scene":
      return (
        await prisma.scene.findMany({
          ...page,
          select: {
            id: true,
            chapter: { select: { work: { select: { projectId: true } } } },
          },
        })
      ).map((s) => ({ id: s.id, projectId: s.chapter.work.projectId }));
  }
}

/**
 * Builds the reference index for every record that can hold references.
 * Safe to run repeatedly: each record's rows are replaced, never added to.
 * Returns how many records were indexed.
 */
export async function backfillReferences(
  prisma: PrismaClient,
): Promise<number> {
  let indexed = 0;
  for (const model of SOURCE_MODELS) {
    let after: string | undefined;
    for (;;) {
      const batch = await idsOf(prisma, model, after);
      if (!batch.length) break;
      const rebuild = () =>
        prisma.$transaction(async (tx) => {
          for (const { id, projectId } of batch) {
            // Same lock as live writes, so a concurrent edit can't interleave
            // with the rebuild and leave duplicate rows.
            await lockRecord(tx, { projectId, model, targetId: id });
            await reindexSource(tx, projectId, model, id);
          }
        });
      await whenWorldIsFree(rebuild, Infinity);
      indexed += batch.length;
      after = batch[batch.length - 1]!.id;
    }
  }
  return indexed;
}
