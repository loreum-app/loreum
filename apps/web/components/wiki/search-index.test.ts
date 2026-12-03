import { describe, expect, it } from "vitest";
import type { WikiSearchEntry } from "@loreum/types";
import { rankEntries } from "./search-index";

function character(
  title: string,
  otherNames: string[] = [],
  summary: string | null = null,
): WikiSearchEntry {
  return {
    kind: "entity",
    id: title,
    slug: title.toLowerCase().replace(/\s+/g, "-"),
    title,
    entityType: "CHARACTER",
    label: null,
    otherNames,
    summary,
    imageUrl: null,
    imageCrop: null,
  };
}

describe("rankEntries", () => {
  it("finds an entity by one of its other names", () => {
    const anakin = character("Anakin Skywalker", ["Darth Vader"]);
    const obiwan = character("Obi-Wan Kenobi");

    expect(rankEntries([anakin, obiwan], "vader")).toEqual([anakin]);
  });

  it("ranks an other-name match like a title match, above a summary match", () => {
    const anakin = character("Anakin Skywalker", ["Darth Vader"]);
    const luke = character("Luke Skywalker", [], "Son of Darth Vader.");

    expect(rankEntries([luke, anakin], "darth")).toEqual([anakin, luke]);
  });
});
