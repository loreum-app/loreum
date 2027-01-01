import { describe, expect, it } from "vitest";
import type { FamilyTie } from "@loreum/types";
import { buildFamilyGraph, type FamilyGraph } from "./graph";
import {
  CARD_WIDTH,
  closeBranch,
  initialBranches,
  layoutFamilyTree,
  openBranch,
  openNewRelatives,
  type OpenBranches,
  type TreeLayout,
} from "./layout";
import { familyOf, type TieLine } from "./test-family";

const everything = (graph: FamilyGraph): OpenBranches => ({
  up: new Set(graph.people.keys()),
  down: new Set(graph.people.keys()),
});

function layout(lines: TieLine[], focus: string, open?: OpenBranches) {
  const graph = buildFamilyGraph(familyOf(lines));
  return layoutFamilyTree(graph, focus, open ?? everything(graph));
}

/** Each row from the top, left to right; a repeat card is in brackets. */
function rows({ cards }: TreeLayout): string[] {
  const byRow = new Map<number, typeof cards>();
  for (const card of cards) {
    byRow.set(card.row, [...(byRow.get(card.row) ?? []), card]);
  }
  return [...byRow]
    .sort(([a], [b]) => a - b)
    .map(([, row]) =>
      row
        .sort((a, b) => a.x - b.x)
        .map(({ personId, repeat }) => (repeat ? `(${personId})` : personId))
        .join(" "),
    );
}

const linesOf = ({ lines }: TreeLayout) =>
  lines.map(({ kind, personIds }) => `${kind}: ${personIds.join(" ")}`).sort();

function expectSound(tree: TreeLayout) {
  const own = tree.cards.filter((card) => !card.repeat);
  expect(new Set(own.map((card) => card.personId)).size).toBe(own.length);
  for (const card of tree.cards) {
    if (card.repeat) {
      expect(own.map((one) => one.personId)).toContain(card.personId);
    }
  }
  const sorted = [...tree.cards].sort((a, b) => a.row - b.row || a.x - b.x);
  sorted.forEach((card, index) => {
    const next = sorted[index + 1];
    if (next?.row === card.row) {
      expect(next.x - card.x).toBeGreaterThan(CARD_WIDTH);
    }
  });
  const drawn = [...tree.lines.flatMap((line) => line.paths)].flatMap(
    ({ points }) => points.flat(),
  );
  expect(drawn.every(Number.isFinite)).toBe(true);
}

/** Stretches of two different lines that lie on top of each other. */
function sharedStretches(tree: TreeLayout, across: 0 | 1 = 1): string[] {
  const along = across === 1 ? 0 : 1;
  const stretches = tree.lines.flatMap((line) =>
    line.paths.flatMap(({ points }) =>
      points.slice(1).flatMap((to, index) => {
        const from = points[index]!;
        return from[across] === to[across] && from[along] !== to[along]
          ? [
              {
                key: line.key,
                at: to[across],
                start: Math.min(from[along], to[along]),
                end: Math.max(from[along], to[along]),
              },
            ]
          : [];
      }),
    ),
  );
  return stretches.flatMap((a, index) =>
    stretches
      .slice(index + 1)
      .filter(
        (b) =>
          a.key !== b.key &&
          a.at === b.at &&
          a.start < b.end &&
          b.start < a.end,
      )
      .map((b) => `${a.key} over ${b.key}`),
  );
}

