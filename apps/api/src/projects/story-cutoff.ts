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
import {
  mayBeAfter,
  pointAt,
  type CalendarMode,
  type Moment,
  type Period,
} from "@loreum/references";
import {
  entityStatusesInclude,
  statusMoment,
} from "../entities/entity-statuses";
import {
  relationshipCoreSelect,
  relationshipPeriod,
} from "../relationships/relationship-view";
import {
  calendarSelect,
  dateMoment,
  eraBoundMoment,
  eventDatesSelect,
  eventMoments,
  shownWritten,
  statusCalendarOf,
  storedDateLabel,
  type StoredDate,
} from "../timeline/era-calendar";
import { periodPositions } from "../timeline/period-bounds";
import {
  requestedBoundDate,
  type RequestedDate,
} from "../timeline/requested-date";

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
  /** The last day the cutoff includes, as a timeline position. */
  at: number;
  /** The calendar `at` is a position in. */
  mode: CalendarMode;
  /** Whether a stored date is, or may be, after the cutoff. */
  hidesDate: (date: StoredDate) => boolean;
  /** Whether a plain position, such as a calendar setting, is after it. */
  hidesPosition: (position: number) => boolean;
  /** The cutoff as the world writes dates, for display. */
  label: string;
  events: Set<string>;
  eras: Set<string>;
  lore: Set<string>;
  scenes: Set<string>;
  /**
   * While the world has a cutoff, chapters with no scene the reader gets: the
   * title of one could tell what happens in the scenes it hides. See
   * hiddenFor in visibility.ts.
   */
  chapters: Set<string>;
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
  /**
   * The number the reader sees as the `sequenceNumber` or `sortOrder` of a
   * record, or undefined when they see the stored one. Stored numbers would
   * have a gap for each record left out.
   */
  numberOf: (id: string) => number | undefined;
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
export interface WorldCutoff extends Omit<
  StoryCutoff,
  "asOf" | "asOfNames" | "chapters" | "numberOf"
> {
  /** Names not marked secret that start by the cutoff, by entity id. */
  datedNames: ReadonlyMap<string, readonly DatedName[]>;
  /** Entities that go by their main name at some time after the cutoff. */
  mainNameLater: ReadonlySet<string>;
}

type CutoffColumns = Parameters<typeof statusCalendarOf>[0] & {
  publicUntilDate: string | null;
  publicUntilValue: number | null;
  publicUntilWritten: string | null;
};

/** The project columns the cutoff is read from. */
const cutoffSelect = {
  ...calendarSelect,
  publicUntilDate: true,
  publicUntilValue: true,
  publicUntilWritten: true,
} as const;

const storedCutoff = (project: CutoffColumns): StoredDate => ({
  date: project.publicUntilDate,
  dateValue: project.publicUntilValue,
  dateWritten: project.publicUntilWritten,
});

/**
 * The cutoff as readers see it: the ISO date in a standard calendar, or the
 * value's label under the calendar's current labels in a custom one. Null
 * when the world has no cutoff.
 */
export function cutoffLabel(project: CutoffColumns): string | null {
  const calendar = statusCalendarOf(project);
  const stored = storedCutoff(project);
  if (calendar.mode === "custom") {
    return stored.dateValue === null ? null : storedDateLabel(stored, calendar);
  }
  return shownWritten(stored, calendar) ?? stored.date;
}

/** Before everything: a cutoff that hides every dated record. */
const BEFORE_ALL = pointAt(Number.NEGATIVE_INFINITY);

/**
 * When the cutoff is, or null when none is set. A cutoff the calendar can't
 * place (after a switch between calendars) hides every dated record, so a
 * misread setting never shows more than the owner chose.
 */
export function cutoffMoment(project: CutoffColumns): Moment | null {
  const stored = storedCutoff(project);
  if (stored.date === null && stored.dateValue === null) return null;
  return dateMoment(stored, statusCalendarOf(project)) ?? BEFORE_ALL;
}

