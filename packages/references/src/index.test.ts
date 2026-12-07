import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  parseReferences,
  formerNameIsSecret,
  referenceKey,
  rewriteTargets,
  segments,
  snippetAround,
  splitTarget,
} from "./index";

const targets = (text: string) => parseReferences(text).map((r) => r.target);

describe("parseReferences", () => {
  it("finds a plain reference with its position and target span", () => {
    assert.deepEqual(parseReferences("Ask [[Ilsa Vane]] first."), [
      {
        start: 4,
        end: 17,
        target: "Ilsa Vane",
        targetStart: 6,
        targetEnd: 15,
        label: null,
      },
    ]);
  });

  it("separates the visible text after a bar", () => {
    assert.deepEqual(parseReferences("[[Ilsa Vane|her apprentice]]"), [
      {
        start: 0,
        end: 28,
        target: "Ilsa Vane",
        targetStart: 2,
        targetEnd: 11,
        label: "her apprentice",
      },
    ]);
  });

  it("points the target span at the trimmed target inside padding", () => {
    const [ref] = parseReferences("[[  Kael  |x]]");
    assert.equal(ref?.target, "Kael");
    assert.equal(
      "[[  Kael  |x]]".slice(ref!.targetStart, ref!.targetEnd),
      "Kael",
    );
  });

  it("keeps a prefixed target whole for the resolver to interpret", () => {
    assert.deepEqual(targets("[[Location:Saltmere]]"), ["Location:Saltmere"]);
  });

  it("finds several references in order", () => {
    assert.deepEqual(
      parseReferences("[[A]] met [[B|bee]] at [[Lore:C]]").map((r) => [
        r.target,
        r.label,
      ]),
      [
        ["A", null],
        ["B", "bee"],
        ["Lore:C", null],
      ],
    );
  });

  it("ignores escaped brackets", () => {
    assert.deepEqual(parseReferences("Write \\[[Name]] to link."), []);
  });

  it("links only the inner pair when an outer pair never closes", () => {
    assert.deepEqual(targets("[[a [[b]]"), ["b"]);
  });

  it("ignores empty, unclosed, and multi-line brackets", () => {
    assert.deepEqual(
      parseReferences("[[]] [[ ]] [[|x]] [[open\nclose]] [[never"),
      [],
    );
  });

  it("treats an empty label as no label", () => {
    assert.equal(parseReferences("[[Kael|]]")[0]?.label, null);
  });

  it("handles non-Latin names", () => {
    assert.deepEqual(targets("[[Ærendil Ōkami]] and [[Дракон]]"), [
      "Ærendil Ōkami",
      "Дракон",
    ]);
  });

  it("skips references inside inline code", () => {
    assert.deepEqual(
      targets("Type `[[Kael]]` to link [[Ilsa]]; ``a [[B]] b`` too."),
      ["Ilsa"],
    );
  });

  it("skips references inside fenced code blocks", () => {
    const text =
      "Before [[A]]\n```\n[[Code]]\n```\n~~~md\n[[More]]\n~~~\nAfter [[B]]";
    assert.deepEqual(targets(text), ["A", "B"]);
  });

  it("treats an unclosed code span as plain text", () => {
    assert.deepEqual(targets("A lone ` then [[Kael]]"), ["Kael"]);
  });
});

describe("segments", () => {
  it("splits text around references and unescapes literal brackets", () => {
    assert.deepEqual(segments("See [[A|the a]]; type \\[[x]] for links."), [
      { kind: "text", text: "See " },
      {
        kind: "reference",
        reference: {
          start: 4,
          end: 15,
          target: "A",
          targetStart: 6,
          targetEnd: 7,
          label: "the a",
        },
      },
      { kind: "text", text: "; type [[x]] for links." },
    ]);
  });
});

describe("splitTarget", () => {
  it("splits at the first colon", () => {
    assert.deepEqual(splitTarget("Location:Saltmere"), {
      prefix: "Location",
      name: "Saltmere",
    });
    assert.deepEqual(splitTarget("Lore: Saga: Part One"), {
      prefix: "Lore",
      name: "Saga: Part One",
    });
  });

  it("has no prefix without a colon or with an empty side", () => {
    assert.deepEqual(splitTarget("Saltmere"), {
      prefix: null,
      name: "Saltmere",
    });
    assert.deepEqual(splitTarget(":Saltmere"), {
      prefix: null,
      name: ":Saltmere",
    });
  });
});

