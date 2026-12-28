import { beforeEach, describe, expect, it } from "vitest";
import {
  placeKind,
  readRecentPlaces,
  recentPlacesKey,
  rememberPlace,
} from "./recent-places";

const key = recentPlacesKey("world-1", "user-1", "OWNER");
const place = (name: string) => ({
  href: `/projects/reach/lore/${name}`,
  name,
  kind: "Lore",
});

beforeEach(() => localStorage.clear());

describe("recent places", () => {
  it("lists the last opened first, each address once, and at most eight", () => {
    for (const name of ["a", "b", "c", "d", "e", "f", "g", "h", "i", "c"]) {
      rememberPlace(key, place(name));
    }
    expect(readRecentPlaces(key).map(({ name }) => name)).toEqual([
      "c",
      "i",
      "h",
      "g",
      "f",
      "e",
      "d",
      "b",
    ]);
  });

  it("keeps the places of another role apart", () => {
    rememberPlace(key, place("The traitor"));
    expect(
      readRecentPlaces(recentPlacesKey("world-1", "user-1", "PLAYER")),
    ).toEqual([]);
  });

  it("ignores stored values that aren't pages of a world", () => {
    localStorage.setItem(
      key,
      JSON.stringify([
        { href: "javascript:alert(1)", name: "Bad", kind: "Lore" },
        null,
        place("Good"),
      ]),
    );
    expect(readRecentPlaces(key)).toEqual([place("Good")]);
    localStorage.setItem(key, "{broken");
    expect(readRecentPlaces(key)).toEqual([]);
  });
});

describe("what a page shows", () => {
  it.each([
    ["/projects/reach/entities/characters/mara", "Character"],
    ["/projects/reach/entities/spells/fog", "Spell"],
    ["/projects/reach/entities/items/bell", "Item"],
    ["/projects/reach/quests/conversations/ferry", "Conversation"],
    ["/projects/reach/storyboard/works/tide/scenes/s1", "Scene"],
    ["/projects/reach/entities/characters", null],
    ["/projects/reach/quests", null],
    ["/projects/other/lore/tides", null],
  ])("names %s", (pathname, kind) => {
    expect(
      placeKind("reach", pathname, [{ slug: "spells", name: "Spell" }]),
    ).toBe(kind);
  });
});
