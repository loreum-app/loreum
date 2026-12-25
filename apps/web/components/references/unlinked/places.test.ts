import { describe, expect, it } from "vitest";
import type { UnlinkedNamePlace, UnlinkedNamePlaces } from "@loreum/types";
import { inGroups, withRecordsReadAgain } from "./places";

const lore = (id: string) => ({ model: "LoreArticle", id });
const place = (id: string, record: string) =>
  ({ id, source: lore(record) }) as unknown as UnlinkedNamePlace;
const counts = (total: number, dismissed = 0) => ({
  total,
  linkable: total,
  linkableFirsts: Math.min(total, 1),
  dismissed,
});

/** Two places in "a", one in "b", and seven in records past the list. */
const before: UnlinkedNamePlaces = {
  places: [place("a1", "a"), place("a2", "a"), place("b1", "b")],
  total: 10,
  records: 6,
  linkable: 9,
  linkableFirsts: 5,
  dismissed: 1,
  byRecord: [
    { ...lore("a"), ...counts(2) },
    { ...lore("b"), ...counts(1) },
  ],
};

describe("A list of places after some records were read again", () => {
  it("puts the record's places and counts in, and keeps the others", () => {
    expect(
      withRecordsReadAgain(before, [lore("a")], {
        ...before,
        places: [place("a3", "a")],
        byRecord: [{ ...lore("a"), ...counts(1, 1) }],
      }),
    ).toEqual({
      places: [place("a3", "a"), place("b1", "b")],
      total: 9,
      records: 6,
      linkable: 8,
      linkableFirsts: 5,
      dismissed: 2,
      byRecord: [
        { ...lore("b"), ...counts(1) },
        { ...lore("a"), ...counts(1, 1) },
      ],
    });
  });

  it("counts a record that has no places left as none, and takes it back in after an undo", () => {
    const gone = withRecordsReadAgain(before, [lore("b")], {
      ...before,
      places: [],
      byRecord: [],
    })!;
    expect(gone).toMatchObject({ total: 9, records: 5, linkable: 8 });

    expect(
      withRecordsReadAgain(gone, [lore("b")], {
        ...before,
        places: [place("b1", "b")],
        byRecord: [{ ...lore("b"), ...counts(1) }],
      }),
    ).toMatchObject({
      places: before.places,
      total: 10,
      records: 6,
      linkable: 9,
    });
  });

  it("isn't enough for a record that wasn't listed, or when the list runs out", () => {
    const none = { ...before, places: [], byRecord: [] };
    expect(withRecordsReadAgain(before, [lore("z")], none)).toBeNull();
    expect(
      withRecordsReadAgain(before, [lore("a"), lore("b")], none),
    ).toBeNull();
  });
});

it("groups places so that no group touches more than 20 records", () => {
  const places = Array.from({ length: 45 }, (_, i) =>
    place(`${i}`, `record ${i % 22}`),
  );

  const groups = inGroups(places, ({ source }) => source);

  expect(
    groups.map((group) => new Set(group.map(({ source }) => source.id)).size),
  ).toEqual([20, 2]);
  expect(groups.flat()).toHaveLength(45);
});