describe("referenceKey", () => {
  it("ignores case, outer whitespace, and repeated inner whitespace", () => {
    assert.equal(referenceKey("  Ilsa \t  VANE "), "ilsa vane");
  });

  it("treats composed and decomposed accents as the same name", () => {
    assert.equal(referenceKey("Aéra"), "aéra");
    assert.equal(referenceKey("Aéra"), "aéra");
  });
});

describe("formerNameIsSecret", () => {
  it("matches a secret name that differs from the old name only in case and spacing", () => {
    assert.equal(
      formerNameIsSecret("Lord Vader", ["Ani", "  lord   VADER "]),
      true,
    );
  });

  it("does not match when no secret name is the old name", () => {
    assert.equal(formerNameIsSecret("Lord Vader", ["Darth Vader"]), false);
  });

  it("does not match an old address recorded without a name", () => {
    assert.equal(formerNameIsSecret(null, ["Lord Vader"]), false);
  });
});

describe("rewriteTargets", () => {
  it("rewrites chosen targets and keeps labels and untouched references", () => {
    const text = "[[Kael]] and [[Character:Kael|him]] but not [[Saltmere]].";
    assert.equal(
      rewriteTargets(text, (r) =>
        r.target === "Kael"
          ? "Kael Ashborn"
          : r.target === "Character:Kael"
            ? "Character:Kael Ashborn"
            : null,
      ),
      "[[Kael Ashborn]] and [[Character:Kael Ashborn|him]] but not [[Saltmere]].",
    );
  });

  it("changes only the target text, keeping padding and an empty label", () => {
    assert.equal(
      rewriteTargets("[[ Kael ]] and [[Kael |]]", () => "Kael Ashborn"),
      "[[ Kael Ashborn ]] and [[Kael Ashborn |]]",
    );
  });

  it("leaves references inside code alone", () => {
    const text = "`[[Kael]]` and [[Kael]]";
    assert.equal(
      rewriteTargets(text, () => "Ash"),
      "`[[Kael]]` and [[Ash]]",
    );
  });

  it("leaves text unchanged when nothing is rewritten", () => {
    const text = "Plain \\[[escaped]] and [[Ref]].";
    assert.equal(
      rewriteTargets(text, () => null),
      text,
    );
  });
});

describe("snippetAround", () => {
  it("excerpts around a reference with ellipses where text was cut", () => {
    const text = `${"x".repeat(100)} [[A]] ${"y".repeat(100)}`;
    const [ref] = parseReferences(text);
    assert.equal(snippetAround(text, ref!, 5), "…xxxx [[A]] yyyy…");
  });
});

describe("parsing large text", () => {
  it(
    "parses 500 KB of code spans and stray brackets in well under a second",
    { timeout: 15_000 },
    () => {
      const noise = "`a` [[ nope\n `[[code]]` x ";
      let text = "";
      let refs = 0;
      while (text.length < 500_000) {
        text += noise;
        if (text.length % 50_000 < noise.length) {
          text += `[[Kael ${refs}]] `;
          refs += 1;
        }
      }

      const started = performance.now();
      const found = parseReferences(text);
      const elapsed = performance.now() - started;

      assert.deepEqual(
        found.map((r) => r.target),
        Array.from({ length: refs }, (_, i) => `Kael ${i}`),
      );
      assert.ok(elapsed < 750, `took ${elapsed.toFixed(0)} ms`);
    },
  );
});

describe("parsing large single-line text", () => {
  it(
    "parses 500 KB on one line with many references in well under a second",
    { timeout: 15_000 },
    () => {
      const parts: string[] = [];
      for (let i = 0; i < 20_000; i++) parts.push(`see [[Name ${i}]] and ok`);
      const text = parts.join(" ");

      const started = performance.now();
      const found = parseReferences(text);
      const elapsed = performance.now() - started;

      assert.equal(found.length, 20_000);
      assert.equal(found[19_999]?.target, "Name 19999");
      assert.ok(elapsed < 750, `took ${elapsed.toFixed(0)} ms`);
    },
  );
});
