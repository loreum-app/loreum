import { describe, expect, it } from "vitest";
import { mergeEdits, withValueAt } from "./merge-edits";

describe("a form that is one text with secret sections", () => {
  it("has one conflict for the whole text", () => {
    const text = (words: string, body: string) => ({
      text: words,
      opened: "",
      sections: [{ id: "s", body, grantCount: 0 }],
    });
    const mine = text("The tide turns.", "Kael lied.");
    const theirs = text("The tide waits.", "Kael fled.");

    expect(
      mergeEdits(text("The tide.", "Kael."), mine, theirs).conflicts,
    ).toEqual([{ path: [], mine, theirs }]);
  });
});

describe("mergeEdits", () => {
  const opened = { name: "Kael", summary: "A sailor.", secret: false };

  it("keeps the other person's change of a field that was left alone", () => {
    const mine = { ...opened, summary: "A captain." };
    const stored = { ...opened, name: "Kael the Red" };

    expect(mergeEdits(opened, mine, stored)).toEqual({
      merged: { name: "Kael the Red", summary: "A captain.", secret: false },
      base: stored,
      conflicts: [],
    });
  });

  it("asks about a field both changed, and finds the same again from the new base", () => {
    const mine = { ...opened, summary: "A captain.", secret: true };
    const stored = { name: "Kai", summary: "A smith.", secret: false };
    const conflicts = [
      { path: ["summary"], mine: "A captain.", theirs: "A smith." },
    ];

    const first = mergeEdits(opened, mine, stored);
    expect(first).toEqual({
      merged: { name: "Kai", summary: "A captain.", secret: true },
      base: { name: "Kai", summary: "A sailor.", secret: false },
      conflicts,
    });
    expect(mergeEdits(first.base, first.merged, stored).conflicts).toEqual(
      conflicts,
    );
  });

  it("has nothing to ask when both made the same change", () => {
    const same = { ...opened, summary: "A smith." };

    expect(mergeEdits(opened, same, same)).toEqual({
      merged: same,
      base: same,
      conflicts: [],
    });
  });

  it("merges custom fields one by one, and each value as a whole", () => {
    const values = (fields: object) => ({ itemTypeId: "ship", fields });
    const start = { length: { amount: 5, unit: "m" }, crew: 3 };

    const result = mergeEdits(
      values(start),
      values({ ...start, length: { amount: 6, unit: "m" }, sails: 2 }),
      values({ length: { amount: 5, unit: "ft" }, crew: 4 }),
      ["fields"],
    );

    expect(result.merged).toEqual(
      values({ length: { amount: 6, unit: "m" }, crew: 4, sails: 2 }),
    );
    expect(result.conflicts).toEqual([
      {
        path: ["fields", "length"],
        mine: { amount: 6, unit: "m" },
        theirs: { amount: 5, unit: "ft" },
      },
    ]);
  });

  it("takes what each person added to and removed from a list of tags", () => {
    expect(
      mergeEdits(
        ["crew", "harbor"],
        ["harbor", "ghosts"],
        ["crew", "harbor", "storm"],
      ),
    ).toEqual({
      merged: ["harbor", "storm", "ghosts"],
      base: ["crew", "harbor", "storm"],
      conflicts: [],
    });
  });

  it("keeps the order that one person gave a list whose first word counts", () => {
    expect(
      mergeEdits(
        ["harbor", "lighthouse"],
        ["lighthouse", "harbor"],
        ["harbor", "lighthouse", "reef"],
      ),
    ).toEqual({
      merged: ["lighthouse", "harbor", "reef"],
      base: ["harbor", "lighthouse", "reef"],
      conflicts: [],
    });
  });

  it("asks about a list that both reordered", () => {
    const mine = ["b", "a", "c"];
    const theirs = ["a", "c", "b"];

    expect(mergeEdits(["a", "b", "c"], mine, theirs).conflicts).toEqual([
      { path: [], mine, theirs },
    ]);
  });

  it("merges rows by their id, and asks about one that both changed", () => {
    const row = (rowId: string, name: string) => ({ rowId, name });

    const result = mergeEdits(
      [row("1", "The Red"), row("2", "Captain"), row("3", "Heir")],
      [row("1", "The Crimson"), row("2", "Captain"), row("new-1", "Kai")],
      [row("1", "The Scarlet"), row("2", "Skipper"), row("3", "Heir")],
    );

    expect(result).toEqual({
      merged: [
        row("1", "The Crimson"),
        row("2", "Skipper"),
        row("new-1", "Kai"),
      ],
      base: [row("1", "The Red"), row("2", "Skipper"), row("3", "Heir")],
      conflicts: [
        {
          path: ["1"],
          mine: row("1", "The Crimson"),
          theirs: row("1", "The Scarlet"),
        },
      ],
    });
  });

  it("asks about a row that one changed and the other removed", () => {
    const row = (name: string) => ({ rowId: "1", name });

    expect(
      mergeEdits([row("The Red")], [row("The Crimson")], []).conflicts,
    ).toEqual([{ path: ["1"], mine: row("The Crimson"), theirs: undefined }]);
  });

  it("treats a text form's value as one", () => {
    expect(mergeEdits("A sailor.", "A captain.", "A smith.").conflicts).toEqual(
      [{ path: [], mine: "A captain.", theirs: "A smith." }],
    );
  });
});

describe("withValueAt", () => {
  it("replaces a value and keeps the order of the others", () => {
    const values = { name: "Kael", fields: { crew: 3, sails: 2 } };

    expect(JSON.stringify(withValueAt(values, ["fields", "crew"], 4))).toBe(
      '{"name":"Kael","fields":{"crew":4,"sails":2}}',
    );
  });

  it("removes a row or a key that the other person removed", () => {
    expect(
      withValueAt([{ rowId: "1" }, { rowId: "2" }], ["1"], undefined),
    ).toEqual([{ rowId: "2" }]);
    expect(withValueAt({ crew: 3, sails: 2 }, ["crew"], undefined)).toEqual({
      sails: 2,
    });
  });

  it("brings back a row that this person removed", () => {
    expect(withValueAt([{ rowId: "2" }], ["1"], { rowId: "1" })).toEqual([
      { rowId: "2" },
      { rowId: "1" },
    ]);
  });
});
