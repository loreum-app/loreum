import {
  isCalendarYear,
  weekdayOf,
  yearLayout,
  type CalendarDay,
  type CalendarPart,
  type WorldCalendar,
} from "@loreum/references";

/*
 * How the month grid divides a year into pages: one for each month, with the
 * few days outside months beside it. A month can have thousands of days, so a
 * long one takes several pages.
 */

export const PAGE_DAYS = 100;
/** Days outside months up to this many are shown with the month before them. */
const LOOSE_DAYS = 10;

/** Days of one month, or of days outside months, from `from` to `to`. */
export interface PageBlock {
  part: CalendarPart;
  from: number;
  to: number;
  /** Days that the whole part has in this year. */
  days: number;
}

export interface MonthPage {
  year: number;
  /** Its place among the year's pages. */
  index: number;
  main: PageBlock;
  before: PageBlock[];
  after: PageBlock[];
}

export function pagesOfYear(months: WorldCalendar, year: number): MonthPage[] {
  const pages: MonthPage[] = [];
  let before: PageBlock[] = [];
  for (const { part, days } of yearLayout(months, year).parts) {
    if (days === 0) continue;
    if (part.kind === "outside" && days <= LOOSE_DAYS) {
      const block = { part, from: 1, to: days, days };
      (pages.at(-1)?.after ?? before).push(block);
      continue;
    }
    for (let from = 1; from <= days; from += PAGE_DAYS) {
      const to = Math.min(from + PAGE_DAYS - 1, days);
      const main = { part, from, to, days };
      pages.push({ year, index: pages.length, main, before, after: [] });
      before = [];
    }
  }
  return pages;
}

export function blocksOf(page: MonthPage): PageBlock[] {
  return [...page.before, page.main, ...page.after];
}

/** The page that shows a day, which its year must have. */
export function pageWith(months: WorldCalendar, day: CalendarDay): MonthPage {
  return pagesOfYear(months, day.year).find((page) =>
    blocksOf(page).some(
      ({ part, from, to }) =>
        part.id === day.partId && from <= day.day && day.day <= to,
    ),
  )!;
}

/** The page after or before one, or null at the end of the years with days. */
export function pageBeside(
  months: WorldCalendar,
  page: MonthPage,
  direction: 1 | -1,
): MonthPage | null {
  const beside = pagesOfYear(months, page.year)[page.index + direction];
  if (beside) return beside;
  const year = page.year + direction;
  if (!isCalendarYear(year)) return null;
  return pagesOfYear(months, year).at(direction === 1 ? 0 : -1)!;
}

/** The same month in another year, or that year's first page without it. */
export function pageInYear(
  months: WorldCalendar,
  page: MonthPage,
  year: number,
): MonthPage {
  const pages = pagesOfYear(months, year);
  const { part, from } = page.main;
  return (
    pages.find(
      (other) => other.main.part.id === part.id && other.main.from === from,
    ) ??
    pages.find((other) => other.main.part.id === part.id) ??
    pages[0]!
  );
}

export function daysOfBlock(year: number, block: PageBlock): CalendarDay[] {
  return Array.from({ length: block.to - block.from + 1 }, (_, index) => ({
    year,
    partId: block.part.id,
    day: block.from + index,
  }));
}

/** The columns of a month: its weekdays, or ten days when it has no week. */
export function columnsOf(months: WorldCalendar, block: PageBlock): number {
  return months.week && block.part.inWeek ? months.week.days.length : 10;
}

/** A month's days in rows, with nulls before the first weekday. */
export function rowsOf(
  months: WorldCalendar,
  year: number,
  block: PageBlock,
): (CalendarDay | null)[][] {
  const columns = columnsOf(months, block);
  const days = daysOfBlock(year, block);
  const first = weekdayOf(months, days[0]!) ?? 0;
  const cells = [...Array<null>(first).fill(null), ...days];
  const rows: (CalendarDay | null)[][] = [];
  for (let at = 0; at < cells.length; at += columns) {
    const row = cells.slice(at, at + columns);
    rows.push([...row, ...Array<null>(columns - row.length).fill(null)]);
  }
  return rows;
}
