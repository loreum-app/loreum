import type { Tx } from "../audit/record-snapshot";
import type { Visibility } from "../world-access/visibility";

/**
 * Whether a reader may open a world image: some record they may see uses
 * it, as a gallery picture or profile image of an entity, a map's picture,
 * or an inline picture (`image:<id>`) in text they may read. An image used
 * only by hidden records, or by nothing yet, stays with the authors, so a
 * secret record's pictures can't be opened by id. Authors may open every
 * image of their world.
 */
export async function imageVisibleTo(
  db: Tx,
  projectId: string,
  imageId: string,
  reader: Visibility,
): Promise<boolean> {
  if (!reader.restricted) return true;
  // The id anywhere in the text, whatever surrounds it. A player's save is
  // checked with the same substring rule (assertOwnImageMentions in
  // player-edits.ts), so the two can't disagree about a mention.
  const mention = { contains: imageId };
  const entity = reader.where.entity();
  const checks = await Promise.all([
    db.entityImage.findFirst({
      where: { imageId, entity: { projectId, ...entity } },
      select: { imageId: true },
    }),
    db.map.findFirst({
      where: {
        projectId,
        imageId,
        OR: [{ locationId: null }, { location: entity }],
      },
      select: { id: true },
    }),
    db.entity.findFirst({
      where: {
        projectId,
        ...entity,
        OR: [
          { imageUrl: mention },
          { summary: mention },
          { description: mention },
          { backstory: mention },
          { notes: mention },
        ],
      },
      select: { id: true },
    }),
    db.loreArticle.findFirst({
      where: { projectId, ...reader.where.lore(), content: mention },
      select: { id: true },
    }),
    db.timelineEvent.findFirst({
      where: { projectId, ...reader.where.event(), description: mention },
      select: { id: true },
    }),
    db.era.findFirst({
      where: { projectId, ...reader.where.era(), description: mention },
      select: { id: true },
    }),
    // The public wiki also shows the storyboard's public text, and a work's
    // manuscript when its author publishes it; players see no storyboard.
    reader.audience === "public"
      ? db.work.findFirst({
          where: {
            projectId,
            OR: [
              { synopsis: mention },
              {
                chapters: {
                  some: {
                    scenes: {
                      some: {
                        ...reader.where.scene(),
                        OR: [
                          { description: mention },
                          {
                            content: mention,
                            chapter: { work: { publishManuscript: true } },
                          },
                        ],
                      },
                    },
                  },
                },
              },
            ],
          },
          select: { id: true },
        })
      : null,
    reader.audience === "public"
      ? db.plotline.findFirst({
          where: {
            projectId,
            OR: [
              { description: mention },
              { thematicStatement: mention },
              {
                plotPoints: {
                  some: { ...reader.where.plotPoint(), description: mention },
                },
              },
            ],
          },
          select: { id: true },
        })
      : null,
  ]);
  return checks.some((found) => found !== null);
}
