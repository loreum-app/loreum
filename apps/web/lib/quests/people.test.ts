import { describe, expect, it } from "vitest";
import type { Entity } from "@loreum/types";
import { charactersFirst, isCharacter, peopleTypeName } from "./people";

const record = (
  name: string,
  type: Entity["type"],
  itemType?: { name: string; actsAsCharacter: boolean },
) =>
  ({
    id: name,
    name,
    type,
    ...(itemType && {
      item: { itemType: { id: "t", slug: "t", ...itemType }, fields: {} },
    }),
  }) as Entity;

const droids = { name: "Droids", actsAsCharacter: true };
const guild = record("Guild", "ORGANIZATION");
const droid = record("K-7", "ITEM", droids);
const sword = record("Sword", "ITEM", {
  name: "Equipment",
  actsAsCharacter: false,
});
const mira = record("Mira", "CHARACTER");

describe("who counts as a character", () => {
  it("is every Character, and records of a type marked as characters", () => {
    expect([guild, droid, sword, mira].filter(isCharacter)).toEqual([
      droid,
      mira,
    ]);
  });

  it("lists Characters first and names the type of the rest", () => {
    expect(
      charactersFirst([guild, droid, mira]).map((e) => [
        e.name,
        peopleTypeName(e),
      ]),
    ).toEqual([
      ["Mira", undefined],
      ["K-7", "Droids"],
      ["Guild", "Organizations"],
    ]);
  });
});
