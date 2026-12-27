import { BadRequestException } from "@nestjs/common";
import { slugify } from "../common/utils/slug";
import type { Tx } from "../audit/record-snapshot";
import {
  entityNamesInclude,
  nameAt,
  nameBounds,
  periodOf,
} from "../entities/entity-names";
import { loadEntityLives } from "../entities/entity-life";
import type { Period } from "@loreum/references";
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
  /** The calendar `at` is a position in. */
  mode: TimelineMode;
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
  /**
   * Quests and conversations the reader may not see. The cutoff itself hides
   * none, since they have no date (see hiddenFor in visibility.ts).
   */
  quests: Set<string>;
  /** Shown names whose period ends after the cutoff; their end is hidden. */
  openNames: Set<string>;
  /** Shown relationships that end after the cutoff; their end is hidden. */
  openRelationships: Set<string>;
  /** Shown events that end after the cutoff; their end is hidden. */
  openEvents: Set<string>;
  /** Shown eras that end after the cutoff; their end is hidden. */
  openEras: Set<string>;
  /**
   * Entities whose life starts after the cutoff (from public status
   * changes): hidden everywhere, like a secret.
   */
  entities: Set<string>;
  /**
   * The name and address each entity goes by at the cutoff, when an other
   * name applies then (see namesAsOf); public reads show it in place of the
   * main name, which may be a later one.
   */
  asOf: Map<string, { name: string; slug: string }>;
  /**
   * The names in `asOf` by id. One of them may also be in `names`, hidden
   * because of when it ends. The reader still finds the entity by it.
   */
  asOfNames: Set<string>;
}

/** An other name with a period, as namesAsOf needs it. */
interface DatedName {
  id: string;
  name: string;
  slug: string;
  period: Period;
  startEventId: string | null;
}

/**
 * The cutoff before a reader is known: which name an entity goes by depends
 * on the events the reader may see.
 */
export interface WorldCutoff extends Omit<StoryCutoff, "asOf" | "asOfNames"> {
  /** Names not marked secret that start by the cutoff, by entity id. */
  datedNames: ReadonlyMap<string, readonly DatedName[]>;
  /** Entities that go by their main name at some time after the cutoff. */
  mainNameLater: ReadonlySet<string>;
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
 * The cutoff as readers see it: the ISO date in a standard calendar, or the
 * value's label under the calendar's current labels in a custom one. Null
 * when the world has no cutoff.
 */
export function cutoffLabel(project: CutoffColumns): string | null {
  if (timelineMode(project.timelineMode) === "custom") {
    return project.publicUntilValue === null
      ? null
      : customDateLabel(project.publicUntilValue, calendarLabels(project));
  }
  return project.publicUntilDate;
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
    // The value alone: its label is built when read (cutoffLabel), so it
    // follows later changes to the calendar's labels.
    return { publicUntilDate: null, publicUntilValue: value };
  }
  if (date === null || parseIsoDate(date) === null) {
    throw new BadRequestException(
      "The cutoff needs an ISO date (YYYY-MM-DD) in this world's calendar.",
    );
  }
  return { publicUntilDate: date, publicUntilValue: null };
}

/**
 * The owner's opening range for the time sliders of the relationship map and
 * of maps, ending no later than the cutoff so the slider doesn't show how
 * far the story runs. A range that starts after the cutoff is left out.
 */
export function mapRangeUpTo(
  range: { start: number; end: number } | null,
  cutoff: number | null,
): { start: number; end: number } | null {
  if (!range || cutoff === null) return range;
  if (range.start >= cutoff) return null;
  return { start: range.start, end: Math.min(range.end, cutoff) };
}

/** A world's calendar settings that say how far its story runs. */
export interface CalendarReach {
  timelineEnd: number | null;
  mapRangeStart: number | null;
  mapRangeEnd: number | null;
}

