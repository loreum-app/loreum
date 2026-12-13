import { BadRequestException } from "@nestjs/common";
import type { Tx } from "../audit/record-snapshot";
import { entityNamesInclude, periodOf } from "../entities/entity-names";
import {
  entityStatusesInclude,
  statusPosition,
} from "../entities/entity-statuses";
import {
  relationshipCoreSelect,
  relationshipPeriod,
} from "../relationships/relationship-view";
import {
  customDateLabel,
  calendarLabels,
  eventExtent,
  msToEraYear,
  parseIsoDate,
  timelineMode,
  type TimelineMode,
} from "../timeline/era-calendar";

/*
 * The public wiki's story cutoff: an owner can have the wiki show the story
 * up to a date (projects.publicUntilDate / publicUntilValue). Everything
 * placed after that date is left out of every public read: timeline events
 * and eras, the status changes and other names that start later,
 * relationships that start later, and lore articles, scenes, and plot points
 * tied to a hidden event, era, or scene. A period that ends after the cutoff
 * reads as still running, so its end gives nothing away. Records without a
 * date are not affected. The workspace and MCP always see everything.
 */

/** What the cutoff hides in one world, by record id. */
export interface StoryCutoff {
  /** The cutoff's timeline position; things after it are hidden. */
  at: number;
  /** The cutoff as the world writes dates, for display. */
  label: string;
  events: Set<string>;
  eras: Set<string>;
  lore: Set<string>;
  scenes: Set<string>;
  plotPoints: Set<string>;
  names: Set<string>;
  statuses: Set<string>;
  relationships: Set<string>;
  /** Shown names whose period ends after the cutoff; their end is hidden. */
  openNames: Set<string>;
  /** Shown relationships that end after the cutoff; their end is hidden. */
  openRelationships: Set<string>;
  /** Shown events that end after the cutoff; their end is hidden. */
  openEvents: Set<string>;
  /** Shown eras that end after the cutoff; their end is hidden. */
  openEras: Set<string>;
}

interface CutoffColumns {
  timelineMode: string;
  publicUntilDate: string | null;
  publicUntilValue: number | null;
  timelineLabelPrefix: string | null;
  timelineLabelSuffix: string | null;
  timelineBeforeZeroPrefix: string | null;
  timelineBeforeZeroSuffix: string | null;
  timelineZeroSide: string;
}

/**
 * The cutoff as a timeline position, or null when none is set. A cutoff the
 * calendar can't place (after a switch between calendars) hides every dated
 * record, so a misread setting never shows more than the owner chose.
 */
export function cutoffPosition(project: CutoffColumns): number | null {
  if (project.publicUntilDate === null && project.publicUntilValue === null) {
    return null;
  }
  if (timelineMode(project.timelineMode) === "custom") {
    return project.publicUntilValue ?? Number.NEGATIVE_INFINITY;
  }
  const ms =
    project.publicUntilDate === null
      ? null
      : parseIsoDate(project.publicUntilDate);
  return ms === null ? Number.NEGATIVE_INFINITY : msToEraYear(ms);
}

/**
 * Checks a cutoff for the world's calendar and returns the columns to store:
 * an ISO date in a standard calendar, a number (labelled like event dates)
 * in a custom one. Both left out or null clear it.
 */
export function prepareCutoff(
  project: CutoffColumns,
  input: { date?: string | null; dateValue?: number | null },
): { publicUntilDate: string | null; publicUntilValue: number | null } {
  // The REST body is not typed by a DTO, so the shapes are checked here.
  if (input.date != null && typeof input.date !== "string") {
    throw new BadRequestException("publicUntil.date must be a string.");
  }
  if (input.dateValue != null && typeof input.dateValue !== "number") {
    throw new BadRequestException("publicUntil.dateValue must be a number.");
  }
  const date = input.date?.trim() || null;
  const value = input.dateValue ?? null;
  if (date === null && value === null) {
    return { publicUntilDate: null, publicUntilValue: null };
  }
  if (timelineMode(project.timelineMode) === "custom") {
    if (value === null || !Number.isFinite(value)) {
      throw new BadRequestException(
        "This world uses a custom calendar, so the cutoff needs a dateValue.",
      );
    }
    return {
      publicUntilDate: customDateLabel(value, calendarLabels(project)),
      publicUntilValue: value,
    };
  }
  if (date === null || parseIsoDate(date) === null) {
    throw new BadRequestException(
      "The cutoff needs an ISO date (YYYY-MM-DD) in this world's calendar.",
    );
  }
  return { publicUntilDate: date, publicUntilValue: null };
}

const after = (position: number | null, at: number) =>
  position !== null && position > at;

/**
 * What the world's cutoff hides, or null when the world has none. Reads the
 * world's dated records once; callers filter their own reads with the sets.
 */
