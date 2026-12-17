/*
 * Reads and writes dates as people type them into a date field.
 *
 * Years are always taken as written: "2 March 92" is the year 92, never 1992,
 * and "1492-3-2" is the year 1492. Worlds are dated in any century, so a
 * two-digit year has no safe century to guess. A leading minus sign gives a
 * year before 1 (ISO numbering, where 0 is 1 BC).
 *
 * The parser is written here rather than with date-fns `parse`, which reads
 * years through its era rules and cannot read a signed year.
 */

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const YEAR = String.raw`(-?\d{1,6})`;
const DAY = String.raw`(\d{1,2})(?:st|nd|rd|th)?`;
const MONTH = String.raw`([a-z]+)\.?`;

/** 1492-03-02 or 1492-3-2. */
const ISO_FORM = new RegExp(String.raw`^${YEAR}-(\d{1,2})-(\d{1,2})$`);
/** 2 March 1492, 2 Mar 1492, 2nd March, 1492. */
const DAY_MONTH_YEAR = new RegExp(
  String.raw`^${DAY}\s+${MONTH},?\s+${YEAR}$`,
  "i",
);
/** March 2, 1492, Mar 2 1492, March 2nd, 1492. */
const MONTH_DAY_YEAR = new RegExp(
  String.raw`^${MONTH}\s+${DAY},?\s+${YEAR}$`,
  "i",
);

/**
 * The month a name stands for, as a 0-based index. Takes a full English month
 * name or any prefix of at least three letters ("Mar", "Sept").
 */
function monthIndex(name: string): number | null {
  const lower = name.toLowerCase();
  if (lower.length < 3) return null;
  const index = MONTHS.findIndex((month) =>
    month.toLowerCase().startsWith(lower),
  );
  return index === -1 ? null : index;
}

/** Local midnight of a day, or null when the month has no such day. */
function calendarDay(year: number, month: number, day: number): Date | null {
  if (month < 0 || month > 11 || day < 1) return null;
  const date = new Date(0);
  // setFullYear, unlike the Date constructor, keeps years 0 to 99 as written.
  date.setFullYear(year, month, day);
  date.setHours(0, 0, 0, 0);
  // A day past the month's end rolls into the next month, so 31 February
  // comes back as a March date.
  if (date.getMonth() !== month || date.getDate() !== day) return null;
  return date;
}

/**
 * The day typed text names, as local midnight, or null when the text is not a
 * date in one of the accepted forms or names a day that does not exist.
 */
export function parseTypedDate(text: string): Date | null {
  const input = text.trim().replace(/\s+/g, " ");

  const iso = ISO_FORM.exec(input);
  if (iso) {
    return calendarDay(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
  }

  const dayFirst = DAY_MONTH_YEAR.exec(input);
  if (dayFirst) {
    const month = monthIndex(dayFirst[2]!);
    return month === null
      ? null
      : calendarDay(Number(dayFirst[3]), month, Number(dayFirst[1]));
  }

  const monthFirst = MONTH_DAY_YEAR.exec(input);
  if (monthFirst) {
    const month = monthIndex(monthFirst[1]!);
    return month === null
      ? null
      : calendarDay(Number(monthFirst[3]), month, Number(monthFirst[2]));
  }

  return null;
}

/** A date as the field shows it, "2 March 1492", which parseTypedDate reads back. */
export function formatTypedDate(date: Date): string {
  return `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}