/**
 * Where a range that runs past the cutoff ends for readers. In a standard
 * calendar, ranges are written in whole years and the cutoff is a day, so the
 * range ends at the first whole year at or after it; that year comes from the
 * cutoff alone. In a custom calendar it is the cutoff's own value.
 */
export function reachUpTo({ at, mode }: Pick<StoryCutoff, "at" | "mode">) {
  return mode === "standard" ? Math.ceil(at) : at;
}

/** The calendar settings as readers with this cutoff see them. */
export function calendarUpTo(
  { timelineEnd, mapRangeStart, mapRangeEnd }: CalendarReach,
  cutoff: Pick<StoryCutoff, "at" | "mode">,
): CalendarReach {
  const mapRange =
    mapRangeStart !== null && mapRangeEnd !== null
      ? mapRangeUpTo({ start: mapRangeStart, end: mapRangeEnd }, cutoff.at)
      : null;
  return {
    timelineEnd:
      timelineEnd === null || timelineEnd <= cutoff.at
        ? timelineEnd
        : reachUpTo(cutoff),
    mapRangeStart: mapRange?.start ?? null,
    mapRangeEnd: mapRange?.end ?? null,
  };
}

const after = (position: number | null, at: number) =>
  position !== null && position > at;

/**
 * What the world's cutoff hides, or null when the world has none. Reads the
 * world's dated records once; callers filter their own reads with the sets.
 * With `withoutEventId`, it is what the cutoff would hide once that event was
 * deleted: records that start or end at the event keep its date, and those
 * only linked to it have none.
 */
