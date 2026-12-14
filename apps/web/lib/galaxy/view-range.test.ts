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
  const owner = { start: -40, end: 35 };

  it("opens at the owner's default when the reader hasn't chosen", () => {
    expect(openingMapRange(null, owner)).toEqual(owner);
  });

  it("opens at the reader's own range over the owner's default", () => {
    expect(openingMapRange({ start: -20, end: 4 }, owner)).toEqual({
      start: -20,
      end: 4,
    });
  });

  it("opens at the whole timeline when the reader chose Show all, whatever the default", () => {
    expect(openingMapRange("all", owner)).toBeNull();
  });

  it("opens at the whole timeline with neither a choice nor a default", () => {
    expect(openingMapRange(null, null)).toBeNull();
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
