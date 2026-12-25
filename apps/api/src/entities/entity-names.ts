import { BadRequestException } from "@nestjs/common";
import { referenceKey, type Period } from "@loreum/references";
import type {
  EntityName,
  EntityNameInput,
  EntityNameBoundInput,
  WikiEntityName,
} from "@loreum/types";
import { Prisma } from "../../generated/prisma/client";
import type { Tx } from "../audit/record-snapshot";
import { slugify } from "../common/utils/slug";
import { otherNameSlug } from "./entity-slugs";
import {
  calendarForWrite,
  loadStatusCalendar,
  writeOwnedRows,
} from "./entity-statuses";
import type { StatusCalendar, StoredDate } from "../timeline/era-calendar";
import {
  isReferenceSafeName,
  referenceSafeNameMessage,
} from "../references/name-rules";
import {
  assertPeriodOrder,
  boundEventSelect,
  boundMoment,
  boundView,
  checkBound,
  keptDetachment,
  loadBoundEvents,
  type BoundSide,
  type StoredBound,
  type CheckedBound,
  type PeriodMoments,
} from "../timeline/period-bounds";

/*
 * An entity's other names: aliases, titles, and former names.
 *
 * Rules, checked on every write:
 * - A name is 1 to 100 characters after trimming and, like every name a
 *   reference can point at, holds no [[, ]], |, or line break.
 * - Within one entity, no two names, the main name included, share a
 *   reference key (case and spacing are ignored), so each name means one
 *   thing.
 * - Names may repeat across entities, including another entity's main name.
 *   A [[...]] reference to a shared name is ambiguous, as one to a shared
 *   main name always was; a type prefix or a [[name|label]] to a unique name
 *   resolves it.
 * - Each end of a period is a timeline event of the same world or a date in
 *   the world's calendar format, and a period must not end before it starts.
 */

export const MAX_ENTITY_NAMES = 50;
export const MAX_NAME_LENGTH = 100;

/** Prisma include for an entity's names in order, with their bound events. */
export const entityNamesInclude = {
  orderBy: { position: "asc" },
  include: {
    startEvent: { select: boundEventSelect },
    endEvent: { select: boundEventSelect },
  },
} as const satisfies Prisma.Entity$namesArgs;

/** The same, without secret names, for the public wiki. */
export const publicEntityNamesInclude = {
  ...entityNamesInclude,
  where: { secret: false },
} as const satisfies Prisma.Entity$namesArgs;

export type EntityNameRow = Prisma.EntityNameGetPayload<{
  include: typeof entityNamesInclude.include;
}>;

/**
 * The API's shape of a stored name. A period date in a custom calendar is
 * labelled with the world's current labels, as status changes are, so
 * changing the labels or the side of year 0 relabels it.
 */
export function entityNameView(
  row: EntityNameRow,
  calendar: StatusCalendar,
): EntityName {
  return {
    id: row.id,
    name: row.name,
    secret: row.secret,
    start: boundView(storedBound(row, "start"), "start", calendar),
    end: boundView(storedBound(row, "end"), "end", calendar),
  };
}

/**
 * The public wiki's shape of a name, without the secret flag. Callers select
 * rows with publicEntityNamesInclude, so secret names never reach here.
 */
export function publicEntityNameView(
  row: EntityNameRow,
  calendar: StatusCalendar,
): WikiEntityName {
  const { id, name, start, end } = entityNameView(row, calendar);
  return { id, name, start, end };
}

/** An entity with its `names` rows replaced by their API shape. */
export function withNameViews<T extends { names: EntityNameRow[] }>(
  entity: T,
  calendar: StatusCalendar,
): Omit<T, "names"> & { names: EntityName[] } {
  return {
    ...entity,
    names: entity.names.map((row) => entityNameView(row, calendar)),
  };
}

// ── Positions on the timeline ──────────────────────────────────────────────

function storedBound(row: EntityNameRow, side: BoundSide): StoredBound {
  return side === "start"
    ? {
        event: row.startEvent,
        date: row.startDate,
        dateValue: row.startDateValue,
        dateWritten: row.startDateWritten,
        detachedEventId: row.startDetachedEventId,
      }
    : {
        event: row.endEvent,
        date: row.endDate,
        dateValue: row.endDateValue,
        dateWritten: row.endDateWritten,
        detachedEventId: row.endDetachedEventId,
      };
}

/**
 * Where a name starts and ends, each on its own: null when that end is open
 * or can't be placed in this calendar.
 */
export function nameBounds(
  row: EntityNameRow,
  calendar: StatusCalendar,
): PeriodMoments {
  return {
    start: boundMoment(storedBound(row, "start"), "start", calendar) ?? null,
    end: boundMoment(storedBound(row, "end"), "end", calendar) ?? null,
  };
}

/**
 * A name's period, or null when the name has no period or one of its ends
 * can't be placed in this calendar.
 */
