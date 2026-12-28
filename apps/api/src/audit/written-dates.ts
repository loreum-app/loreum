import {
  readIso,
  readWritten,
  STANDARD_CALENDAR,
  writtenLabel,
  writtenText,
  type WorldCalendar,
  type WrittenDate,
} from "@loreum/references";
import {
  eraBoundMoment,
  eraBoundOf,
  shownWritten,
  storedDateOf,
  type StatusCalendar,
} from "../timeline/era-calendar";
import type { RecordSnapshot, Table, TableRows } from "./record-snapshot";

/*
 * What authors wrote as dates ("1182/m11"), as the history keeps it. Every
 * written date has a column of its own next to the date it explains, and it
 * counts only while the two agree (see dateMoment in timeline/era-calendar.ts).
 */

type Row = Record<string, unknown>;

/** The columns of one date of a row. */
export interface DateColumns {
  /** The date's label, or its ISO date in a standard calendar. */
  date: string | null;
  /** Its number on a custom timeline. */
  value: string;
  written: string;
}

const dated = (date: string): DateColumns => ({
  date,
  value: `${date}Value`,
  written: `${date}Written`,
});

/** Every date with a written form. An era's bounds have a number alone. */
export const WRITTEN_DATES: Partial<Record<Table, readonly DateColumns[]>> = {
  project: [
    {
      date: "publicUntilDate",
      value: "publicUntilValue",
      written: "publicUntilWritten",
    },
    {
      date: "playersNowDate",
      value: "playersNowValue",
      written: "playersNowWritten",
    },
  ],
  era: [
    { date: null, value: "startDate", written: "startWritten" },
    { date: null, value: "endDate", written: "endWritten" },
  ],
  timelineEvent: [dated("date"), dated("endDate")],
  entityName: [dated("startDate"), dated("endDate")],
  relationship: [dated("startDate"), dated("endDate")],
  entityStatus: [dated("date")],
  mapRegionShape: [dated("startDate")],
  knowledgeGrant: [dated("fromDate")],
};

/** The rows with a change to each date, which `change` returns. */
function withDates(
  rows: TableRows,
  change: (row: Row, columns: DateColumns) => Row,
): TableRows {
  const out: TableRows = { ...rows };
  for (const [name, dates] of Object.entries(WRITTEN_DATES)) {
    const table = name as Table;
    out[table] = rows[table]?.map((row) =>
      dates.reduce(
        (changed, columns) => ({ ...changed, ...change(row, columns) }),
        row,
      ),
    );
    if (!out[table]) delete out[table];
  }
  return out;
}

/** The rows with a change to each written date, which `change` returns. */
function withWrittenDates(
  rows: TableRows,
  change: (row: Row, columns: DateColumns, written: string) => Row,
): TableRows {
  return withDates(rows, (row, columns) => {
    const written = row[columns.written];
    return typeof written === "string" ? change(row, columns, written) : {};
  });
}

/** Whether these rows can hold a date that fitDates places. */
export function holdDates(rows: TableRows): boolean {
  return Object.keys(WRITTEN_DATES).some(
    (table) => (rows[table as Table]?.length ?? 0) > 0,
  );
}

/** Every written date in these rows. */
export function writtenDatesIn(...groups: TableRows[]): Set<string> {
  const texts = new Set<string>();
  for (const rows of groups) {
    withWrittenDates(rows, (_row, _columns, written) => {
      texts.add(written);
      return {};
    });
  }
  return texts;
}

/**
 * Rows without the written dates that no longer count, so that a restore can
 * rely on each one it finds.
 */
export function withCountingDates(
  rows: TableRows,
  calendar: StatusCalendar,
): TableRows {
  return withWrittenDates(rows, (row, { date, value, written }, text) => {
    const counts =
      date === null
        ? eraBoundMoment(Number(row[value]), text, calendar).written !== null
        : shownWritten(
            {
              date: (row[date] as string | null) ?? null,
              dateValue: (row[value] as number | null) ?? null,
              dateWritten: text,
            },
            calendar,
          ) !== null;
    return counts ? {} : { [written]: null };
  });
}

/**
 * Rows from the history as today's calendar places them. The calendar can
 * have changed since they were recorded, for example by a day added to a
 * month, and a written date then has another number. One that names a month
 * the calendar no longer has keeps the number it had. The world can also have
 * switched between the standard calendar and one of its own. A date written in
 * the other one is then the same day in this one: an own calendar starts as a
 * copy of the standard one, with its months called "m1" to "m12".
 */
export function fitDates(rows: TableRows, calendar: StatusCalendar): TableRows {
  const { mode, months } = calendar;
  if (mode === "custom" && !months) return rows;
  return withDates(rows, (row, columns) => {
    const { date, value, written } = columns;
    const text = row[written];
    let read: WrittenDate | null;
    if (typeof text === "string") {
      if (!months && readIso(text)) return {};
      read = readWritten(months ?? STANDARD_CALENDAR, text);
      if (!read) return { [written]: null };
    } else {
      read = months && isoDateIn(row, columns, months);
      if (!read) return {};
    }
    if (date === null) {
      const bound = eraBoundOf(read, calendar);
      return { [value]: bound.position, [written]: bound.written };
    }
    const stored = storedDateOf(read, calendar);
    // An event can have an end without a label on a custom timeline, which a
    // change of the calendar leaves without one too (see changedDate).
    const hasNoLabel = row[date] === null && mode === "custom";
    return {
      [date]: hasNoLabel ? null : stored.date,
      [value]: stored.dateValue,
      [written]: stored.dateWritten,
    };
  });
}