describe("layoutFamilyTree", () => {
  it("puts parents above, siblings and partners on either side, and children below", () => {
    const tree = layout(
      [
        "Ada parent Cleo",
        "Bram parent Cleo",
        "Ada partner Bram",
        "Ada parent Dov",
        "Bram parent Dov",
        "Cleo parent Edda",
        "Finn parent Edda",
        "Cleo partner Finn",
      ],
      "cleo",
    );
    expect(rows(tree)).toEqual(["ada bram", "dov cleo finn", "edda"]);
    expect(linesOf(tree)).toEqual([
      "family: ada bram cleo dov",
      "family: cleo finn edda",
      "partner: ada bram",
      "partner: cleo finn",
    ]);
    expectSound(tree);
  });

  it("puts a partner on the side away from the siblings, so each family branches out on its own", () => {
    const tree = layout(
      [
        "Tessa parent Ilsa",
        "Tessa parent Songa",
        "Ilsa partner Drog",
        "Lass parent Drog",
        "Lass parent Wren",
        "Ilsa parent Bless",
        "Drog parent Bless",
      ],
      "ilsa",
    );
    expect(rows(tree)).toEqual(["tessa lass", "songa ilsa drog wren", "bless"]);
    // The stretches from side to side of the two families don't overlap.
    const reach = (parent: string) => {
      const xs = tree.lines
        .filter(
          ({ kind, personIds }) =>
            kind === "family" && personIds.includes(parent),
        )
        .flatMap(({ paths }) =>
          paths.flatMap(({ points }) => points.map(([x]) => x)),
        );
      return [Math.min(...xs), Math.max(...xs)] as const;
    };
    expect(reach("tessa")[1]).toBeLessThan(reach("lass")[0]);
  });

  it("puts the partners of the first and last child on the outside", () => {
    const tree = layout(
      [
        "Ada parent Cleo",
        "Ada parent Dov",
        "Cleo partner Hugo",
        "Dov partner Iris",
        "Gale parent Hugo",
        "Jon parent Iris",
      ],
      "ada",
    );
    expect(rows(tree)).toEqual(["gale ada jon", "hugo cleo dov iris"]);
  });

  it("keeps the ancestors of each parent on that parent's side", () => {
    const tree = layout(
      [
        "Ada parent Cleo",
        "Bram parent Cleo",
        "Ansel parent Ada",
        "Aune parent Ada",
        "Basil parent Bram",
        "Beata parent Bram",
        "Ansel parent Aldo",
        "Aune parent Aldo",
        "Basil parent Bodil",
      ],
      "cleo",
    );
    expect(rows(tree)).toEqual([
      "ansel aune basil beata",
      "aldo ada bram bodil",
      "cleo",
    ]);
    expectSound(tree);
  });

  it("draws several partners with the children of each", () => {
    const tree = layout(
      [
        "Ada partner Bram",
        "Ada partner Cleo",
        "Ada partner Dov",
        "Ada parent Edda",
        "Bram parent Edda",
        "Ada parent Finn",
        "Cleo parent Finn",
        "Ada parent Gerd",
      ],
      "ada",
    );
    expect(rows(tree)).toEqual(["cleo ada bram dov", "finn gerd edda"]);
    expect(linesOf(tree)).toEqual([
      "family: ada bram edda",
      "family: ada cleo finn",
      "family: ada gerd",
      "partner: ada bram",
      "partner: ada dov",
      "partner: cleo ada",
    ]);
    expect(sharedStretches(tree)).toEqual([]);
    expectSound(tree);
  });

  it("keeps a line to an adopted child off the line to the child below", () => {
    const tree = layout(
      [
        "Ada partner Bram",
        "Ada parent Edda",
        "Bram parent Edda",
        "Ada parent Finn",
        "Bram parent Finn",
        "Ada parent Gerd",
        "Bram parent Gerd",
        "Ada adoptive_parent Hugo",
        "Ada partner Cleo",
        "Ada parent Ivo",
        "Cleo parent Ivo",
      ],
      "ada",
    );
    expect(sharedStretches(tree, 0)).toEqual([]);
  });

  it("dashes adoption beside the birth family's solid line", () => {
    const tree = layout(
      ["Ada parent Cleo", "Bram adoptive_parent Cleo"],
      "cleo",
    );
    expect(rows(tree)).toEqual(["ada bram", "cleo"]);
    expect(
      tree.lines.map(({ personIds, paths }) => [
        personIds[0],
        [...new Set(paths.map((path) => path.style))],
      ]),
    ).toEqual([
      ["ada", ["solid"]],
      ["bram", ["dashed"]],
    ]);
  });

  it("dashes a marriage that ended", () => {
    const graph = buildFamilyGraph(
      familyOf(["Ada partner Bram", "Ada partner Cleo"], {
        ended: ["Ada partner Bram"],
      }),
    );
    const tree = layoutFamilyTree(graph, "ada", everything(graph));
    expect(
      tree.lines.map(({ personIds, paths }) => [
        personIds.find((id) => id !== "ada"),
        paths[0]!.style,
      ]),
    ).toEqual(
      expect.arrayContaining([
        ["bram", "dashed"],
        ["cleo", "solid"],
      ]),
    );
  });

  it("joins siblings without recorded parents by a dotted line", () => {
    const tree = layout(["Ada sibling Bram", "Bram sibling Cleo"], "bram");
    expect(rows(tree)).toEqual(["ada bram cleo"]);
    expect(tree.lines).toEqual([
      expect.objectContaining({
        kind: "siblings",
        personIds: ["ada", "bram", "cleo"],
      }),
    ]);
    expect(tree.lines[0]!.paths.every((path) => path.style === "dotted")).toBe(
      true,
    );
  });

  it("gives cousins who marry one card each", () => {
    const tree = layout(
      [
        "Ada parent Bram",
        "Ada parent Cleo",
        "Bram parent Dov",
        "Cleo parent Edda",
        "Dov partner Edda",
        "Dov parent Finn",
        "Edda parent Finn",
      ],
      "ada",
    );
    expect(rows(tree)).toEqual(["ada", "bram cleo", "dov edda", "finn"]);
    expect(linesOf(tree)).toContain("family: cleo edda");
    expectSound(tree);
  });

  it("marks the second card when someone marries into another generation", () => {
    const tree = layout(
      [
        "Ada parent Bram",
        "Ada parent Cleo",
        "Bram parent Dov",
        "Cleo partner Dov",
      ],
      "ada",
    );
    expect(rows(tree)).toEqual(["ada", "bram cleo (dov)", "dov (cleo)"]);
    expectSound(tree);
  });

  it("ends a loop at a repeat card", () => {
    const tree = layout(["Ada parent Bram", "Bram parent Ada"], "ada");
    expect(rows(tree)).toEqual(["(bram)", "ada", "bram", "(ada)"]);
    expectSound(tree);
  });

  it("starts with two generations each way and counts what is closed", () => {
    const lines: TieLine[] = [
      "Ada",
      "Bram",
      "Cleo",
      "Dov",
      "Edda",
      "Finn",
      "Gerd",
    ]
      .slice(1)
      .map((child, index): TieLine => {
        const parent = ["Ada", "Bram", "Cleo", "Dov", "Edda", "Finn"][index]!;
        return `${parent} parent ${child}`;
      });
    const graph = buildFamilyGraph(
      familyOf([...lines, "Bram parent Hild", "Finn partner Ivo"]),
    );
    const open = initialBranches(graph, "dov");
    const tree = layoutFamilyTree(graph, "dov", open);
    expect(rows(tree)).toEqual(["bram", "cleo", "dov", "edda", "finn"]);
    const hidden = (one: TreeLayout) =>
      one.cards
        .filter((card) => card.hiddenAbove + card.hiddenBelow > 0)
        .map((card) => [card.personId, card.hiddenAbove, card.hiddenBelow]);
    expect(hidden(tree)).toEqual(
      expect.arrayContaining([
        ["bram", 1, 1],
        ["finn", 0, 2],
      ]),
    );
    expect(hidden(tree)).toHaveLength(2);

    const more = openBranch(openBranch(open, "bram", "up"), "finn", "down");
    expect(rows(layoutFamilyTree(graph, "dov", more))).toEqual([
      "ada",
      "bram",
      "cleo",
      "dov",
      "edda",
      "finn ivo",
      "gerd",
    ]);
  });

  it("draws a child added to a parent who joined the tree after it opened", () => {
    const grow = (from: TieLine[], to: TieLine[], open: OpenBranches) =>
      openNewRelatives(
        buildFamilyGraph(familyOf(from)),
        buildFamilyGraph(familyOf(to)),
        open,
      );
    const couple: TieLine[] = ["Ilsa partner Drog"];
    const withTessa: TieLine[] = [...couple, "Tessa parent Ilsa"];
    const withSonga: TieLine[] = [...withTessa, "Tessa parent Songa"];
    const withBless: TieLine[] = [...withSonga, "Songa parent Bless"];
    let open = initialBranches(buildFamilyGraph(familyOf(couple)), "ilsa");
    open = grow(couple, withTessa, open);
    open = grow(withTessa, withSonga, open);
    open = grow(withSonga, withBless, open);

    const tree = layout(withBless, "ilsa", open);
    expect(tree.cards.map(({ personId }) => personId).sort()).toEqual([
      "bless",
      "drog",
      "ilsa",
      "songa",
      "tessa",
    ]);
    expect(
      tree.cards.filter((card) => card.hiddenAbove + card.hiddenBelow > 0),
    ).toEqual([]);
  });

  it("keeps a branch closed when nobody is added to it", () => {
    const graph = (lines: TieLine[]) => buildFamilyGraph(familyOf(lines));
    const before = graph(["Ada parent Cleo", "Cleo parent Dov"]);
    const after = graph([
      "Ada parent Cleo",
      "Cleo parent Dov",
      "Ada partner Bram",
    ]);
    const closed = closeBranch(
      before,
      initialBranches(before, "ada"),
      "cleo",
      "down",
    );
    expect(openNewRelatives(before, after, closed).down.has("cleo")).toBe(
      false,
    );
  });

  it("closes the children of a couple from either parent's card", () => {
    const graph = buildFamilyGraph(
      familyOf(["Ada parent Cleo", "Bram parent Cleo", "Ada partner Bram"]),
    );
    const closed = closeBranch(graph, everything(graph), "ada", "down");
    expect(rows(layoutFamilyTree(graph, "ada", closed))).toEqual(["ada"]);
    expect([...closed.down]).toEqual(["cleo"]);
  });

  it("opens the parents of someone who married in", () => {
    const tree = layout(
      [
        "Ada parent Bram",
        "Bram partner Cleo",
        "Bram parent Dov",
        "Cleo parent Dov",
        "Edda parent Cleo",
        "Edda parent Finn",
      ],
      "ada",
    );
    expect(rows(tree)).toEqual(["ada edda", "bram cleo finn", "dov"]);
    expectSound(tree);
  });

  it("stays sound for tangled families", () => {
    // A fixed sequence, so a failure can be repeated.
    let seed = 7;
    const random = (below: number) => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return Math.floor((seed / 2_147_483_648) * below);
    };
    const families: FamilyTie["family"][] = [
      "parent",
      "parent",
      "parent",
      "adoptive_parent",
      "step_child",
      "partner",
      "sibling",
    ];
    for (let round = 0; round < 60; round += 1) {
      const size = 4 + random(30);
      const lines = Array.from({ length: size * 2 }, (): TieLine => {
        const family = families[random(families.length)]!;
        return `P${random(size)} ${family} P${random(size)}`;
      });
      const graph = buildFamilyGraph(familyOf(lines));
      const focus = graph.sorted[random(graph.people.size)]!.id;
      const tree = layoutFamilyTree(graph, focus, everything(graph));
      expectSound(tree);
      expect(sharedStretches(tree)).toEqual([]);
      expect(sharedStretches(tree, 0)).toEqual([]);
      expect(
        tree.cards.filter((card) => card.hiddenAbove + card.hiddenBelow > 0),
      ).toEqual([]);
    }
  });

  it("lays out a house of a thousand people, and a line of a thousand generations", () => {
    const house = Array.from(
      { length: 999 },
      (_, index): TieLine => `P${Math.floor(index / 3)} parent P${index + 1}`,
    );
    const line = Array.from(
      { length: 999 },
      (_, index): TieLine => `P${index} parent P${index + 1}`,
    );
    for (const lines of [house, line]) {
      const tree = layout(lines, "p0");
      expect(tree.cards).toHaveLength(1000);
      expectSound(tree);
    }
  });
});
