import { Prisma } from "../../generated/prisma/client";
import { certainlyOverlap, endsBeforeStart } from "@loreum/references";
import type { Table, TableRows, Tx } from "../audit/record-snapshot";
import { WRITTEN_DATES, type DateColumns } from "../audit/written-dates";
import { entityNamesInclude, periodOf } from "../entities/entity-names";
import {
  relationshipCoreSelect,
  relationshipPeriod,
} from "../relationships/relationship-view";
import {
  changedBound,
  changedDate,
  comesBack,
  type CalendarChange,
} from "./calendar-change";
import type { StatusCalendar, StoredDate } from "./era-calendar";

/*
 * Every stored date of a world, placed again when its calendar changes. The
 * records themselves don't change, so they get no history entries: the change
 * of the world's calendar holds what its undo needs.
 */

type Row = Record<string, unknown>;

/** A date that changing the calendar back wouldn't give again. */
export interface RewrittenDate {
  table: Table;
  id: string;
  /** The column of the date's text, which tells a row's dates apart. */
  column: string;
  /** The text the change left. An undo leaves a date alone once it differs. */
  now: string | null;
  /** The date as it was. */
  was: StoredDate;
}

/** A date that lost or changed a part, in words, for the author. */
export interface DateRewrite {
  table: Table;
  id: string;
  column: string;
  before: string;
  after: string;
}

export interface PlacedDates {
  rewritten: DateRewrite[];
  /** For the history entry of the change. */
  forUndo: RewrittenDate[];
  /** The rows the change wrote, by their id, with the columns as they were. */
  replaced: TableRows;
}

const TABLE_NAMES: Partial<Record<Table, string>> = {
  project: "projects",
  era: "eras",
  timelineEvent: "timeline_events",
  entityName: "entity_names",
  relationship: "relationships",
  entityStatus: "entity_statuses",
  mapRegionShape: "map_region_shapes",
  knowledgeGrant: "knowledge_grants",
};

/** The rows of a table that belong to a world. */
function rowsOf(table: Table, projectId: string): object {
  if (table === "project") return { id: projectId };
  return table === "entityName" || table === "entityStatus"
    ? { entity: { projectId } }
    : { projectId };
}

const ROWS_PER_UPDATE = 500;

/**
 * Places a world's dates in another calendar. With `putBack`, from the change
 * that an undo reverses, dates that still are as that change left them become
 * what they were.
 */
export async function placeDatesAgain(
  tx: Tx,
  projectId: string,
  change: CalendarChange,
  putBack: readonly RewrittenDate[] = [],
): Promise<PlacedDates> {
  const former = new Map(putBack.map((date) => [keyOf(date), date]));
  const placed: PlacedDates = { rewritten: [], forUndo: [], replaced: {} };
  for (const [name, dates] of Object.entries(WRITTEN_DATES)) {
    const table = name as Table;
    const rows = await datedRows(tx, table, projectId, dates, change.from);
    const updates: Row[] = [];
    for (const row of rows) {
      const id = String(row.id);
      const placedRow = { ...row };
      let isMoved = false;
      for (const columns of dates) {
        const place = { table, id, column: columns.written };
        const stored = storedDateIn(row, columns);
        const kept = former.get(keyOf(place));
        const changed =
          kept && kept.now === stored.dateWritten
            ? { stored: kept.was, rewritten: null }
            : changedColumns(stored, columns, change);
        if (!changed) continue;
        if (changed.rewritten) {
          placed.rewritten.push({ ...place, ...changed.rewritten });
        }
        const after = changed.stored;
        // The world's own dates are in the history entry already.
        if (
          table !== "project" &&
          !isReversible(stored, after, columns, change)
        ) {
          placed.forUndo.push({
            ...place,
            now: after.dateWritten,
            was: stored,
          });
        }
        if (sameDate(stored, after)) continue;
        isMoved = true;
        const { date, value, written } = columns;
        if (date !== null) placedRow[date] = after.date;
        placedRow[value] = after.dateValue;
        placedRow[written] = after.dateWritten;
        // The history entry holds the world's own row.
        if (table === "project") continue;
        (placed.replaced[table] ??= []).push({
          id,
          ...(date !== null && { [date]: row[date] }),
          [value]: row[value],
          [written]: row[written],
        });
      }
      if (isMoved) updates.push(placedRow);
    }
    await updateDates(tx, table, dates, updates);
  }
  return placed;
}

