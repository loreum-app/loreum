import { Injectable } from "@nestjs/common";
import {
  hides,
  loadStoryCutoff,
  showAsOf,
  shownRelationships,
} from "../projects/story-cutoff";
import type {
  EntityLife,
  GalaxyEntity,
  GalaxyEvent,
  GalaxyPayload,
  Significance,
} from "@loreum/types";
import type { Project } from "../../generated/prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { EntityImageUrls } from "../images/entity-image-urls";
import { lifeOf } from "../entities/entity-life";
import {
  entityNamesInclude,
  publicEntityNamesInclude,
} from "../entities/entity-names";
import {
  entityStatusesInclude,
  inTimelineOrder,
  publicEntityStatusesInclude,
  statusCalendarOf,
  statusPosition,
} from "../entities/entity-statuses";
import { visiblePronouns } from "../entities/pronouns";
import { storedMapRange } from "../projects/projects.service";
import {
  relationshipCore,
  relationshipCoreSelect,
} from "../relationships/relationship-view";
import {
  eventExtent,
  sortChronologically,
  timelineMode,
  zeroSide,
} from "../timeline/era-calendar";

/**
 * Who reads the payload. The workspace sees everything; the public wiki
 * leaves out secret other names and secret status changes, so lives, ages,
 * and event links follow the same rules as the rest of the wiki.
 */
export type GalaxyAudience = "workspace" | "public";

const SIGNIFICANCES: readonly Significance[] = [
  "minor",
  "moderate",
  "major",
  "critical",
];

function significanceOf(eventId: string, stored: string): Significance {
  const found = SIGNIFICANCES.find((value) => value === stored);
  if (!found) {
    throw new Error(
      `Timeline event ${eventId} has an unknown significance "${stored}"`,
    );
  }
  return found;
}

/** A range that ends no later than `end`, when there is one. */
function clampedRange(
  range: GalaxyPayload["range"],
  end: number | null,
): GalaxyPayload["range"] {
  if (!range || end === null) return range;
  return {
    start: Math.min(range.start, end),
    end: Math.min(range.end, end),
  };
}

/**
 * The owner's opening range for the time sliders of the relationship map and
 * of maps, ending no later than the wiki's cutoff so the public slider
 * doesn't show how far the story runs. A range that starts after the cutoff
 * is left out.
 */
export function mapRangeUpTo(
  range: { start: number; end: number } | null,
  cutoff: number | null,
): { start: number; end: number } | null {
  if (!range || cutoff === null) return range;
  if (range.start >= cutoff) return null;
  return { start: range.start, end: Math.min(range.end, cutoff) };
}

function sortedByName<E extends { name: string }>(entities: E[]): E[] {
  return [...entities].sort((a, b) => a.name.localeCompare(b.name));
}

/** The smallest span holding every position, widened by 1 each way when it is a point. */
function rangeOf(positions: readonly number[]): GalaxyPayload["range"] {
  const [first, ...rest] = positions;
  if (first === undefined) return null;
  // A loop rather than Math.min(...positions): large worlds hold more
  // positions than a call can take as arguments.
  let start = first;
  let end = first;
  for (const position of rest) {
    if (position < start) start = position;
    if (position > end) end = position;
  }
  return start === end ? { start: start - 1, end: end + 1 } : { start, end };
}

@Injectable()
export class GalaxyService {
  constructor(
    private prisma: PrismaService,
    private imageUrls: EntityImageUrls,
  ) {}

