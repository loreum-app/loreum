import type { Tx } from "../audit/record-snapshot";
import { withoutMarkers } from "../sections/section-text";
import type { Visibility } from "../world-access/visibility";

/**
 * Whether a reader may open a world image: some record they may see uses
 * it (see visiblePictureIds). Authors may open every image of their world.
 */
export async function imageVisibleTo(
  db: Tx,
  projectId: string,
  imageId: string,
  reader: Visibility,
): Promise<boolean> {
  if (!reader.restricted) return true;
  return (await visiblePictureIds(db, projectId, reader, [imageId])).has(
    imageId,
  );
}

// Without `notes`, which only authors read.
const ENTITY_TEXT = [
  "imageUrl",
  "summary",
  "description",
  "backstory",
] as const;

/**
 * The candidates a reader may open: those some record they may see uses,
 * as a gallery picture or profile image of an entity, a map's picture, or
 * an inline picture (`image:<id>`) in text they may read. An image used
 * only by hidden records, or by nothing yet, stays with the authors, so a
 * secret record's pictures can't be opened by id. A picture in a secret
 * section counts for the readers who may see the section.
 *
 * A mention is the id anywhere in the text, whatever surrounds it. A
 * player's save is checked with the same substring rule
 * (assertOwnImageMentions in player-edits.ts), so the two can't disagree
 * about a mention. What this reads besides the hidden set is declared in
 * PICTURE_USES (picture-uses.ts); hidden-set-reads.spec.ts checks it.
 */
export async function visiblePictureIds(
  db: Tx,
  projectId: string,
  reader: Visibility,
  candidates: readonly string[],
): Promise<Set<string>> {
  const ids = [...new Set(candidates)];
  if (!reader.restricted) return new Set(ids);
  if (ids.length === 0) return new Set();
  const entity = reader.where.entity();
  const mentions = (field: string) =>
    ids.map((id) => ({ [field]: { contains: id } }));
  const anyMention = (...fields: string[]) => ({
    OR: fields.flatMap(mentions),
  });
  const isPublic = reader.audience === "public";
  const { readsStoryboard } = reader;

  const [
    gallery,
    maps,
    entities,
    lore,
    events,
    eras,
    works,
    scenes,
    plots,
    points,
    quests,
    sections,
  ] = await Promise.all([
    db.entityImage.findMany({
      where: { imageId: { in: ids }, entity: { projectId, ...entity } },
      select: { imageId: true },
    }),
    db.map.findMany({
      where: {
        projectId,
        imageId: { in: ids },
        // `is` is needed: Prisma matches no map with a place for a bare
        // `location: {}`, the filter of a reader from whom nothing is
        // hidden.
        OR: [{ locationId: null }, { location: { is: entity } }],
      },
      select: { imageId: true },
    }),
    db.entity.findMany({
      where: { projectId, ...entity, ...anyMention(...ENTITY_TEXT) },
      select: {
        imageUrl: true,
        summary: true,
        description: true,
        backstory: true,
      },
    }),
    db.loreArticle.findMany({
      where: { projectId, ...reader.where.lore(), ...anyMention("content") },
      select: { content: true },
    }),
    db.timelineEvent.findMany({
      where: {
        projectId,
        ...reader.where.event(),
        ...anyMention("description"),
      },
      select: { description: true },
    }),
    db.era.findMany({
      where: { projectId, ...reader.where.era(), ...anyMention("description") },
      select: { description: true },
    }),
    // The public wiki also shows the storyboard's public text, and a work's
    // manuscript when its author publishes it. Players read the same while
    // the world lets them open the storyboard.
    readsStoryboard
      ? db.work.findMany({
          where: { projectId, ...anyMention("synopsis") },
          select: { synopsis: true },
        })
      : [],
    readsStoryboard
      ? db.scene.findMany({
          where: {
            projectId,
            ...reader.where.scene(),
            ...anyMention("description", "content"),
          },
          select: {
            description: true,
            content: true,
            chapter: {
              select: { work: { select: { publishManuscript: true } } },
            },
          },
        })
      : [],
    readsStoryboard
      ? db.plotline.findMany({
          where: {
            projectId,
            ...anyMention("description", "thematicStatement"),
          },
          select: { description: true, thematicStatement: true },
        })
      : [],
    readsStoryboard
      ? db.plotPoint.findMany({
          where: {
            projectId,
            ...reader.where.plotPoint(),
            ...anyMention("description"),
          },
          select: { description: true },
        })
      : [],
    // Players read the summary of a quest shown to them; the public wiki
    // has no quests.
    isPublic
      ? []
      : db.quest.findMany({
          where: {
            projectId,
            ...reader.where.quest(),
            ...anyMention("summary"),
          },
          select: { summary: true },
        }),
    reader.sectionsNow(reader.granted, { mentioning: ids, db }),
  ]);

  const visible = new Set<string>([
    ...gallery.map((row) => row.imageId),
    ...maps.flatMap((row) => (row.imageId ? [row.imageId] : [])),
  ]);
  const texts: (string | null)[] = [
    ...entities.flatMap((row) => ENTITY_TEXT.map((field) => row[field])),
    ...lore.map((row) => row.content),
    ...events.map((row) => row.description),
    ...eras.map((row) => row.description),
    ...works.map((row) => row.synopsis),
    ...scenes.flatMap((row) => [
      row.description,
      row.chapter.work.publishManuscript ? row.content : null,
    ]),
    ...plots.flatMap((row) => [row.description, row.thematicStatement]),
    ...points.map((row) => row.description),
    ...quests.map((row) => row.summary),
    ...sections.map((section) => section.body),
  ];
  for (const stored of texts) {
    if (!stored) continue;
    const text = withoutMarkers(stored);
    for (const id of ids) if (text.includes(id)) visible.add(id);
  }
  return visible;
}