const keyOf = ({
  table,
  id,
  column,
}: Pick<RewrittenDate, "table" | "id" | "column">) =>
  `${table}:${id}:${column}`;

const sameDate = (a: StoredDate, b: StoredDate) =>
  a.date === b.date &&
  a.dateValue === b.dateValue &&
  a.dateWritten === b.dateWritten;

function changedColumns(
  stored: StoredDate,
  { date }: DateColumns,
  change: CalendarChange,
) {
  if (date !== null) return changedDate(stored, change);
  const bound = changedBound(
    { position: stored.dateValue!, written: stored.dateWritten },
    change,
  );
  return (
    bound && {
      rewritten: bound.rewritten,
      stored: {
        date: null,
        dateValue: bound.stored.position,
        dateWritten: bound.stored.written,
      },
    }
  );
}

function isReversible(
  before: StoredDate,
  after: StoredDate,
  columns: DateColumns,
  change: CalendarChange,
): boolean {
  if (columns.date !== null) return comesBack(before, after, change);
  const back = { from: change.to, to: change.from, moves: new Map() };
  const bound = changedColumns(after, columns, back);
  return bound !== null && sameDate(bound.stored, before);
}

function storedDateIn(row: Row, columns: DateColumns): StoredDate {
  return {
    date:
      columns.date === null ? null : ((row[columns.date] as string) ?? null),
    dateValue: (row[columns.value] as number | null) ?? null,
    dateWritten: (row[columns.written] as string | null) ?? null,
  };
}

/** The rows that can hold a written date, or any date in a standard calendar. */
async function datedRows(
  tx: Tx,
  table: Table,
  projectId: string,
  dates: readonly DateColumns[],
  from: StatusCalendar,
): Promise<Row[]> {
  const columns = dates.flatMap(({ date, value, written }) => [
    ...(date === null ? [] : [date]),
    value,
    written,
  ]);
  const holdsDate = dates.map(({ date, written }) =>
    from.mode === "standard" && date !== null
      ? { [date]: { not: null } }
      : { [written]: { not: null } },
  );
  const rows = (
    tx as unknown as Record<
      string,
      { findMany: (args: object) => Promise<Row[]> }
    >
  )[table]!;
  return rows.findMany({
    where: {
      ...rowsOf(table, projectId),
      // Every event has a date, and Prisma refuses to ask whether it is null.
      ...(!(table === "timelineEvent" && from.mode === "standard") && {
        OR: holdsDate,
      }),
    },
    select: Object.fromEntries(["id", ...columns].map((name) => [name, true])),
    orderBy: { id: "asc" },
  });
}

/** Writes every date of the rows in one update of each, as the rows hold them. */
async function updateDates(
  tx: Tx,
  table: Table,
  dates: readonly DateColumns[],
  rows: readonly Row[],
): Promise<void> {
  const name = (column: string) => Prisma.raw(`"${column}"`);
  const columns = dates.flatMap(({ date, value, written }) => [
    ...(date === null ? [] : [{ column: name(date), type: "text" }]),
    { column: name(value), type: "double precision" },
    { column: name(written), type: "text" },
  ]);
  const set = columns.map(
    ({ column }) => Prisma.sql`${column} = placed.${column}`,
  );
  const types = columns.map(
    ({ column, type }) => Prisma.sql`${column} ${Prisma.raw(type)}`,
  );
  for (let at = 0; at < rows.length; at += ROWS_PER_UPDATE) {
    const batch = JSON.stringify(rows.slice(at, at + ROWS_PER_UPDATE));
    await tx.$executeRaw`
      UPDATE ${name(TABLE_NAMES[table]!)} AS stored
      SET ${Prisma.join(set)}
      FROM jsonb_to_recordset(${batch}::jsonb)
        AS placed("id" text, ${Prisma.join(types)})
      WHERE stored."id" = placed."id"`;
  }
}

/** A period in a world, by its table and id. */
export interface PeriodRef {
  table: "entityName" | "relationship" | "era";
  id: string;
}

/** What a calendar makes of a world's periods that no write would store. */
export interface BrokenPeriods {
  endsBeforeStart: PeriodRef[];
  /** Two memberships of the same character in the same organization. */
  overlaps: [PeriodRef, PeriodRef][];
}