export async function loadStoryCutoff(
  db: Tx,
  projectId: string,
): Promise<StoryCutoff | null> {
  const project = await db.project.findUniqueOrThrow({
    where: { id: projectId },
    select: {
      timelineMode: true,
      publicUntilDate: true,
      publicUntilValue: true,
      timelineLabelPrefix: true,
      timelineLabelSuffix: true,
      timelineBeforeZeroPrefix: true,
      timelineBeforeZeroSuffix: true,
      timelineZeroSide: true,
    },
  });
  const at = cutoffPosition(project);
  if (at === null) return null;
  const mode: TimelineMode = timelineMode(project.timelineMode);

  const [events, eras, names, statuses, relationships] = await Promise.all([
    db.timelineEvent.findMany({
      where: { projectId },
      select: {
        id: true,
        date: true,
        dateValue: true,
        endDate: true,
        endDateValue: true,
      },
    }),
    db.era.findMany({
      where: { projectId },
      select: { id: true, startDate: true, endDate: true },
    }),
    db.entityName.findMany({
      where: { entity: { projectId } },
      include: entityNamesInclude.include,
    }),
    db.entityStatus.findMany({
      where: { entity: { projectId } },
      include: entityStatusesInclude.include,
    }),
    db.relationship.findMany({
      where: { sourceEntity: { projectId } },
      select: relationshipCoreSelect,
    }),
  ]);

  const cutoff: StoryCutoff = {
    at,
    label: project.publicUntilDate ?? "",
    events: new Set(
      events
        .filter((e) => after(eventExtent(e, mode)?.start ?? null, at))
        .map((e) => e.id),
    ),
    eras: new Set(eras.filter((e) => e.startDate > at).map((e) => e.id)),
    lore: new Set(),
    scenes: new Set(),
    plotPoints: new Set(),
    names: new Set(),
    statuses: new Set(),
    relationships: new Set(),
    openNames: new Set(),
    openRelationships: new Set(),
    openEvents: new Set(),
    openEras: new Set(),
  };
  for (const event of events) {
    const extent = eventExtent(event, mode);
    if (!extent || cutoff.events.has(event.id)) continue;
    if (extent.end > at) cutoff.openEvents.add(event.id);
  }
  for (const era of eras) {
    if (!cutoff.eras.has(era.id) && era.endDate > at) {
      cutoff.openEras.add(era.id);
    }
  }
  for (const name of names) {
    const period = periodOf(name, mode);
    if (!period) continue;
    if (after(period.start, at)) cutoff.names.add(name.id);
    else if (after(period.end, at)) cutoff.openNames.add(name.id);
  }
  for (const status of statuses) {
    if (after(statusPosition(status, mode), at)) cutoff.statuses.add(status.id);
  }
  for (const relationship of relationships) {
    const period = relationshipPeriod(relationship, mode);
    if (after(period.start, at)) cutoff.relationships.add(relationship.id);
    else if (after(period.end, at))
      cutoff.openRelationships.add(relationship.id);
  }

  const hiddenEvents = [...cutoff.events];
  const hiddenEras = [...cutoff.eras];
  if (hiddenEvents.length || hiddenEras.length) {
    const [lore, scenes] = await Promise.all([
      db.loreArticle.findMany({
        where: {
          projectId,
          OR: [
            { timelineEventId: { in: hiddenEvents } },
            { eraId: { in: hiddenEras } },
          ],
        },
        select: { id: true },
      }),
      db.scene.findMany({
        where: {
          chapter: { work: { projectId } },
          timelineEventId: { in: hiddenEvents },
        },
        select: { id: true },
      }),
    ]);
    for (const row of lore) cutoff.lore.add(row.id);
    for (const row of scenes) cutoff.scenes.add(row.id);
    const plotPoints = await db.plotPoint.findMany({
      where: {
        plotline: { projectId },
        OR: [
          { timelineEventId: { in: hiddenEvents } },
          { sceneId: { in: [...cutoff.scenes] } },
        ],
      },
      select: { id: true },
    });
    for (const row of plotPoints) cutoff.plotPoints.add(row.id);
  }
  return cutoff;
}

/** Whether the cutoff hides the record with this id from `set`. */
export function hides(
  cutoff: StoryCutoff | null,
  set:
    | "events"
    | "eras"
    | "lore"
    | "scenes"
    | "plotPoints"
    | "names"
    | "statuses"
    | "relationships",
  id: string | null | undefined,
): boolean {
  return !!cutoff && !!id && cutoff[set].has(id);
}

/**
 * An event as the public wiki shows it: one that runs past the cutoff reads
 * as ongoing, without its end.
 */
export function openEventEnd<
  E extends {
    id: string;
    endDate?: string | null;
    endDateValue?: number | null;
  },
>(event: E, cutoff: StoryCutoff | null): E {
  return cutoff?.openEvents.has(event.id)
    ? { ...event, endDate: null, endDateValue: null }
    : event;
}

/**
 * Relationships as the public wiki shows them: without those that start after
 * the cutoff, and with the end of those running past it left open.
 */
export function shownRelationships<R extends { id: string }>(
  rows: R[],
  cutoff: StoryCutoff | null,
): R[] {
  if (!cutoff) return rows;
  return rows
    .filter((row) => !cutoff.relationships.has(row.id))
    .map((row) =>
      cutoff.openRelationships.has(row.id)
        ? {
            ...row,
            endEvent: null,
            endEventId: null,
            endDate: null,
            endDateValue: null,
            endDetachedEventId: null,
          }
        : row,
    );
}
