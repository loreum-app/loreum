import type { StoryGrid, StoryGridScene } from "@loreum/types";
import { describe, expect, it } from "vitest";
import {
  buildStoryGrid,
  changeBody,
  shownColumns,
  shownRows,
  withChange,
  type GridColumn,
} from "./story-grid";

const scene = (
  id: string,
  extra: Partial<StoryGridScene> = {},
): StoryGridScene => ({
  id,
  title: id,
  draftStatus: "outline",
  characters: [],
  plotlines: [],
  plotPoints: [],
  places: [],
  ...extra,
});
const cast = (...ids: string[]) =>
  ids.map((id) => ({ id, isPov: false, role: null }));
const named = (id: string) => ({ id, name: id.toUpperCase(), slug: id });
const character = (id: string) => ({
  ...named(id),
  type: "CHARACTER",
  itemTypeSlug: null,
});

/** Two chapters of three scenes, with a quest at the end of the first. */
const GRID: StoryGrid = {
  work: { id: "work", title: "Work", slug: "work", format: "GAME" },
  characters: ["ada", "bo", "cy"].map(character),
  plotlines: ["debt", "heist", "storm"].map(named),
  places: ["gate"].map(named),
  parts: [
    {
      id: "one",
      title: "One",
      sequenceNumber: 1,
      scenes: [
        scene("s1", {
          characters: [
            { id: "bo", isPov: true, role: "Guide" },
            ...cast("ada"),
          ],
          plotlines: ["heist", "debt"],
        }),
        scene("s2", { characters: cast("bo"), places: ["gate"] }),
        scene("s3", {
          draftStatus: "final",
          plotPoints: [{ plotlineId: "heist", title: "The vault opens" }],
        }),
      ],
      quests: [
        {
          id: "q1",
          name: "Fetch oil",
          slug: "fetch-oil",
          giverId: "cy",
          characters: ["cy", "bo"],
          places: ["gate"],
        },
      ],
    },
    {
      id: "two",
      title: "Two",
      sequenceNumber: 2,
      scenes: [scene("s4"), scene("s5", { characters: cast("ada") })],
      quests: [],
    },
  ],
};

const column = (columns: GridColumn[], id: string) =>
  columns.find((entry) => entry.id === id)!;
const marksOf = (axis: "characters" | "plotlines" | "places") =>
  buildStoryGrid(GRID, axis).rows.flatMap((row) =>
    row.kind === "part"
      ? []
      : [[row.id, Object.fromEntries(row.marks)] as const],
  );

describe("the marks of a story grid", () => {
  it("say who has the point of view, their role, and who gives a quest", () => {
    expect(marksOf("characters")).toEqual([
      [
        "s1",
        {
          bo: { kind: "pov", notes: ["Guide"] },
          ada: { kind: "in", notes: [] },
        },
      ],
      ["s2", { bo: { kind: "in", notes: [] } }],
      ["s3", {}],
      [
        "q1",
        { cy: { kind: "gives", notes: [] }, bo: { kind: "in", notes: [] } },
      ],
      ["s4", {}],
      ["s5", { ada: { kind: "in", notes: [] } }],
    ]);
  });

  it("tell the main plotline from the others, count a plot point alone, and leave quests out", () => {
    expect(marksOf("plotlines")).toEqual([
      [
        "s1",
        { heist: { kind: "main", notes: [] }, debt: { kind: "in", notes: [] } },
      ],
      ["s2", {}],
      ["s3", { heist: { kind: "point", notes: ["The vault opens"] } }],
      ["s4", {}],
      ["s5", {}],
    ]);
  });
});