export function periodOf(
  row: EntityNameRow,
  calendar: StatusCalendar,
): PeriodMoments | null {
  const start = boundMoment(storedBound(row, "start"), "start", calendar);
  const end = boundMoment(storedBound(row, "end"), "end", calendar);
  if (start === undefined || end === undefined) return null;
  if (start === null && end === null) return null;
  return { start, end };
}

/**
 * The name that applies at a position: of the names whose period contains
 * it, the one whose period started last, so a later title takes over from an
 * earlier one that hasn't ended ("Lord Vader" from the Duel over "Darth
 * Vader" from the Fall). An open start counts as the earliest; ties go to
 * the author's order. Both ends are inclusive. Names without a period never
 * apply here; they are other names for the whole timeline, not a replacement
 * for the main name. Null when no period contains the position.
 */
export function nameAt(
  names: readonly { name: string; period: Period | null }[],
  at: number,
): string | null {
  let best: { name: string; start: number } | null = null;
  for (const { name, period } of names) {
    if (!period) continue;
    if (period.start !== null && at < period.start) continue;
    if (period.end !== null && at > period.end) continue;
    const start = period.start ?? Number.NEGATIVE_INFINITY;
    if (best === null || start > best.start) best = { name, start };
  }
  return best?.name ?? null;
}

function checkedPeriod(
  start: CheckedBound | null,
  end: CheckedBound | null,
  subject: string,
) {
  assertPeriodOrder(start?.at ?? null, end?.at ?? null, subject);
  return { start, end };
}

/** The columns of a stored name that a write compares with. */
type StoredName = Pick<
  EntityNameRow,
  | "id"
  | "name"
  | `${BoundSide}EventId`
  | `${BoundSide}Date`
  | `${BoundSide}DateValue`
  | `${BoundSide}DateWritten`
>;

function storedDate(row: StoredName, side: BoundSide): StoredDate {
  return {
    date: row[`${side}Date`],
    dateValue: row[`${side}DateValue`],
    dateWritten: row[`${side}DateWritten`],
  };
}

// ── Writes ────────────────────────────────────────────────────────────────

/** Row data for one name, without its entity. */
export interface NameRowData {
  /** The id the request sent; writeNames checks it belongs to the entity. */
  requestedId?: string;
  name: string;
  /** The slug form of the name, for address lookups. */
  slug: string;
  position: number;
  secret: boolean;
  startEventId: string | null;
  startDate: string | null;
  startDateValue: number | null;
  startDateWritten: string | null;
  endEventId: string | null;
  endDate: string | null;
  endDateValue: number | null;
  endDateWritten: string | null;
}

function invalid(message: string): never {
  throw new BadRequestException(message);
}

/**
 * Checks a list of names for an entity called `mainName` and returns the
 * rows to store, in order. Throws BadRequestException naming the first
 * problem. Names whose id is in `keepAsStored` (stored names a patch left
 * alone) keep their stored period, unchecked; their text is still checked
 * against the rest of the list.
 */
export async function prepareNames(
  db: Tx,
  projectId: string,
  mainName: string,
  inputs: readonly EntityNameInput[],
  {
    stored = [],
    keepAsStored,
  }: {
    /** The entity's names before the write. */
    stored?: readonly StoredName[];
    keepAsStored?: ReadonlySet<string>;
  } = {},
): Promise<NameRowData[]> {
  if (inputs.length > MAX_ENTITY_NAMES) {
    invalid(`An entity can have at most ${MAX_ENTITY_NAMES} other names.`);
  }
  const calendar = await calendarForWrite(db, projectId);
  const storedById = new Map(stored.map((row) => [row.id, row]));
  const storedByKey = new Map(
    stored.map((row) => [referenceKey(row.name), row]),
  );

  const eventsById = await loadBoundEvents(
    db,
    projectId,
    inputs.flatMap((n) => [n.start, n.end]),
  );

  const mainKey = referenceKey(mainName);
  const seen = new Set<string>();
  return inputs.map((input, position) => {
    const name = typeof input.name === "string" ? input.name.trim() : "";
    if (!name) invalid("Each other name needs text.");
    if (name.length > MAX_NAME_LENGTH) {
      invalid(
        `The other name "${name.slice(0, 40)}..." is longer than ${MAX_NAME_LENGTH} characters.`,
      );
    }
    if (!isReferenceSafeName(name)) {
      invalid(referenceSafeNameMessage(`The other name "${name}"`));
    }
    const key = referenceKey(name);
    if (key === mainKey) {
      invalid(`"${name}" is already this entity's main name.`);
    }
    if (seen.has(key)) {
      invalid(`"${name}" is listed twice. Each other name must be different.`);
    }
    seen.add(key);

    const subject = `"${name}"`;
    const before =
      (typeof input.id === "string" && storedById.get(input.id)) ||
      storedByKey.get(key);
    const kept =
      typeof input.id === "string" && keepAsStored?.has(input.id) && before;
    const check = (
      bound: EntityNameBoundInput | null | undefined,
      side: BoundSide,
    ) =>
      checkBound(
        bound,
        side,
        subject,
        calendar,
        eventsById,
        before ? storedDate(before, side) : null,
      );
    const { start, end } = kept
      ? {
          start: {
            eventId: before.startEventId,
            ...storedDate(before, "start"),
          },
          end: { eventId: before.endEventId, ...storedDate(before, "end") },
        }
      : checkedPeriod(
          check(input.start, "start"),
          check(input.end, "end"),
          subject,
        );
    return {
      ...(typeof input.id === "string" && { requestedId: input.id }),
      name,
      slug: slugify(name),
      position,
      secret: input.secret === true,
      startEventId: start?.eventId ?? null,
      startDate: start?.date ?? null,
      startDateValue: start?.dateValue ?? null,
      startDateWritten: start?.dateWritten ?? null,
      endEventId: end?.eventId ?? null,
      endDate: end?.date ?? null,
      endDateValue: end?.dateValue ?? null,
      endDateWritten: end?.dateWritten ?? null,
    };
  });
}

