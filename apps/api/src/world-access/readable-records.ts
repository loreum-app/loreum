import type { CommentTargetModel, RecordLabel } from "@loreum/types";
import type { PrismaService } from "../prisma/prisma.service";
import type { WorldViewer } from "./world-viewer";

/** A record a comment or note points at. */
export interface RecordRef {
  model: CommentTargetModel;
  id: string;
}

export const RECORD_MODELS: readonly CommentTargetModel[] = [
  "Entity",
  "LoreArticle",
  "TimelineEvent",
];

export function isRecordModel(value: string): value is CommentTargetModel {
  return (RECORD_MODELS as readonly string[]).includes(value);
}

export function recordKey(ref: RecordRef): string {
  return `${ref.model}:${ref.id}`;
}

/**
 * The records among `refs` that the viewer may read, keyed by recordKey,
 * with the name the viewer sees. A ref that names a record of another
 * world, a deleted record, or one hidden from the viewer is left out, so
 * callers treat all three alike and reveal nothing about which it was.
 *
 * Comments and notes are not world data, but they point at world records:
 * a comment's target, a session note's event, and the record a note was
 * added to. Every such pointer passes through here before anything about
 * the record, or the comments on it, reaches the viewer.
 *
 * The owner and Authors/GMs read every record; a player reads what their
 * Visibility shows, so comments and notes follow the same rules as every
 * other read path.
 */
export async function readableRecords(
  prisma: PrismaService,
  viewer: WorldViewer,
  refs: readonly RecordRef[],
): Promise<Map<string, RecordLabel>> {
  const projectId = viewer.project.id;
  const idsOf = (model: CommentTargetModel) => [
    ...new Set(refs.filter((r) => r.model === model).map((r) => r.id)),
  ];
  const entityIds = idsOf("Entity");
  const loreIds = idsOf("LoreArticle");
  const eventIds = idsOf("TimelineEvent");

  const [entities, lore, events] = await Promise.all([
    entityIds.length
      ? prisma.entity.findMany({
          where: { projectId, id: { in: entityIds } },
          select: { id: true, name: true, slug: true, type: true },
        })
      : [],
    loreIds.length
      ? prisma.loreArticle.findMany({
          where: { projectId, id: { in: loreIds } },
          select: { id: true, title: true, slug: true },
        })
      : [],
    eventIds.length
      ? prisma.timelineEvent.findMany({
          where: { projectId, id: { in: eventIds } },
          select: { id: true, name: true },
        })
      : [],
  ]);

  const labels: RecordLabel[] = [
    ...entities.map((e) => ({
      model: "Entity" as const,
      id: e.id,
      name: e.name,
      slug: e.slug,
      entityType: e.type,
    })),
    ...lore.map((a) => ({
      model: "LoreArticle" as const,
      id: a.id,
      name: a.title,
      slug: a.slug,
      entityType: null,
    })),
    ...events.map((e) => ({
      model: "TimelineEvent" as const,
      id: e.id,
      name: e.name,
      slug: null,
      entityType: null,
    })),
  ];

  // A player, or an author viewing the world as one, reads through the
  // same visibility as every other read path (see visibility.ts).
  const visibility = await viewer.visibility();
  const out = new Map<string, RecordLabel>();
  for (const label of labels) {
    if (visibility.hides(label.id)) continue;
    // An entity that goes by another name at the cutoff shows that name.
    const asOf =
      label.model === "Entity" &&
      !visibility.ownCharacters.has(label.id) &&
      visibility.hidden?.asOf.get(label.id);
    out.set(
      recordKey(label),
      asOf ? { ...label, name: asOf.name, slug: asOf.slug } : label,
    );
  }
  return out;
}
