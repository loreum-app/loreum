import {
  readIso,
  readWritten,
  STANDARD_CALENDAR,
  writtenLabel,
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

/** The rows with a change to each written date, which `change` returns. */
function withWrittenDates(
  rows: TableRows,
  change: (row: Row, columns: DateColumns, written: string) => Row,
): TableRows {
  const out: TableRows = { ...rows };
  for (const [name, dates] of Object.entries(WRITTEN_DATES)) {
    const table = name as Table;
    out[table] = rows[table]?.map((row) =>
      dates.reduce((changed, columns) => {
        const written = row[columns.written];
        return typeof written === "string"
          ? { ...changed, ...change(row, columns, written) }
          : changed;
      }, row),
    );
    if (!out[table]) delete out[table];
  }
  return out;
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
 * the calendar no longer has keeps the number it had.
 */
export function fitDates(rows: TableRows, calendar: StatusCalendar): TableRows {
  const { months } = calendar;
  if (!months) return rows;
  return withWrittenDates(rows, (_row, { date, value, written }, text) => {
    const read = readWritten(months, text);
    if (!read) return { [written]: null };
    if (date === null) {
      const bound = eraBoundOf(read, calendar);
      return { [value]: bound.position, [written]: bound.written };
    }
    const stored = storedDateOf(read, calendar);
    return {
      [date]: stored.date,
      [value]: stored.dateValue,
      [written]: stored.dateWritten,
    };
  });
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
      // Only a record's own row is updated in place. The rows of its sets
      // are written again whole, and a column left out is then empty.
      const current = now?.[table]?.length === 1 ? now[table][0] : undefined;
      const isUnneeded = (column: string, value: unknown) =>
        column === "timelineCalendar"
          ? !current ||
            JSON.stringify(value) === JSON.stringify(current[column])
          : value === null &&
            (current?.[column] ?? null) === null &&
            dates.some(({ written }) => written === column);
      out[table] = tables[table].map((row) =>
        Object.fromEntries(
          Object.entries(row).filter(
            ([column, value]) => !isUnneeded(column, value),
          ),
        ),
      );
    }
    return out;
  };
  return {
    ...snapshot,
    rows: trimmed(snapshot.rows, after?.rows),
    cascade: trimmed(snapshot.cascade),
  };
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
