import { describe, expect, it } from "vitest";
import type {
  ReferenceTarget,
  UnlinkedNamePlace,
  UnlinkedNamePlaces,
} from "@loreum/types";
import { inGroups, refusedAfter, withRecordsReadAgain } from "./places";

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

describe("the refused names after a change", () => {
  const record = (id: string) =>
    ({ model: "Entity", id, name: id }) as ReferenceTarget;
  const row = (id: string, never: boolean, places: number) => ({
    target: record(id),
    name: id,
    never,
    places,
  });
  const change = (
    id: string,
    by: "place" | "name",
    dismissed: boolean,
    places: number,
  ) => ({ dismissed, by, places, names: [{ target: record(id), name: id }] });

  it("adds a name in its place in the list, and counts more refused places of it", () => {
    const before = [row("Bram", true, 0), row("Will", false, 1)];
    const once = refusedAfter(before, change("Kael", "place", true, 2));
    expect(once).toEqual([
      row("Bram", true, 0),
      row("Kael", false, 2),
      row("Will", false, 1),
    ]);
    expect(refusedAfter(once, change("Kael", "name", true, 3))[1]).toEqual(
      row("Kael", true, 5),
    );
  });

  it("keeps a name while some of its places are refused, and drops it after the last", () => {
    const some = refusedAfter(
      [row("Kael", false, 3)],
      change("Kael", "place", false, 2),
    );
    expect(some).toEqual([row("Kael", false, 1)]);
    expect(refusedAfter(some, change("Kael", "place", false, 1))).toEqual([]);
  });

  it("drops a name that is allowed again, however many places it has", () => {
    expect(
      refusedAfter(
        [row("Kael", true, 250)],
        change("Kael", "name", false, 100),
      ),
    ).toEqual([]);
  });
});