/**
 * Makes these rows an entity's other names. A name that matches a stored one,
 * ignoring case and spacing, updates that row and keeps its id, so the
 * history of an event delete can still find it; the other stored names are
 * deleted and the rest created.
 *
 * A bound an event delete left as a date keeps the event it lost (its
 * detached event id) while the save leaves it at the same place: the same
 * value in a custom calendar, the same day in a standard one, however the
 * date is written. Moving it, opening it, or linking it to an event clears
 * the marker, so undoing the event's delete leaves it alone.
 */
export async function writeNames(
  db: Tx,
  entityId: string,
  names: readonly NameRowData[],
): Promise<void> {
  const stored = await db.entityName.findMany({
    where: { entityId },
    select: {
      id: true,
      name: true,
      slug: true,
      startEventId: true,
      startDate: true,
      startDateValue: true,
      startDetachedEventId: true,
      endEventId: true,
      endDate: true,
      endDateValue: true,
      endDetachedEventId: true,
    },
  });
  // A name sent with the id of one of the entity's names updates that row,
  // even when renamed; the others take over the unclaimed row with the same
  // text. An id the entity doesn't have is ignored.
  const storedById = new Map(stored.map((row) => [row.id, row]));
  const claimed = new Set<string>();
  const byId = names.map((name) => {
    const row = name.requestedId ? storedById.get(name.requestedId) : undefined;
    if (!row) return undefined;
    if (claimed.has(row.id)) {
      throw new BadRequestException(`Two names share the id of "${row.name}".`);
    }
    claimed.add(row.id);
    return row;
  });
  const unclaimedByKey = new Map(
    stored
      .filter((row) => !claimed.has(row.id))
      .map((row) => [referenceKey(row.name), row]),
  );
  const before = names.map((name, index) => {
    const key = referenceKey(name.name);
    const row = byId[index] ?? unclaimedByKey.get(key);
    if (!byId[index]) unclaimedByKey.delete(key);
    return row;
  });
  const { projectId } = await db.entity.findUniqueOrThrow({
    where: { id: entityId },
    select: { projectId: true },
  });
  // In turn: `db` may be a transaction, which runs one query at a time.
  const slugs: string[] = [];
  for (const [index, name] of names.entries()) {
    slugs.push(
      await otherNameSlug(db, projectId, entityId, name.name, before[index]),
    );
  }
  const calendar = await loadStatusCalendar(db, projectId);

  await writeOwnedRows(
    db.entityName,
    entityId,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- requestedId is matched above, not stored
    names.map(({ requestedId, ...name }, index) => {
      const row = before[index];
      return {
        ...name,
        slug: slugs[index]!,
        id: row?.id,
        startDetachedEventId: keptDetachment(
          calendar,
          row && {
            marker: row.startDetachedEventId,
            eventId: row.startEventId,
            date: row.startDate,
            dateValue: row.startDateValue,
          },
          {
            eventId: name.startEventId,
            date: name.startDate,
            dateValue: name.startDateValue,
          },
        ),
        endDetachedEventId: keptDetachment(
          calendar,
          row && {
            marker: row.endDetachedEventId,
            eventId: row.endEventId,
            date: row.endDate,
            dateValue: row.endDateValue,
          },
          {
            eventId: name.endEventId,
            date: name.endDate,
            dateValue: name.endDateValue,
          },
        ),
      };
    }),
  );
}

/**
 * Rejects a main name that matches one of the entity's other names. Used
 * when only the main name changes; prepareNames covers writes that send the
 * names too.
 */
export function assertMainNameNotAnOtherName(
  mainName: string,
  otherNames: readonly { name: string }[],
): void {
  const key = referenceKey(mainName);
  const clash = otherNames.find((n) => referenceKey(n.name) === key);
  if (clash) {
    invalid(
      `"${mainName.trim()}" is already one of this entity's other names. Remove it from the other names in the same change.`,
    );
  }
}