/**
 * Checks a cutoff for the world's calendar and returns the columns to store:
 * an ISO date in a standard calendar, a number in a custom one, and what was
 * written when it is a month, a year, or a day of the world's own calendar.
 * All left out or null clear it.
 */
export function prepareCutoff(
  project: CutoffColumns,
  input: RequestedDate,
): Pick<
  CutoffColumns,
  "publicUntilDate" | "publicUntilValue" | "publicUntilWritten"
> {
  const calendar = statusCalendarOf(project);
  const isStandard = calendar.mode === "standard";
  // A custom calendar without months takes the number alone.
  const needsValue =
    !isStandard &&
    !input.dateWritten &&
    input.dateValue == null &&
    !!input.date?.trim() &&
    !calendar.months;
  if (needsValue) {
    throw new BadRequestException(
      "This world uses a custom calendar, so the cutoff needs a dateValue.",
    );
  }
  const date = requestedBoundDate(
    isStandard ? { ...input, dateValue: null } : input,
    storedCutoff(project),
    calendar,
    "The cutoff",
  );
  return {
    publicUntilDate: isStandard ? (date?.date ?? null) : null,
    // Its label is built when read (cutoffLabel), so it follows later changes
    // to the calendar.
    publicUntilValue: date?.dateValue ?? null,
    publicUntilWritten: date?.dateWritten ?? null,
  };
}

/**
 * The owner's opening range for the time sliders of the relationship map and
 * of maps, ending no later than the cutoff so the slider doesn't show how
 * far the story runs. A range that starts after the cutoff is left out.
 */
export function mapRangeUpTo(
  range: { start: number; end: number } | null,
  cutoff: SettingCutoff | null,
): { start: number; end: number } | null {
  if (!range || !cutoff) return range;
  if (range.start >= cutoff.at || cutoff.hidesPosition(range.start)) {
    return null;
  }
  return { start: range.start, end: settingUpTo(range.end, cutoff) };
}

type SettingCutoff = Pick<StoryCutoff, "at" | "hidesPosition">;

/**
 * A position from the calendar settings as readers see it: the cutoff's own
 * when it is later. Settings are plain numbers, and one inside the month or
 * year the cutoff is written as counts as later.
 */
export function settingUpTo<P extends number | null>(
  position: P,
  cutoff: SettingCutoff | null,
): P | number {
  return position !== null && cutoff?.hidesPosition(position)
    ? cutoff.at
    : position;
}

/**
 * Where the band of a shown event or era ends for readers. `open` says that
 * the cutoff hides its end (openEvents, openEras): the position alone doesn't
 * tell, since a plain number inside the month or year the cutoff is written
 * as is hidden too.
 */
