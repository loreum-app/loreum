import { describe, expect, it } from "vitest";
import {
  describePerson,
  generations,
  otherFamilies,
  relativeGroups,
} from "./describe";
import { buildFamilyGraph } from "./graph";
import { familyOf } from "./test-family";

describe("generations", () => {
  it("lists everyone connected by generation, partners with their own", () => {
    const graph = buildFamilyGraph(
      familyOf([
        "Ada parent Cleo",
        "Ada partner Bram",
        "Cleo partner Edric",
        "Finn parent Edric",
        "Gale parent Hugo",
      ]),
    );
    expect(generations(graph, "cleo")).toEqual([
      { title: "1 generation before", ids: ["ada", "bram", "finn"] },
      { title: "Cleo and the same generation", ids: ["cleo", "edric"] },
    ]);
    expect(otherFamilies(graph, "cleo")).toEqual([{ id: "gale", size: 2 }]);
  });

  it("ends when someone is their own ancestor", () => {
    const graph = buildFamilyGraph(
      familyOf(["Ada parent Bram", "Bram parent Cleo", "Cleo parent Ada"]),
    );
    expect(generations(graph, "ada")).toEqual([
      { title: "1 generation before", ids: ["cleo"] },
      { title: "Ada and the same generation", ids: ["ada"] },
      { title: "1 generation after", ids: ["bram"] },
    ]);
  });
});

describe("relativeGroups", () => {
  it("names the kind of each relative and the end of a partnership", () => {
    const graph = buildFamilyGraph(
      familyOf(
        [
          "Ada adoptive_parent Cleo",
          "Cleo partner Edric",
          "Cleo step_parent Finn",
          "Gale sibling Cleo",
        ],
        { ended: ["Cleo partner Edric"] },
      ),
    );
    const rows = relativeGroups(graph, "cleo").map(({ title, rows: list }) => [
      title,
      list.map(({ id, note, tieIds }) => [id, note, tieIds]),
    ]);
    expect(rows).toEqual([
      ["Parents", [["ada", "Adoptive", ["tie-0"]]]],
      ["Partners", [["edric", "Until 1230", ["tie-1"]]]],
      ["Children", [["finn", "Stepchild", ["tie-2"]]]],
      ["Siblings", [["gale", null, ["tie-3"]]]],
    ]);
    expect(describePerson(graph, "cleo")).toBe(
      "Cleo, Adopted, 1 parent, 1 partner, 1 child",
    );
  });
});