describe("the columns of a story grid", () => {
  it("count appearances and absences, between them and after the last", () => {
    const { columns, total } = buildStoryGrid(GRID, "characters");

    expect(total).toBe(6);
    expect(column(columns, "ada")).toMatchObject({
      count: 2,
      first: 0,
      last: 5,
      absences: [{ from: 1, to: 4 }],
      longest: { from: 1, to: 4 },
    });
    // The rows before Cy's first appearance are no absence.
    expect(column(columns, "cy")).toMatchObject({
      count: 1,
      first: 3,
      last: 3,
      absences: [{ from: 4, to: 5 }],
      longest: { from: 4, to: 5 },
    });
  });

  it("include a plotline that no scene has", () => {
    const { columns } = buildStoryGrid(GRID, "plotlines");

    expect(column(columns, "storm")).toMatchObject({
      count: 0,
      first: null,
      last: null,
      absences: [],
      longest: null,
    });
  });

  it.each([
    ["first", ["heist", "debt", "storm"]],
    ["name", ["debt", "heist", "storm"]],
    ["count", ["heist", "debt", "storm"]],
    ["absence", ["debt", "heist", "storm"]],
  ] as const)("sort by %s", (sort, expected) => {
    const { columns } = buildStoryGrid(GRID, "plotlines");

    expect(
      shownColumns(columns, { find: "", show: "all", sort }).map((c) => c.id),
    ).toEqual(expected);
  });

  it.each([
    ["absent-5", []],
    ["once", ["cy"]],
    ["never", []],
  ] as const)("can be only those that match %s", (show, expected) => {
    const { columns } = buildStoryGrid(GRID, "characters");

    expect(
      shownColumns(columns, { find: "", show, sort: "first" }).map((c) => c.id),
    ).toEqual(expected);
  });

  it("have the name and address a record has now, not those it was remembered with", () => {
    const { columns } = buildStoryGrid(GRID, "characters", [
      { id: "ada", name: "Before", slug: "before" },
    ]);

    expect(column(columns, "ada")).toMatchObject(
      GRID.characters.find(({ id }) => id === "ada")!,
    );
  });

  it("are found by a part of their name, whatever its accents and case", () => {
    const { columns } = buildStoryGrid(
      { ...GRID, places: [{ id: "gate", name: "Château", slug: "gate" }] },
      "places",
    );

    expect(
      shownColumns(columns, { find: "chat", show: "all", sort: "first" }),
    ).toHaveLength(1);
  });
});

describe("the rows of a story grid", () => {
  const ids = (options: Partial<Parameters<typeof shownRows>[1]>) =>
    shownRows(buildStoryGrid(GRID, "characters").rows, {
      partId: null,
      status: null,
      collapsed: new Set(),
      ...options,
    }).map(({ id }) => id);

  it("keep a chapter's heading when it is collapsed", () => {
    expect(ids({ collapsed: new Set(["one"]) })).toEqual([
      "one",
      "two",
      "s4",
      "s5",
    ]);
  });

  it("can be one chapter", () => {
    expect(ids({ partId: "two" })).toEqual(["two", "s4", "s5"]);
  });

  it("leave out quests and empty chapters for a draft status", () => {
    expect(ids({ status: "final" })).toEqual(["one", "s3"]);
  });

  it("count a chapter's appearances for each column in its heading", () => {
    const [one] = buildStoryGrid(GRID, "characters").rows;

    expect(one).toMatchObject({ kind: "part", size: 4 });
    expect(one!.kind === "part" && Object.fromEntries(one!.counts)).toEqual({
      ada: 1,
      bo: 3,
      cy: 1,
    });
  });
});

describe("a change to a story grid", () => {
  it("adds a new character to the scene and to the columns", () => {
    const dee = character("dee");
    const change = {
      axis: "characters",
      sceneId: "s4",
      column: dee,
      add: true,
    } as const;

    const changed = withChange(GRID, change);

    expect(changed.parts[1]!.scenes[0]!.characters).toEqual(cast("dee"));
    expect(changed.characters).toContainEqual(dee);
    expect(changeBody(change)).toEqual({ addCharacterSlugs: ["dee"] });
  });

  it("removes a plotline but keeps the plot points linked to the scene", () => {
    const change = {
      axis: "plotlines",
      sceneId: "s1",
      column: named("heist"),
      add: false,
    } as const;

    const changed = withChange(GRID, change);

    expect(changed.parts[0]!.scenes[0]!.plotlines).toEqual(["debt"]);
    expect(changeBody(change)).toEqual({ removePlotlineSlugs: ["heist"] });
  });
});
