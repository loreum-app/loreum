import { describe, expect, it } from "vitest";
import {
  buildFamilyGraph,
  childrenOf,
  defaultPerson,
  relativesOf,
  siblingLinks,
} from "./graph";
import { familyOf, type TieLine } from "./test-family";

const graphOf = (...lines: TieLine[]) => buildFamilyGraph(familyOf(lines));
const kinds = (graph: ReturnType<typeof graphOf>, id: string) =>
  siblingLinks(graph, id).map((link) => `${link.id} ${link.kind}`);

describe("buildFamilyGraph", () => {
  it("reads a parent from either side of the relationship and counts them once", () => {
    const graph = graphOf(
      "Ada parent Cleo",
      "Cleo child Ada",
      "Cleo step_child Ada",
    );
    expect(
      graph.parentsOf
        .get("cleo")!
        .map(({ parentId, kind }) => [parentId, kind]),
    ).toEqual([["ada", "birth"]]);
  });

  it("keeps birth and adoptive parents in separate families", () => {
    const graph = graphOf(
      "Ada parent Cleo",
      "Bram parent Cleo",
      "Dov adoptive_parent Cleo",
      "Edda adoptive_parent Cleo",
    );
    expect(
      graph.familiesAsChild.get("cleo")!.map((family) => family.parents),
    ).toEqual([
      ["ada", "bram"],
      ["dov", "edda"],
    ]);
  });

  it("puts two stepparents together only when they are partners", () => {
    const lines: TieLine[] = ["Ada step_parent Cleo", "Bram step_parent Cleo"];
    const parents = (graph: ReturnType<typeof graphOf>) =>
      graph.familiesAsChild.get("cleo")!.map((family) => family.parents);
    expect(parents(graphOf(...lines))).toEqual([["ada"], ["bram"]]);
    expect(parents(graphOf(...lines, "Ada partner Bram"))).toEqual([
      ["ada", "bram"],
    ]);
  });

  it("calls a partnership ended only when every period of it has", () => {
    const lines: TieLine[] = ["Ada partner Bram", "Bram partner Ada"];
    const ended = (over: TieLine[]) =>
      buildFamilyGraph(familyOf(lines, { ended: over })).partnersOf.get(
        "ada",
      )![0]!.ended;
    expect([ended([lines[0]!]), ended(lines)]).toEqual([false, true]);
  });

  it("lists children from the oldest, with unknown births last", () => {
    const graph = buildFamilyGraph(
      familyOf(["Ada parent Cleo", "Ada parent Bram", "Ada parent Dov"], {
        born: { Cleo: 1230, Dov: 1220 },
      }),
    );
    expect(childrenOf(graph, "ada")).toEqual(["dov", "cleo", "bram"]);
  });
});

describe("siblingLinks", () => {
  it("says half-sibling only when each has a birth parent the other lacks", () => {
    const graph = graphOf(
      "Ada parent Cleo",
      "Bram parent Cleo",
      "Ada parent Dov",
      "Edric parent Dov",
      "Ada parent Finn",
    );
    expect(kinds(graph, "cleo")).toEqual(["dov half", "finn sibling"]);
  });

  it("names adoptive and step ties, and siblings recorded without parents", () => {
    const graph = graphOf(
      "Ada parent Cleo",
      "Ada adoptive_parent Bram",
      "Ada step_parent Dov",
      "Cleo sibling Edda",
    );
    expect(kinds(graph, "cleo")).toEqual([
      "bram adoptive",
      "dov step",
      "edda sibling",
    ]);
  });
});

/** `count` people whose names sort in the order of their numbers. */
const crowd = (count: number, prefix = "P") =>
  Array.from(
    { length: count },
    (_, index) => `${prefix}${String(index).padStart(5, "0")}`,
  );

describe("a family of thousands", () => {
  it("lists each child's first siblings without going through the others", () => {
    const children = crowd(4999);
    const graph = graphOf(
      ...children.flatMap((child): TieLine[] => [
        `Ada parent ${child}`,
        `Bram parent ${child}`,
      ]),
    );
    const ids = children.map((child) => child.toLowerCase());

    // Going through all of them for each child takes far longer than a test
    // may run.
    expect(
      ids.map((id) => siblingLinks(graph, id, 2).map((link) => link.id)),
    ).toEqual(
      ids.map((id) => ids.filter((_, i) => i < 3 && ids[i] !== id).slice(0, 2)),
    );
    expect(new Set(ids.map((id) => graph.siblingCounts.get(id)))).toEqual(
      new Set([4998]),
    );
  });

  it("finds who has the most descendants in a long line with many founders", () => {
    // Each generation marries someone without recorded parents.
    const line = crowd(2500, "L");
    const spouses = crowd(2500, "S");
    const graph = graphOf(
      ...line
        .slice(1)
        .flatMap((child, index): TieLine[] => [
          `${line[index]!} parent ${child}`,
          `${spouses[index]!} parent ${child}`,
        ]),
    );
    expect(defaultPerson(graph)).toBe("l00000");
  });
});

describe("siblingCounts", () => {
  it("counts a sibling through two parents, or a parent and a relationship, once", () => {
    const graph = graphOf(
      "Ada parent Cleo",
      "Bram parent Cleo",
      "Ada parent Dov",
      "Bram parent Dov",
      "Bram parent Edda",
      "Cleo sibling Dov",
      "Cleo sibling Finn",
    );
    expect(
      ["cleo", "dov", "edda", "finn", "ada"].map((id) => [
        id,
        graph.siblingCounts.get(id) ?? 0,
        siblingLinks(graph, id).length,
      ]),
    ).toEqual([
      ["cleo", 3, 3],
      ["dov", 2, 2],
      ["edda", 2, 2],
      ["finn", 1, 1],
      ["ada", 0, 0],
    ]);
  });
});

describe("relativesOf", () => {
  it("reaches everyone connected through a loop, and no one else", () => {
    const graph = graphOf(
      "Ada parent Bram",
      "Bram parent Cleo",
      "Cleo parent Ada",
      "Dov partner Edda",
    );
    expect([...relativesOf(graph, "ada")].sort()).toEqual([
      "ada",
      "bram",
      "cleo",
    ]);
  });
});

describe("defaultPerson", () => {
  it("starts from whoever has the most descendants", () => {
    expect(
      defaultPerson(
        graphOf("Ada parent Bram", "Cleo parent Dov", "Dov parent Edda"),
      ),
    ).toBe("cleo");
  });
  it("counts someone descended from a person in two ways once", () => {
    expect(
      defaultPerson(
        graphOf(
          "Ada parent Bram",
          "Ada parent Cleo",
          "Bram parent Dov",
          "Cleo parent Dov",
          "Edda parent Finn",
          "Edda parent Gale",
          "Edda parent Hugo",
          "Edda parent Iris",
        ),
      ),
    ).toBe("edda");
  });
  it("is null without a family, and someone when everyone is in a loop", () => {
    expect(defaultPerson(graphOf())).toBeNull();
    expect(defaultPerson(graphOf("Ada parent Bram", "Bram parent Ada"))).toBe(
      "ada",
    );
  });
});