export async function loadStoryCutoff(
  db: Tx,
  projectId: string,
  { withoutEventId }: { withoutEventId?: string } = {},
): Promise<WorldCutoff | null> {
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
      where: { projectId, id: { not: withoutEventId } },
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

  const datedNames = new Map<string, DatedName[]>();
  const publicPeriods = new Map<string, Period[]>();
  const cutoff: WorldCutoff = {
    at,
    mode,
    label: cutoffLabel(project) ?? "",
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
    quests: new Set(),
    openNames: new Set(),
    openRelationships: new Set(),
    openEvents: new Set(),
    openEras: new Set(),
    entities: new Set(),
    datedNames,
    mainNameLater: new Set(),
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
    if (period && !name.secret) {
      const periods = publicPeriods.get(name.entityId) ?? [];
      publicPeriods.set(name.entityId, [...periods, period]);
    }
    // Each end by itself: one is hidden though the other can't be placed.
    const bounds = nameBounds(name, mode);
    if (after(bounds.start, at)) {
      cutoff.names.add(name.id);
      continue;
    }
    if (after(bounds.end, at)) cutoff.openNames.add(name.id);
    if (!period || name.secret) continue;
    const list = datedNames.get(name.entityId) ?? [];
    list.push({
      id: name.id,
      name: name.name,
      // Names saved since names had slugs store one, and the name-slug
      // backfill gives older names theirs (fillLegacyNameSlugs). A name
      // without one has no address yet, so its slug form stands in: the link
      // leads nowhere rather than to the later name.
      slug: name.slug ?? slugify(name.name),
      period,
      startEventId: name.startEventId,
    });
    datedNames.set(name.entityId, list);
  }
  cutoff.mainNameLater = new Set(
    [...publicPeriods]
      .filter(([, periods]) => !isCoveredFrom(at, periods))
      .map(([entityId]) => entityId),
  );
  const lives = await loadEntityLives(db, projectId, "all", {
    includeSecret: false,
  });
  for (const [entityId, life] of lives) {
    if (after(life.start, at)) cutoff.entities.add(entityId);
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

/** Whether some period applies at every moment from `at` on. */
function isCoveredFrom(at: number, periods: readonly Period[]): boolean {
  let covered = at;
  for (;;) {
    const ends = periods
      .filter(
        ({ start, end }) =>
          (start === null || start <= covered) &&
          (end === null || end >= covered),
      )
      .map(({ end }) => end ?? Number.POSITIVE_INFINITY);
    const next = Math.max(...ends, Number.NEGATIVE_INFINITY);
    if (next === Number.POSITIVE_INFINITY) return true;
    if (next <= covered) return false;
    covered = next;
  }
}

/** The name each entity goes by at the cutoff, as one reader may know it. */
export interface NamesAsOf {
  /** For the entities that go by another name than their main one. */
  names: Map<string, DatedName>;
  /** Entities without a name the reader may know; they must be left out. */
  unnamed: Set<string>;
}

/**
 * Chooses the name each entity is shown by at the cutoff (see
 * StoryCutoff.asOf). A name that starts at an event the reader may not see
 * would give the event away, so another name that applies stands in for it,
 * or else the one from just before it. The main name stands in only when the
 * entity never goes by it after the cutoff: it could be a later name.
 */
export function namesAsOf(
  { at, datedNames, mainNameLater }: WorldCutoff,
  isWithheldEvent: (eventId: string) => boolean,
): NamesAsOf {
  const result: NamesAsOf = { names: new Map(), unnamed: new Set() };
  const isWithheld = ({ startEventId }: DatedName) =>
    startEventId !== null && isWithheldEvent(startEventId);
  for (const [entityId, names] of datedNames) {
    let candidates = names;
    let position = at;
    for (;;) {
      const shown = rowAt(
        candidates.filter((name) => !isWithheld(name)),
        position,
      );
      if (shown) {
        result.names.set(entityId, shown);
        break;
      }
      const withheld = rowAt(candidates, position);
      if (!withheld) {
        const wasWithheld = candidates.length < names.length;
        if (wasWithheld && mainNameLater.has(entityId)) {
          result.unnamed.add(entityId);
        }
        break;
      }
      // Go back to when the withheld name started. It starts at an event, so
      // it has a start.
      const start = withheld.period.start!;
      position = start;
      candidates = candidates.filter(
        (name) =>
          name !== withheld &&
          (name.period.start === null || name.period.start <= start),
      );
    }
  }
  return result;
}

function rowAt(
  names: readonly DatedName[],
  position: number,
): DatedName | undefined {
  const applied = nameAt(names, position);
  return names.find(({ name }) => name === applied);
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
    | "relationships"
    | "entities",
  id: string | null | undefined,
): boolean {
  return !!cutoff && !!id && cutoff[set].has(id);
}

/** The name a reader sees an entity by: the one it goes by at the cutoff. */
export function shownName(
  cutoff: StoryCutoff | null,
  entity: { id: string; name: string },
): string {
  return cutoff?.asOf.get(entity.id)?.name ?? entity.name;
}

/**
 * Entities, already ordered by stored name, reordered by the name the reader
 * sees, then by id. An order by the stored name would place an entity by a
 * name the reader may not know yet. Returns the rows as they are when no
 * entity goes by another name at the cutoff.
 */
export function inShownNameOrder<T extends { id: string; name: string }>(
  cutoff: StoryCutoff | null,
  rows: T[],
): T[] {
  if (!cutoff?.asOf.size) return rows;
  return [...rows].sort(
    (a, b) =>
      shownName(cutoff, a).localeCompare(shownName(cutoff, b)) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

/** Event fields an open event keeps; everything else is left out. */
const OPEN_EVENT_FIELDS = [
  "id",
  "name",
  "description",
  "date",
  "dateValue",
  "periodStart",
  "significance",
  "sortOrder",
  "era",
  "eraId",
  "entities",
  "loreArticles",
  "statusChanges",
] as const;

/** Era fields an open era keeps; everything else is left out. */
const OPEN_ERA_FIELDS = [
  "id",
  "name",
  "slug",
  "description",
  "color",
  "startDate",
  "sortOrder",
  "loreArticles",
] as const;

/**
 * A record that runs past the cutoff, as the public wiki shows it: only the
 * listed fields are copied, and the end fields the shape had read as open
 * (null). Building it from a list of allowed fields means an end field
 * added later is left out instead of leaking.
 */
function openShape<E extends object>(
  record: E,
  allowed: readonly string[],
  ends: readonly string[],
): E {
  const out: Record<string, unknown> = {};
  for (const key of allowed) {
    if (key in record) out[key] = (record as Record<string, unknown>)[key];
  }
  for (const key of ends) if (key in record) out[key] = null;
  return out as E;
}

/** An event as the public wiki shows it; one running past the cutoff reads as ongoing. */
export function openEventEnd<E extends { id: string }>(
  event: E,
  cutoff: StoryCutoff | null,
): E {
  return cutoff?.openEvents.has(event.id)
    ? openShape(event, OPEN_EVENT_FIELDS, [
        "endDate",
        "endDateValue",
        "periodEnd",
      ])
    : event;
}

/** An era as the public wiki shows it; one running past the cutoff reads as ongoing. */
export function openEraEnd<E extends { id: string }>(
  era: E,
  cutoff: StoryCutoff | null,
): E {
  return cutoff?.openEras.has(era.id)
    ? openShape(era, OPEN_ERA_FIELDS, ["endDate"])
    : era;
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

const ENTITY_LINKS = ["entity", "sourceEntity", "targetEntity"] as const;
const ENTITY_ID_KEYS = [
  "entityId",
  "sourceEntityId",
  "targetEntityId",
] as const;

type Json = unknown;

function isHiddenEntityRef(cutoff: StoryCutoff, value: Json): boolean {
  if (typeof value === "string") return cutoff.entities.has(value);
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const obj = value as Record<string, unknown>;
  if (typeof obj.id === "string" && cutoff.entities.has(obj.id)) return true;
  for (const key of ENTITY_ID_KEYS) {
    const id = obj[key];
    if (typeof id === "string" && cutoff.entities.has(id)) return true;
  }
  return ENTITY_LINKS.some((key) => {
    const link = obj[key];
    return (
      link !== null &&
      typeof link === "object" &&
      typeof (link as { id?: unknown }).id === "string" &&
      cutoff.entities.has((link as { id: string }).id)
    );
  });
}

/**
 * A public response as the cutoff lets readers see it. Ids are unique across
 * records, so the walk recognises an entity by its id wherever the response
 * holds one: list items that are, or link to, a hidden entity (one whose
 * life starts after the cutoff) are dropped and single references to one,
 * including a bare id such as an entity_ref field's value, become null;
 * every other entity carries the name and address it goes by
 * at the cutoff (`name`, or `title` in search and backlink entries, and
 * `slug`). Returns a new value; null `cutoff` returns `value` as it is.
 */
export function showAsOf<T>(cutoff: StoryCutoff | null, value: T): T {
  if (!cutoff || (cutoff.entities.size === 0 && cutoff.asOf.size === 0)) {
    return value;
  }
  const walk = (node: Json): Json => {
    if (Array.isArray(node)) {
      return node.filter((item) => !isHiddenEntityRef(cutoff, item)).map(walk);
    }
    if (node === null || typeof node !== "object" || node instanceof Date) {
      return node;
    }
    const obj = node as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(obj)) {
      const hiddenLink =
        typeof child === "string"
          ? cutoff.entities.has(child)
          : child !== null &&
            typeof child === "object" &&
            !Array.isArray(child) &&
            isHiddenEntityRef(cutoff, child) &&
            typeof (child as { id?: unknown }).id === "string";
      out[key] = hiddenLink ? null : walk(child);
    }
    const renamed =
      typeof obj.id === "string" ? cutoff.asOf.get(obj.id) : undefined;
    if (renamed) {
      if ("name" in obj) out.name = renamed.name;
      if ("title" in obj && (obj.kind === "entity" || obj.model === "Entity")) {
        out.title = renamed.name;
      }
      if ("slug" in obj) out.slug = renamed.slug;
    }
    return out;
  };
  return walk(value) as T;
}
