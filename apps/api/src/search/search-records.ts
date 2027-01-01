import { exactDateText } from "../timeline/era-calendar";
import type { SearchKind, SearchResult } from "@loreum/types";
import { mapsShownTo } from "../maps/map-contents";
import type { PrismaService } from "../prisma/prisma.service";
import type { Visibility } from "../world-access/visibility";

/** What a result says about its record, without the match. */
export type RecordSummary = Omit<
  SearchResult,
  "excerpt" | "marks" | "matchedName"
>;

/**
 * The records of one kind with these ids, as this reader may see them now:
 * each is read again and redacted, so an index row can't show a record that
 * was hidden in the meantime.
 */
export async function loadSummaries(
  prisma: PrismaService,
  projectId: string,
  kind: SearchKind,
  ids: readonly string[],
  reader: Visibility,
): Promise<RecordSummary[]> {
  const where = { projectId, id: { in: [...ids] } };
  const entityName = { select: { id: true, name: true, secret: true } };
  switch (kind) {
    case "entity": {
      const rows = await prisma.entity.findMany({
        where,
        select: {
          id: true,
          name: true,
          slug: true,
          type: true,
          secret: true,
          item: {
            select: {
              itemType: {
                select: { slug: true, name: true, icon: true, color: true },
              },
            },
          },
        },
      });
      return (await reader.redact(rows)).map(
        ({ id, slug, name, type, item }) => ({
          kind,
          id,
          slug,
          name,
          detail: type,
          itemType: item?.itemType ?? null,
        }),
      );
    }
    case "lore": {
      const rows = await prisma.loreArticle.findMany({
        where,
        select: {
          id: true,
          title: true,
          slug: true,
          secret: true,
          category: { select: { name: true } },
        },
      });
      return (await reader.redact(rows)).map(
        ({ id, slug, title, category }) => ({
          kind,
          id,
          slug,
          name: title,
          detail: category?.name ?? null,
        }),
      );
    }
    case "timeline": {
      const rows = await prisma.timelineEvent.findMany({
        where,
        select: {
          id: true,
          name: true,
          date: true,
          dateWritten: true,
          significance: true,
          secret: true,
        },
      });
      return (await reader.redact(rows)).map(
        ({ id, name, date, dateWritten, significance }) => ({
          kind,
          id,
          name,
          detail: `${exactDateText(date, dateWritten)} · ${significance}`,
        }),
      );
    }
    case "era": {
      const rows = await prisma.era.findMany({
        where,
        select: { id: true, name: true, slug: true, secret: true },
      });
      return (await reader.redact(rows)).map(({ id, name, slug }) => ({
        kind,
        id,
        slug,
        name,
        detail: null,
      }));
    }
    case "scene": {
      const rows = await prisma.scene.findMany({
        where,
        select: {
          id: true,
          title: true,
          sequenceNumber: true,
          chapter: {
            select: {
              title: true,
              work: { select: { title: true, slug: true } },
            },
          },
        },
      });
      return (await reader.redact(rows)).map(
        ({ id, title, sequenceNumber, chapter }) => ({
          kind,
          id,
          name: title ?? `Scene ${sequenceNumber}`,
          detail: `${chapter.work.title} › ${chapter.title}`,
          parentSlug: chapter.work.slug,
        }),
      );
    }
    case "chapter": {
      const rows = await prisma.chapter.findMany({
        where,
        select: {
          id: true,
          title: true,
          work: { select: { title: true, slug: true } },
        },
      });
      return (await reader.redact(rows)).map(({ id, title, work }) => ({
        kind,
        id,
        name: title,
        detail: work.title,
        parentSlug: work.slug,
      }));
    }
    case "work": {
      const rows = await prisma.work.findMany({
        where,
        select: { id: true, title: true, slug: true },
      });
      return (await reader.redact(rows)).map(({ id, title, slug }) => ({
        kind,
        id,
        slug,
        name: title,
        detail: null,
      }));
    }
    case "plotline": {
      const rows = await prisma.plotline.findMany({
        where,
        select: { id: true, name: true, slug: true },
      });
      return (await reader.redact(rows)).map(({ id, name, slug }) => ({
        kind,
        id,
        slug,
        name,
        detail: null,
      }));
    }
    case "plot_point": {
      const rows = await prisma.plotPoint.findMany({
        where,
        select: {
          id: true,
          title: true,
          plotline: { select: { name: true, slug: true } },
        },
      });
      return (await reader.redact(rows)).map(({ id, title, plotline }) => ({
        kind,
        id,
        name: title,
        detail: plotline.name,
        parentSlug: plotline.slug,
      }));
    }
    case "plot_structure": {
      const rows = await prisma.plotStructure.findMany({
        where,
        select: { id: true, name: true },
      });
      return (await reader.redact(rows)).map(({ id, name }) => ({
        kind,
        id,
        name,
        detail: null,
      }));
    }
    case "quest": {
      const rows = await prisma.quest.findMany({
        where,
        select: {
          id: true,
          name: true,
          slug: true,
          status: true,
          shownToPlayers: true,
        },
      });
      const marked = rows.map(({ shownToPlayers, ...quest }) => ({
        ...quest,
        secret: !shownToPlayers,
      }));
      return (await reader.redact(marked)).map(
        ({ id, name, slug, status }) => ({
          kind,
          id,
          slug,
          name,
          detail: status,
        }),
      );
    }
    case "conversation": {
      const rows = await prisma.conversation.findMany({
        where,
        select: { id: true, name: true, slug: true },
      });
      return (await reader.redact(rows)).map(({ id, name, slug }) => ({
        kind,
        id,
        slug,
        name,
        detail: null,
      }));
    }
    case "map": {
      const rows = await prisma.map.findMany({
        where: { ...where, ...mapsShownTo(reader) },
        select: { id: true, name: true, slug: true },
      });
      return rows.map(({ id, name, slug }) => ({
        kind,
        id,
        slug,
        name,
        detail: null,
      }));
    }
    case "relationship": {
      const rows = await prisma.relationship.findMany({
        where,
        select: {
          id: true,
          label: true,
          targetLabel: true,
          secret: true,
          sourceEntity: { select: { ...entityName.select, slug: true } },
          targetEntity: { select: { ...entityName.select, slug: true } },
        },
      });
      return (await reader.redact(rows)).map(
        ({ id, label, targetLabel, sourceEntity, targetEntity }) => ({
          kind,
          id,
          name: `${sourceEntity.name} and ${targetEntity.name}`,
          detail: [...new Set([label, targetLabel].filter(Boolean))].join(
            " · ",
          ),
          parentSlug: sourceEntity.slug,
        }),
      );
    }
    case "tag": {
      const rows = await prisma.tag.findMany({
        where,
        select: { id: true, name: true },
      });
      return rows.map(({ id, name }) => ({ kind, id, name, detail: null }));
    }
    case "note": {
      const rows = await prisma.memberNote.findMany({
        where: { ...where, deletedAt: null },
        select: { id: true, title: true, audience: true },
      });
      return rows.map(({ id, title, audience }) => ({
        kind,
        id,
        name: title || "Untitled note",
        detail: audience,
      }));
    }
    case "style_guide":
      return ids.map((id) => ({
        kind,
        id,
        name: "Style guide",
        detail: null,
      }));
  }
}