  /**
   * Everything the relationship map shows for one world, read in one query
   * per collection. Positions come from the shared period, life, and age
   * rules; the client places them without re-deriving any.
   */
  async build(
    project: Project,
    audience: GalaxyAudience,
  ): Promise<GalaxyPayload> {
    const isPublic = audience === "public";
    const calendar = statusCalendarOf(project);
    const projectId = project.id;

    // One snapshot, so a relationship never references an entity the same
    // payload doesn't contain.
    const [entityRows, relationshipRows, eventRows, eraRows] =
      await this.prisma.$transaction(
        [
          this.prisma.entity.findMany({
            where: { projectId },
            orderBy: [{ name: "asc" }, { id: "asc" }],
            select: {
              id: true,
              slug: true,
              name: true,
              type: true,
              summary: true,
              imageUrl: true,
              character: { select: { gender: true, pronouns: true } },
              item: {
                select: {
                  itemType: { select: { slug: true, name: true, color: true } },
                },
              },
              entityTags: {
                orderBy: { tag: { name: "asc" } },
                select: { tag: { select: { name: true } } },
              },
              names: isPublic ? publicEntityNamesInclude : entityNamesInclude,
              statuses: isPublic
                ? publicEntityStatusesInclude
                : entityStatusesInclude,
            },
          }),
          this.prisma.relationship.findMany({
            where: { projectId },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            select: {
              ...relationshipCoreSelect,
              sourceEntity: { select: { type: true } },
              targetEntity: { select: { type: true } },
            },
          }),
          this.prisma.timelineEvent.findMany({
            where: { projectId },
            select: {
              id: true,
              name: true,
              date: true,
              dateValue: true,
              endDate: true,
              endDateValue: true,
              sortOrder: true,
              significance: true,
              eraId: true,
              entities: {
                orderBy: [{ entity: { name: "asc" } }, { entityId: "asc" }],
                select: { entityId: true },
              },
              statusChanges: {
                ...(isPublic && { where: { secret: false } }),
                orderBy: [
                  { entity: { name: "asc" } },
                  { position: "asc" },
                  { entityId: "asc" },
                ],
                select: { entityId: true },
              },
            },
          }),
          this.prisma.era.findMany({
            where: { projectId },
            orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
            select: {
              id: true,
              slug: true,
              name: true,
              color: true,
              startDate: true,
              endDate: true,
            },
          }),
        ],
        { isolationLevel: "RepeatableRead" },
      );
    // The public map shows the story up to the wiki's cutoff, if any.
    const cutoff = isPublic
      ? await loadStoryCutoff(this.prisma, projectId)
      : null;

    const lives = new Map<string, EntityLife>();
    const entities: GalaxyEntity[] = entityRows
      // Entities whose life starts after the cutoff aren't published yet.
      .filter((row) => !hides(cutoff, "entities", row.id))
      .map((fullRow) => {
        const row = {
          ...fullRow,
          names: fullRow.names.filter((n) => !hides(cutoff, "names", n.id)),
          statuses: fullRow.statuses.filter(
            (st) => !hides(cutoff, "statuses", st.id),
          ),
        };
        const life = lifeOf(row.statuses, calendar);
        lives.set(row.id, life);
        return {
          id: row.id,
          slug: row.slug,
          name: row.name,
          type: row.type,
          itemType: row.item?.itemType ?? null,
          summary: row.summary,
          imageUrl: row.imageUrl,
          imageCrop: null,
          tags: row.entityTags.map((link) => link.tag.name),
          otherNames: row.names.map((name) => name.name),
          gender: row.character?.gender ?? null,
          pronouns: row.character
            ? visiblePronouns(project.usePronouns, row.character.pronouns)
            : null,
          life,
          statuses: inTimelineOrder(row.statuses, calendar.mode).flatMap(
            (status) => {
              const position = statusPosition(status, calendar.mode);
              return position === null
                ? []
                : [{ status: status.status, position }];
            },
          ),
        };
      });

    const relationships = shownRelationships(relationshipRows, cutoff)
      .filter(
        (row) =>
          !hides(cutoff, "entities", row.sourceEntityId) &&
          !hides(cutoff, "entities", row.targetEntityId),
      )
      .map((row) => ({
        ...relationshipCore(row, calendar, lives),
        sourceEntityId: row.sourceEntityId,
        targetEntityId: row.targetEntityId,
      }));

    const events: GalaxyEvent[] = sortChronologically(
      eventRows.filter((row) => !hides(cutoff, "events", row.id)),
      calendar.mode,
    ).flatMap((row) => {
      const extent = eventExtent(row, calendar.mode);
      if (!extent) return [];
      // An event running past the cutoff shows as running up to it.
      if (cutoff && extent.end > cutoff.at) extent.end = cutoff.at;
      const entityIds = new Set(
        [...row.entities, ...row.statusChanges]
          .map((link) => link.entityId)
          .filter((id) => lives.has(id)),
      );
      return [
        {
          id: row.id,
          name: row.name,
          start: extent.start,
          end: extent.end,
          significance: significanceOf(row.id, row.significance),
          eraId: row.eraId,
          entityIds: [...entityIds],
        },
      ];
    });

    const eras = eraRows
      .filter((row) => !hides(cutoff, "eras", row.id))
      .map((row) => ({
        id: row.id,
        slug: row.slug,
        name: row.name,
        color: row.color,
        start: row.startDate,
        // An era running past the cutoff shows as running up to it.
        end: cutoff ? Math.min(row.endDate, cutoff.at) : row.endDate,
      }));

    const positions: number[] = [];
    if (project.timelineStart !== null) positions.push(project.timelineStart);
    if (project.timelineEnd !== null) positions.push(project.timelineEnd);
    for (const era of eras) positions.push(era.start, era.end);
    for (const event of events) positions.push(event.start, event.end);
    for (const { period } of relationships) {
      if (period.start !== null) positions.push(period.start);
      if (period.end !== null) positions.push(period.end);
    }
    for (const entity of entities) {
      if (entity.life.start !== null) positions.push(entity.life.start);
      if (entity.life.end !== null) positions.push(entity.life.end);
      for (const status of entity.statuses) positions.push(status.position);
    }

    return {
      world: {
        name: project.name,
        slug: project.slug,
        description: project.description,
      },
      calendar: {
        timelineMode: timelineMode(project.timelineMode),
        timelineStart: project.timelineStart,
        // Public maps stop at the wiki's cutoff, if any.
        timelineEnd:
          cutoff && project.timelineEnd !== null
            ? Math.min(project.timelineEnd, cutoff.at)
            : project.timelineEnd,
        timelineLabelPrefix: project.timelineLabelPrefix,
        timelineLabelSuffix: project.timelineLabelSuffix,
        timelineBeforeZeroPrefix: project.timelineBeforeZeroPrefix,
        timelineBeforeZeroSuffix: project.timelineBeforeZeroSuffix,
        timelineZeroSide: zeroSide(project.timelineZeroSide),
        mapRange: mapRangeUpTo(storedMapRange(project), cutoff?.at ?? null),
      },
      range: clampedRange(rangeOf(positions), cutoff?.at ?? null),
      // By the name each entity goes by at the cutoff, on a public map.
      entities: cutoff
        ? sortedByName(showAsOf(cutoff, await this.imageUrls.resolve(entities)))
        : await this.imageUrls.resolve(entities),
      relationships,
      events,
      eras,
    };
  }
}
