import type { EventDeletionImpact, RevealAudience } from "@loreum/types";
import type { Tx } from "../audit/record-snapshot";
import { contentsOf, contentsShownTo } from "../maps/map-contents";
import {
  loadReadingsWithoutEvent,
  type ReadingChange,
} from "../world-access/visibility";

const named = { select: { id: true, name: true, slug: true } } as const;
const nameAndSlug = ({ name, slug }: { name: string; slug: string }) => ({
  name,
  slug,
});

/** The readers for whom `gains` holds, as an audience; null for none. */
function seenBy(
  readers: readonly ReadingChange[],
  gains: (reader: ReadingChange) => boolean,
): RevealAudience | null {
  const audiences = new Set(
    readers.filter(gains).map(({ audience }) => audience),
  );
  if (audiences.size === 2) return "both";
  if (audiences.has("player")) return "players";
  return audiences.has("public") ? "public" : null;
}

/**
 * What a player or the public would start to see if an event were deleted:
 * each record tied to the event that a reader doesn't get now and would get
 * then. A secret event hides the names, status changes, relationships, and
 * map region shapes it bounds, which keep its date (see
 * TimelineService.delete). An event after the story cutoff hides the lore
 * articles and scenes linked to it, and the plot points linked to it or to
 * those scenes, which are left without a date.
 */
export async function eventDeletionImpact(
  db: Tx,
  projectId: string,
  eventId: string,
): Promise<EventDeletionImpact> {
  const atEvent = {
    OR: [{ startEventId: eventId }, { endEventId: eventId }],
  };
  const [
    readers,
    regions,
    relationships,
    names,
    statuses,
    loreArticles,
    scenes,
    plotPoints,
  ] = await Promise.all([
    loadReadingsWithoutEvent(db, projectId, eventId),
    regionsAt(db, projectId, eventId),
    db.relationship.findMany({
      where: { projectId, ...atEvent },
      orderBy: [{ sourceEntity: { name: "asc" } }, { id: "asc" }],
      select: {
        id: true,
        label: true,
        sourceEntity: named,
        targetEntity: named,
      },
    }),
    db.entityName.findMany({
      where: { entity: { projectId }, ...atEvent },
      orderBy: [{ entity: { name: "asc" } }, { id: "asc" }],
      select: { id: true, name: true, entity: named },
    }),
    db.entityStatus.findMany({
      where: { entity: { projectId }, eventId },
      orderBy: [{ entity: { name: "asc" } }, { id: "asc" }],
      select: { id: true, status: true, entity: named },
    }),
    db.loreArticle.findMany({
      where: { projectId, timelineEventId: eventId },
      orderBy: [{ title: "asc" }, { id: "asc" }],
      select: { id: true, title: true, slug: true },
    }),
    db.scene.findMany({
      where: { projectId, timelineEventId: eventId },
      orderBy: [
        { chapter: { work: { title: "asc" } } },
        { chapter: { sequenceNumber: "asc" } },
        { sequenceNumber: "asc" },
        { id: "asc" },
      ],
      select: {
        id: true,
        title: true,
        chapter: {
          select: { work: { select: { title: true, slug: true } } },
        },
      },
    }),
    db.plotPoint.findMany({
      where: {
        projectId,
        OR: [
          { timelineEventId: eventId },
          { scene: { timelineEventId: eventId } },
        ],
      },
      orderBy: [{ plotline: { name: "asc" } }, { title: "asc" }, { id: "asc" }],
      select: { id: true, title: true, plotline: named },
    }),
  ]);

  /** The rows someone would start to get, each with who that is. */
  const revealed = <Row extends { id: string; entity?: { id: string } }, View>(
    rows: readonly Row[],
    view: (row: Row) => View,
  ): (View & { seenBy: RevealAudience })[] =>
    rows.flatMap((row) => {
      const audience = seenBy(
        readers,
        ({ before, after }) =>
          before.hides(row.id) &&
          !after.hides(row.id) &&
          !after.hides(row.entity?.id),
      );
      return audience ? [{ ...view(row), seenBy: audience }] : [];
    });

  return {
    mapRegions: regions.flatMap(({ shownTo, ...region }) => {
      const audience = seenBy(
        readers,
        ({ before, after }) => !shownTo(before) && shownTo(after),
      );
      return audience ? [{ ...region, seenBy: audience }] : [];
    }),
    relationships: revealed(
      relationships,
      ({ id, label, sourceEntity, targetEntity }) => ({
        id,
        label,
        source: nameAndSlug(sourceEntity),
        target: nameAndSlug(targetEntity),
      }),
    ),
    names: revealed(names, ({ id, name, entity }) => ({
      id,
      name,
      entity: nameAndSlug(entity),
    })),
    statuses: revealed(statuses, ({ id, status, entity }) => ({
      id,
      status,
      entity: nameAndSlug(entity),
    })),
    loreArticles: revealed(loreArticles, (article) => article),
    scenes: revealed(scenes, ({ id, title, chapter }) => ({
      id,
      title,
      work: chapter.work,
    })),
    plotPoints: revealed(plotPoints, ({ id, title, plotline }) => ({
      id,
      title,
      plotline: nameAndSlug(plotline),
    })),
  };
}

/** The regions with a shape that starts at the event, by map and name. */
async function regionsAt(db: Tx, projectId: string, eventId: string) {
  const maps = await db.map.findMany({
    where: {
      projectId,
      regions: { some: { shapes: { some: { startEventId: eventId } } } },
    },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    select: { id: true, name: true, slug: true, locationId: true },
  });
  const found = [];
  for (const { id, name, slug, locationId } of maps) {
    const contents = await contentsOf(db, { projectId, id });
    // Kept per reader, since every region of the map asks for the same set.
    const shownShapes = new Map<ReadingChange["before"], Set<string>>();
    const shapesFor = (reader: ReadingChange["before"]) => {
      let shown = shownShapes.get(reader);
      if (!shown) {
        shown = new Set(
          contentsShownTo(reader, contents).regions.flatMap(({ shapes }) =>
            shapes.map((shape) => shape.id),
          ),
        );
        shownShapes.set(reader, shown);
      }
      return shown;
    };
    for (const region of contents.regions) {
      const shapeIds = region.shapes
        .filter((shape) => shape.start?.eventId === eventId)
        .map((shape) => shape.id);
      if (!shapeIds.length) continue;
      found.push({
        id: region.id,
        name: region.name,
        map: { name, slug },
        shownTo: (reader: ReadingChange["before"]) =>
          !reader.hides(locationId) &&
          shapeIds.some((shapeId) => shapesFor(reader).has(shapeId)),
      });
    }
  }
  return found;
}