export async function brokenPeriods(
  tx: Tx,
  projectId: string,
  calendar: StatusCalendar,
): Promise<BrokenPeriods> {
  return {
    endsBeforeStart: await endsBeforeStarts(tx, projectId, calendar),
    overlaps: await overlappingMemberships(tx, projectId, calendar),
  };
}

/** What a change of the calendar broke that wasn't broken before it. */
export function newlyBroken(
  before: BrokenPeriods,
  after: BrokenPeriods,
): BrokenPeriods {
  const without = <T>(known: readonly T[], found: readonly T[]) => {
    const keys = new Set(known.map((item) => JSON.stringify(item)));
    return found.filter((item) => !keys.has(JSON.stringify(item)));
  };
  return {
    endsBeforeStart: without(before.endsBeforeStart, after.endsBeforeStart),
    overlaps: without(before.overlaps, after.overlaps),
  };
}

/** The rule of findOverlappingMembership, for every membership of a world. */
async function overlappingMemberships(
  tx: Tx,
  projectId: string,
  calendar: StatusCalendar,
): Promise<BrokenPeriods["overlaps"]> {
  const rejoined = await tx.relationship.groupBy({
    by: ["sourceEntityId", "targetEntityId"],
    where: { projectId, kind: "membership" },
    having: { id: { _count: { gt: 1 } } },
  });
  if (!rejoined.length) return [];
  const pairOf = (row: { sourceEntityId: string; targetEntityId: string }) =>
    `${row.sourceEntityId} ${row.targetEntityId}`;
  const several = new Set(rejoined.map(pairOf));
  const memberships = await tx.relationship.findMany({
    where: {
      projectId,
      kind: "membership",
      sourceEntityId: { in: rejoined.map((row) => row.sourceEntityId) },
    },
    select: relationshipCoreSelect,
    orderBy: { id: "asc" },
  });
  const byPair = new Map<
    string,
    { id: string; period: ReturnType<typeof relationshipPeriod> }[]
  >();
  const found: BrokenPeriods["overlaps"] = [];
  for (const row of memberships) {
    const pair = pairOf(row);
    if (!several.has(pair)) continue;
    const earlier = byPair.get(pair) ?? [];
    const own = { id: row.id, period: relationshipPeriod(row, calendar) };
    for (const other of earlier) {
      if (certainlyOverlap(other.period, own.period)) {
        found.push([
          { table: "relationship", id: other.id },
          { table: "relationship", id: own.id },
        ]);
      }
    }
    byPair.set(pair, [...earlier, own]);
  }
  return found;
}

/** The periods that certainly end before they start in a calendar. */
async function endsBeforeStarts(
  tx: Tx,
  projectId: string,
  calendar: StatusCalendar,
): Promise<PeriodRef[]> {
  const bounded = (side: "start" | "end") => ({
    OR: [`${side}EventId`, `${side}Date`, `${side}DateValue`].map((column) => ({
      [column]: { not: null },
    })),
  });
  const hasBothEnds = { AND: [bounded("start"), bounded("end")] };
  const [names, relationships, eras] = await Promise.all([
    tx.entityName.findMany({
      where: { entity: { projectId }, ...hasBothEnds },
      include: entityNamesInclude.include,
      orderBy: { id: "asc" },
    }),
    tx.relationship.findMany({
      where: { projectId, ...hasBothEnds },
      select: relationshipCoreSelect,
      orderBy: { id: "asc" },
    }),
    tx.era.findMany({
      where: { projectId },
      select: { id: true, startDate: true, endDate: true },
      orderBy: { id: "asc" },
    }),
  ]);
  const found: PeriodRef[] = [];
  const check = (
    table: PeriodRef["table"],
    id: string,
    period: ReturnType<typeof periodOf>,
  ) => {
    if (
      period?.start &&
      period.end &&
      endsBeforeStart(period.start, period.end)
    ) {
      found.push({ table, id });
    }
  };
  for (const row of names) check("entityName", row.id, periodOf(row, calendar));
  for (const row of relationships) {
    check("relationship", row.id, relationshipPeriod(row, calendar));
  }
  for (const era of eras) {
    if (era.endDate < era.startDate) found.push({ table: "era", id: era.id });
  }
  return found;
}
