import { beforeEach, describe, expect, it } from "vitest";
import {
  openingMapRange,
  readReaderMapRange,
  writeReaderMapRange,
} from "./view-range";

beforeEach(() => {
  window.localStorage.clear();
});

describe("map range", () => {
  const timeline = { start: -100, end: 100 };
  const owner = { start: -40, end: 35 };

  it("opens at the owner's default when the reader hasn't chosen", () => {
    expect(openingMapRange(null, owner, timeline)).toEqual(owner);
  });

  it("opens at the reader's own range over the owner's default", () => {
    expect(openingMapRange({ start: -20, end: 4 }, owner, timeline)).toEqual({
      start: -20,
      end: 4,
    });
  });

  it("opens at the whole timeline when the reader chose Show all, whatever the default", () => {
    expect(openingMapRange("all", owner, timeline)).toBeNull();
  });

  it("opens at the whole timeline with neither a choice nor a default", () => {
    expect(openingMapRange(null, null, timeline)).toBeNull();
  });

  it("fits a stored reader range to a timeline that has since shrunk", () => {
    expect(openingMapRange({ start: -150, end: 4 }, owner, timeline)).toEqual({
      start: -100,
      end: 4,
    });
  });

  it("opens at the whole timeline when the stored reader range misses it entirely", () => {
    expect(
      openingMapRange({ start: 200, end: 300 }, owner, timeline),
    ).toBeNull();
  });

  it("opens at the whole timeline when the owner's default lies outside it", () => {
    expect(
      openingMapRange(null, { start: -500, end: -300 }, timeline),
    ).toBeNull();
  });

  it("opens at the whole timeline in a world with no timeline", () => {
    expect(openingMapRange({ start: -20, end: 4 }, owner, null)).toBeNull();
  });

  it("keeps the reader's choice per world in this browser", () => {
    writeReaderMapRange("star-wars", { start: -20, end: 4 });
    writeReaderMapRange("dune", "all");

    expect([
      readReaderMapRange("star-wars"),
      readReaderMapRange("dune"),
      readReaderMapRange("lotr"),
    ]).toEqual([{ start: -20, end: 4 }, "all", null]);
  });

  it("ignores a stored choice that isn't a range", () => {
    window.localStorage.setItem(
      "loreum:map-range:star-wars",
      JSON.stringify({ start: 5, end: -5 }),
    );
    window.localStorage.setItem("loreum:map-range:dune", "{oops");

    expect([
      readReaderMapRange("star-wars"),
      readReaderMapRange("dune"),
    ]).toEqual([null, null]);
  });
});
