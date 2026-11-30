import { describe, expect, it } from "vitest";
import {
  parseReferences,
  referenceKey,
  rewriteTargets,
  segments,
  snippetAround,
  splitTarget,
} from "@loreum/references";

describe("parseReferences", () => {
  it("finds a plain reference with its position", () => {
    expect(parseReferences("Ask [[Ilsa Vane]] first.")).toEqual([
      { start: 4, end: 17, target: "Ilsa Vane", label: null },
    ]);
  });

  it("separates the visible text after a bar", () => {
    expect(parseReferences("[[Ilsa Vane|her apprentice]]")).toEqual([
      { start: 0, end: 28, target: "Ilsa Vane", label: "her apprentice" },
    ]);
  });

  it("keeps a prefixed target whole for the resolver to interpret", () => {
    expect(parseReferences("[[Location:Saltmere]]")[0]?.target).toBe(
      "Location:Saltmere",
    );
  });

  it("finds several references in order", () => {
    expect(
      parseReferences("[[A]] met [[B|bee]] at [[Lore:C]]").map((r) => [
        r.target,
        r.label,
      ]),
    ).toEqual([
      ["A", null],
      ["B", "bee"],
      ["Lore:C", null],
    ]);
  });

  it("ignores escaped brackets", () => {
    expect(parseReferences("Write \\[[Name]] to link.")).toEqual([]);
  });

  it("links only the inner pair when an outer pair never closes", () => {
    expect(parseReferences("[[a [[b]]")).toEqual([
      { start: 4, end: 9, target: "b", label: null },
    ]);
  });

  it("ignores empty, unclosed, and multi-line brackets", () => {
    expect(
      parseReferences("[[]] [[ ]] [[|x]] [[open\nclose]] [[never"),
    ).toEqual([]);
  });

  it("treats an empty label as no label", () => {
    expect(parseReferences("[[Kael|]]")[0]?.label).toBeNull();
  });

  it("handles non-Latin names", () => {
    expect(parseReferences("[[Ærendil Ōkami]] and [[Дракон]]")).toEqual([
      { start: 0, end: 17, target: "Ærendil Ōkami", label: null },
      { start: 22, end: 32, target: "Дракон", label: null },
    ]);
  });
});

describe("segments", () => {
  it("splits text around references and unescapes literal brackets", () => {
    expect(segments("See [[A|the a]]; type \\[[x]] for links.")).toEqual([
      { kind: "text", text: "See " },
      {
        kind: "reference",
        reference: { start: 4, end: 15, target: "A", label: "the a" },
      },
      { kind: "text", text: "; type [[x]] for links." },
    ]);
  });
});

describe("splitTarget", () => {
  it("splits at the first colon", () => {
    expect(splitTarget("Location:Saltmere")).toEqual({
      prefix: "Location",
      name: "Saltmere",
    });
    expect(splitTarget("Lore: Saga: Part One")).toEqual({
      prefix: "Lore",
      name: "Saga: Part One",
    });
  });

  it("has no prefix without a colon or with an empty side", () => {
    expect(splitTarget("Saltmere")).toEqual({ prefix: null, name: "Saltmere" });
    expect(splitTarget(":Saltmere")).toEqual({
      prefix: null,
      name: ":Saltmere",
    });
  });
});

describe("referenceKey", () => {
  it("ignores case, outer whitespace, and repeated inner whitespace", () => {
    expect(referenceKey("  Ilsa   VANE ")).toBe("ilsa vane");
  });

  it("treats composed and decomposed accents as the same name", () => {
    expect(referenceKey("Aéra")).toBe(referenceKey("Aéra"));
  });
});

describe("rewriteTargets", () => {
  it("rewrites chosen targets and keeps labels and untouched references", () => {
    const text = "[[Kael]] and [[Character:Kael|him]] but not [[Saltmere]].";
    expect(
      rewriteTargets(text, (r) =>
        r.target === "Kael"
          ? "Kael Ashborn"
          : r.target === "Character:Kael"
            ? "Character:Kael Ashborn"
            : null,
      ),
    ).toBe(
      "[[Kael Ashborn]] and [[Character:Kael Ashborn|him]] but not [[Saltmere]].",
    );
  });

  it("leaves text unchanged when nothing is rewritten", () => {
    const text = "Plain \\[[escaped]] and [[Ref]].";
    expect(rewriteTargets(text, () => null)).toBe(text);
  });
});

describe("snippetAround", () => {
  it("excerpts around a reference with ellipses where text was cut", () => {
    const text = `${"x".repeat(100)} [[A]] ${"y".repeat(100)}`;
    const [ref] = parseReferences(text);
    expect(snippetAround(text, ref!, 5)).toBe("…xxxx [[A]] yyyy…");
  });
});