export function bandEndUpTo(
  end: number,
  open: boolean,
  cutoff: Pick<StoryCutoff, "at">,
): number {
  return open ? cutoff.at : Math.min(end, cutoff.at);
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
  cutoff: Pick<StoryCutoff, "at" | "mode" | "hidesPosition">,
): CalendarReach {
  const mapRange =
    mapRangeStart !== null && mapRangeEnd !== null
      ? mapRangeUpTo({ start: mapRangeStart, end: mapRangeEnd }, cutoff)
      : null;
  return {
    timelineEnd:
      timelineEnd === null || !cutoff.hidesPosition(timelineEnd)
        ? timelineEnd
        : reachUpTo(cutoff),
    mapRangeStart: mapRange?.start ?? null,
    mapRangeEnd: mapRange?.end ?? null,
  };
}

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
    select: cutoffSelect,
  });
  const limit = cutoffMoment(project);
  if (limit === null) return null;
  const calendar = statusCalendarOf(project);
  const isAfter = (moment: Moment | null | undefined) =>
    !!moment && mayBeAfter(moment, limit);

  const [events, eras, names, statuses, relationships] = await Promise.all([
    db.timelineEvent.findMany({
      where: { projectId, id: { not: withoutEventId } },
      select: {
        id: true,
        ...eventDatesSelect,
      },
    }),
    db.era.findMany({
      where: { projectId },
      select: {
        id: true,
        startDate: true,
        startWritten: true,
        endDate: true,
        endWritten: true,
      },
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
    at: limit.last,
    mode: calendar.mode,
    hidesDate: (date) => isAfter(dateMoment(date, calendar)),
    hidesPosition: (position) => isAfter(pointAt(position)),
    label: cutoffLabel(project) ?? "",
    events: new Set(
      events
        .filter((e) => isAfter(eventMoments(e, calendar)?.start))
        .map((e) => e.id),
    ),
    eras: new Set(
      eras
        .filter((e) =>
          isAfter(eraBoundMoment(e.startDate, e.startWritten, calendar)),
        )
        .map((e) => e.id),
    ),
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
    if (cutoff.events.has(event.id)) continue;
    if (isAfter(eventMoments(event, calendar)?.end))
      cutoff.openEvents.add(event.id);
  }
  for (const era of eras) {
    if (
      !cutoff.eras.has(era.id) &&
      isAfter(eraBoundMoment(era.endDate, era.endWritten, calendar))
    ) {
      cutoff.openEras.add(era.id);
    }
  }
  for (const name of names) {
    const period = periodOf(name, calendar);
    if (period && !name.secret) {
      const periods = publicPeriods.get(name.entityId) ?? [];
      publicPeriods.set(name.entityId, [...periods, periodPositions(period)]);
    }
    // Each end by itself: one is hidden though the other can't be placed.
    const bounds = nameBounds(name, calendar);
    if (isAfter(bounds.start)) {
      cutoff.names.add(name.id);
      continue;
    }
    // An end after the cutoff isn't told, so the name reads as going on. For
    // when a main name returns, every end counts as it is.
    const endsLater = isAfter(bounds.end);
    if (endsLater) cutoff.openNames.add(name.id);
    if (!period || name.secret) continue;
    const positions = periodPositions(period);
    const list = datedNames.get(name.entityId) ?? [];
    list.push({
      id: name.id,
      name: name.name,
      // Names saved since names had slugs store one, and the name-slug
      // backfill gives older names theirs (fillLegacyNameSlugs). A name
      // without one has no address yet, so its slug form stands in: the link
      // leads nowhere rather than to the later name.
      slug: name.slug ?? slugify(name.name),
      period: endsLater ? { ...positions, end: null } : positions,
      startEventId: name.startEventId,
    });
    datedNames.set(name.entityId, list);
  }
  cutoff.mainNameLater = new Set(
    [...publicPeriods]
      .filter(([, periods]) => !isCoveredFrom(limit.last, periods))
      .map(([entityId]) => entityId),
  );
  const lives = await loadEntityLives(db, projectId, "all", {
    includeSecret: false,
  });
  for (const [entityId, life] of lives) {
    if (isAfter(life.start)) cutoff.entities.add(entityId);
  }
  for (const status of statuses) {
    if (isAfter(statusMoment(status, calendar))) cutoff.statuses.add(status.id);
  }
  for (const relationship of relationships) {
    const period = relationshipPeriod(relationship, calendar);
    if (isAfter(period.start)) cutoff.relationships.add(relationship.id);
    else if (isAfter(period.end)) cutoff.openRelationships.add(relationship.id);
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
    | "chapters"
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

/** The number a reader sees on a chapter or scene (see numberOf). */
export function shownNumber(
  cutoff: StoryCutoff | null,
  part: { id: string; sequenceNumber: number },
): number {
  return cutoff?.numberOf(part.id) ?? part.sequenceNumber;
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
  "dateWritten",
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
  "startWritten",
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
        "endDateWritten",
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
    ? openShape(era, OPEN_ERA_FIELDS, ["endDate", "endWritten"])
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
            endDateWritten: null,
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