/** A date without a number that a standard calendar wrote, in the months of the world. */
function isoDateIn(
  row: Row,
  { date, value }: DateColumns,
  months: WorldCalendar,
): WrittenDate | null {
  const text = date === null ? null : row[date];
  if (typeof text !== "string" || row[value] != null) return null;
  const day = readIso(text);
  // A year or a month alone is the label of an event without a place.
  return day?.precision === "day"
    ? readWritten(months, writtenText(day))
    : null;
}

/**
 * Leaves out the calendar and the written dates that an undo doesn't need,
 * because an older release has no such columns and can't write a row that
 * names them: a calendar the change kept, and dates that aren't written
 * before or after it.
 */
export function withoutUnneededDates(
  snapshot: RecordSnapshot,
  after: RecordSnapshot | null,
): RecordSnapshot {
  const trimmed = (tables: TableRows, now?: TableRows): TableRows => {
    const out: TableRows = { ...tables };
    for (const [name, dates] of Object.entries(WRITTEN_DATES)) {
      const table = name as Table;
      if (!tables[table]) continue;
      const nowById = new Map(now?.[table]?.map((row) => [row.id, row]));
      out[table] = tables[table].map((row) => {
        // A row the change removed is written again whole, and a column left
        // out is then empty.
        const current = nowById.get(row.id);
        const isUnneeded = (column: string, value: unknown) =>
          column === "timelineCalendar"
            ? !current ||
              JSON.stringify(value) === JSON.stringify(current[column])
            : value === null &&
              (current?.[column] ?? null) === null &&
              dates.some(({ written }) => written === column);
        return Object.fromEntries(
          Object.entries(row).filter(
            ([column, value]) => !isUnneeded(column, value),
          ),
        );
      });
    }
    return out;
  };
  return {
    ...snapshot,
    rows: trimmed(snapshot.rows, after?.rows),
    cascade: trimmed(snapshot.cascade),
  };
}

/** The columns that withoutUnneededDates leaves out of a deleted row. */
export function emptyDates(): TableRows {
  return Object.fromEntries(
    Object.entries(WRITTEN_DATES).map(([table, dates]) => [
      table,
      [
        {
          ...(table === "project" && { timelineCalendar: null }),
          ...Object.fromEntries(dates.map(({ written }) => [written, null])),
        },
      ],
    ]),
  );
}

/**
 * The rows that an update removed, with their dates that weren't written:
 * withoutUnneededDates leaves these out of what the undo writes back.
 */
export function emptyDatesOfRemoved(
  before: TableRows,
  after: TableRows,
): TableRows {
  const out: TableRows = {};
  for (const [name, dates] of Object.entries(WRITTEN_DATES)) {
    const table = name as Table;
    const kept = new Set(after[table]?.map((row) => row.id));
    const removed = (before[table] ?? []).flatMap((row) => {
      const empty = dates.filter(({ written }) => row[written] === null);
      return kept.has(row.id) || !empty.length
        ? []
        : [
            {
              id: row.id,
              ...Object.fromEntries(empty.map((d) => [d.written, null])),
            },
          ];
    });
    if (removed.length) out[table] = removed;
  }
  return out;
}

/** A written date in words, such as "Frostfall 1182" or "March 2040". */
export function writtenDateLabel(
  text: string,
  { months, mode, labels }: StatusCalendar,
): string {
  if (mode === "standard") {
    const read = readIso(text);
    return read ? writtenLabel(STANDARD_CALENDAR, read, NO_YEAR_LABELS) : text;
  }
  const read = months && readWritten(months, text);
  return read ? writtenLabel(months, read, labels) : text;
}

const NO_YEAR_LABELS = {
  prefix: null,
  suffix: null,
  beforeZeroPrefix: null,
  beforeZeroSuffix: null,
  zeroSide: "after",
} as const;

/** Where a history view keeps the words of the written dates it holds. */
export const DATE_LABELS = "dateLabels";

const DATED_MODELS: Partial<Record<string, Table>> = {
  Project: "project",
  Era: "era",
  TimelineEvent: "timelineEvent",
};

/**
 * A history view with each written date in words in place of the columns that
 * place it, so that a change from a plain date to a written one reads as one
 * change of the date.
 */
export function withDatesInWords(model: string, view: Row | null): Row | null {
  const table = DATED_MODELS[model];
  const dates = table && WRITTEN_DATES[table];
  if (!view || !dates) return view;
  const labels = view[DATE_LABELS] as Record<string, string> | undefined;
  const out: Row = { ...view };
  delete out[DATE_LABELS];
  for (const { date, value, written } of dates) {
    const text = out[written];
    delete out[written];
    if (typeof text !== "string") continue;
    const shown = date !== null && out[date] != null ? date : value;
    out[shown] = labels?.[text] ?? text;
  }
  return out;
}
