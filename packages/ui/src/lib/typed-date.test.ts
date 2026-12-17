import { describe, expect, it } from "vitest";
import { formatTypedDate, parseTypedDate } from "./typed-date";

/** A parsed date as [year, month (1-12), day], or null. */
function parts(text: string): [number, number, number] | null {
  const date = parseTypedDate(text);
  return date
    ? [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    : null;
}

describe("parseTypedDate", () => {
  it.each([
    ["1492-03-02"],
    ["1492-3-2"],
    ["2 March 1492"],
    ["2 Mar 1492"],
    ["2 mar. 1492"],
    ["2nd March 1492"],
    ["March 2, 1492"],
    ["Mar 2 1492"],
    ["March 2nd, 1492"],
    ["  2   March   1492 "],
  ])("reads %j as 2 March 1492", (text) => {
    expect(parts(text)).toEqual([1492, 3, 2]);
  });

  it("returns local midnight of the day", () => {
    const date = parseTypedDate("2 March 1492");
    expect([date?.getHours(), date?.getMinutes(), date?.getSeconds()]).toEqual([
      0, 0, 0,
    ]);
  });

  it("keeps a two-digit year as written instead of moving it to the 1900s or 2000s", () => {
    expect(parts("2 March 92")).toEqual([92, 3, 2]);
    expect(parts("0092-03-02")).toEqual([92, 3, 2]);
  });

  it("reads years before 1000 and years after 9999", () => {
    expect(parts("14 July 789")).toEqual([789, 7, 14]);
    expect(parts("12000-01-05")).toEqual([12000, 1, 5]);
  });

  it("reads a signed year as a year before 1", () => {
    expect(parts("-0043-03-15")).toEqual([-43, 3, 15]);
    expect(parts("15 March -43")).toEqual([-43, 3, 15]);
  });

  it("accepts 29 February in a leap year only", () => {
    expect(parts("29 February 1492")).toEqual([1492, 2, 29]);
    expect(parseTypedDate("29 February 1493")).toBeNull();
  });

  it.each([
    ["31 February 1492"],
    ["1492-02-30"],
    ["31 April 1492"],
    ["1492-13-01"],
    ["1492-00-10"],
    ["0 March 1492"],
  ])("rejects %j, a day that does not exist", (text) => {
    expect(parseTypedDate(text)).toBeNull();
  });

  it.each([
    [""],
    ["   "],
    ["March 1492"],
    ["2 Ma 1492"],
    ["2 Brumaire 1492"],
    ["03/02/1492"],
    ["1492"],
    ["2 March 1492 at noon"],
  ])("rejects %j, which is not a full date in an accepted form", (text) => {
    expect(parseTypedDate(text)).toBeNull();
  });
});

describe("formatTypedDate", () => {
  it("writes a date as day, month name and year, which the parser reads back", () => {
    const date = parseTypedDate("1492-03-02")!;
    expect(formatTypedDate(date)).toBe("2 March 1492");
    expect(parseTypedDate(formatTypedDate(date))).toEqual(date);
  });

  it("writes an early year without padding or a century", () => {
    expect(formatTypedDate(parseTypedDate("0092-03-02")!)).toBe("2 March 92");
  });
});
