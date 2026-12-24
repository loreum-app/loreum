import { describe, expect, it } from "vitest";
import {
  composeSections,
  keepSections,
  markerIds,
  sectionMarker,
  SharedSectionChanged,
  withoutMarkers,
} from "./section-text";

const A = "a".repeat(24);
const B = "b".repeat(24);
const C = "c".repeat(24);
const m = sectionMarker;
const wordsOf = (words: Record<string, string>) => (id: string) =>
  words[id] ?? null;

describe("reading text with secret sections", () => {
  it.each([
    ["between two paragraphs", `One.\n\n${m(A)}\n\nTwo.`, "One.\n\nTwo."],
    ["at the start", `${m(A)}\n\nTwo.`, "Two."],
    ["at the end", `One.\n\n${m(A)}\n`, "One."],
    [
      "next to another section",
      `One.\n\n${m(A)}\n\n${m(B)}\n\nTwo.`,
      "One.\n\nTwo.",
    ],
    ["as the whole text", m(A), ""],
    ["without blank lines around it", `One.\n${m(A)}\nTwo.`, "One.\n\nTwo."],
    [
      "in text with Windows line ends",
      `One.\r\n\r\n${m(A)}\r\n\r\nTwo.`,
      "One.\r\n\nTwo.",
    ],
    ["typed inside a sentence", `One ${m(A)}two.`, "One two."],
    [
      "typed with an id that can't exist",
      `One.\n\n<!-- loreum:section x -->`,
      "One.\n\n",
    ],
  ])("leaves no trace of a hidden section %s", (_where, text, seen) => {
    expect(composeSections(text)).toBe(seen);
  });

  it("shows the sections the reader may see in place and leaves out the others", () => {
    const text = `One.\n\n${m(A)}\n\n${m(B)}\n\nTwo.\n\n${m(C)}`;

    expect(
      composeSections(
        text,
        wordsOf({ [A]: "Shown.\n\nStill shown.\n", [C]: "Last." }),
      ),
    ).toBe("One.\n\nShown.\n\nStill shown.\n\nTwo.\n\nLast.");
  });

  it("shows a section once when its marker is repeated", () => {
    expect(
      composeSections(`${m(A)}\n\nOne.\n\n${m(A)}`, wordsOf({ [A]: "Shown." })),
    ).toBe("Shown.\n\nOne.");
  });

  it("shows nothing for a marker inside a section", () => {
    expect(
      composeSections(
        m(A),
        wordsOf({ [A]: `Shown.\n\n${m(B)}`, [B]: "Nested." }),
      ),
    ).toBe("Shown.");
  });

  it("returns text without markers unchanged, blank lines included", () => {
    expect(withoutMarkers("One.\n\n\n\nTwo.\n")).toBe("One.\n\n\n\nTwo.\n");
  });

  it("lists the markers that are lines of their own", () => {
    expect(markerIds(`${m(A)}\nText ${m(B)}\n  ${m(C)}  `)).toEqual([A, C]);
  });
});

describe("saving text over sections the writer can't see", () => {
  const stored = `One.\n\n${m(A)}\n\nTwo.\n\nThree.\n\n${m(B)}`;

  it.each([
    ["nothing changed", "One.\n\nTwo.\n\nThree.", stored],
    [
      "a later paragraph changed",
      "One.\n\nTwo, changed.\n\nThree.",
      `One.\n\n${m(A)}\n\nTwo, changed.\n\nThree.\n\n${m(B)}`,
    ],
    [
      "the paragraph before a section was deleted",
      "Two.\n\nThree.",
      `${m(A)}\n\nTwo.\n\nThree.\n\n${m(B)}`,
    ],
    [
      "the last paragraph was deleted",
      "One.\n\nTwo.",
      `One.\n\n${m(A)}\n\nTwo.\n\n${m(B)}`,
    ],
    [
      "a paragraph was added right after a section's place",
      "One.\n\nNew.\n\nTwo.\n\nThree.",
      `One.\n\n${m(A)}\n\nNew.\n\nTwo.\n\nThree.\n\n${m(B)}`,
    ],
    ["everything was rewritten", "New.", `${m(A)}\n\n${m(B)}\n\nNew.`],
    ["the text was cleared", null, `${m(A)}\n\n${m(B)}`],
  ])("keeps every section when %s", (_what, sent, expected) => {
    expect(keepSections({ stored, sent })).toBe(expected);
  });

  it("never puts a section inside a code block", () => {
    expect(
      keepSections({
        stored: `One.\n\n${m(A)}`,
        sent: "One.\n\n```\ncode\n\nmore code\n```\n\nEnd.",
      }),
    ).toBe(`One.\n\n${m(A)}\n\n\`\`\`\ncode\n\nmore code\n\`\`\`\n\nEnd.`);
  });

  it("stores the same blank lines whether or not the text has a hidden section", () => {
    const sent = "One, changed.\n\n\n\nTwo.\n";

    expect(composeSections(keepSections({ stored, sent }))).toBe(
      keepSections({ stored: "One.\n\nTwo.", sent }),
    );
  });

  it("turns a section the writer can read back into its marker", () => {
    expect(
      keepSections({
        stored: `One.\n\n${m(A)}\n\n${m(B)}\n\nTwo.`,
        sent: "One.\n\nShown.\n\nStill shown.\n\nTwo, changed.",
        words: wordsOf({ [A]: "Shown.\n\nStill shown." }),
      }),
    ).toBe(`One.\n\n${m(A)}\n\n${m(B)}\n\nTwo, changed.`);
  });

  it.each([
    ["changed", "One.\n\nShown, changed.\n\nTwo."],
    ["removed", "One.\n\nTwo."],
  ])(
    "refuses text in which a section the writer can read was %s",
    (_what, sent) => {
      expect(() =>
        keepSections({
          stored: `One.\n\n${m(A)}\n\nTwo.`,
          sent,
          words: wordsOf({ [A]: "Shown." }),
        }),
      ).toThrow(SharedSectionChanged);
    },
  );

  it("keeps a marker the sent text still has where the writer put it", () => {
    expect(keepSections({ stored, sent: `${m(B)}\n\nOne.\n\nTwo.` })).toBe(
      `${m(B)}\n\nOne.\n\n${m(A)}\n\nTwo.`,
    );
  });

  it("handles a long text of short paragraphs quickly", () => {
    const words = Array.from({ length: 30_000 }, (_, n) => `${n % 7}`);
    const started = Date.now();

    const kept = keepSections({
      stored: `${words.join("\n\n")}\n\n${m(A)}`,
      sent: `x\n\n${[...words].reverse().join("\n\n")}\n\ny`,
    });

    expect(markerIds(kept)).toEqual([A]);
    expect(Date.now() - started).toBeLessThan(2_000);
  });
});

/** A repeatable stream of numbers from 0 up to `below` (mulberry32). */
function numbers(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((((t ^ (t >>> 14)) >>> 0) / 2 ** 32) * below) | 0;
  };
}

describe("any edit by a writer who sees only some sections", () => {
  const PARTS = [
    "Rain fell.",
    "The gate was shut.",
    "- one\n- two",
    "    indented",
    "```js\nlet a;\n\nlet b;\n```",
    "```\nnever closed",
    "> quoted",
    "Rain fell.",
    "~~~\ntilde\n~~~",
  ];
  const IDS = [A, B, C, "d".repeat(24)];

  function example(seed: number) {
    const next = numbers(seed);
    const some = () =>
      Array.from({ length: next(6) }, () => PARTS[next(PARTS.length)]!);
    const ids = IDS.filter(() => next(3) > 0);
    const text = some();
    for (const id of ids) text.splice(next(text.length + 1), 0, m(id));
    const gap = () => ["\n\n", "\n\n\n", "\n \n"][next(3)]!;
    const join = (parts: string[]) =>
      parts.reduce((all, part) => (all ? all + gap() + part : part), "");
    return { next, ids, stored: join(text), some, join };
  }

  it("keeps every hidden section once, in order, and shows the writer only what they sent", () => {
    for (let seed = 0; seed < 3_000; seed += 1) {
      const { next, ids, stored, some, join } = example(seed);
      const seen = composeSections(stored);
      const blocks = seen.split("\n\n");
      if (next(4)) blocks.splice(next(blocks.length + 1), next(3), ...some());
      if (!next(4)) blocks.reverse();
      const sent = join(blocks);

      const kept = keepSections({ stored, sent });
      const plain = keepSections({ stored: seen, sent });

      expect(markerIds(kept), `seed ${seed}`).toEqual(markerIds(stored));
      expect(new Set(markerIds(kept)).size).toBe(ids.length);
      // The writer gets back what they would in a text with no sections.
      expect(composeSections(kept), `seed ${seed}`).toBe(plain);
      // Saving what they get back changes nothing.
      expect(keepSections({ stored: kept, sent: plain })).toBe(kept);
    }
  });

  it("keeps the sections they can read as markers, unless it refuses the save", () => {
    let saved = 0;
    for (let seed = 0; seed < 3_000; seed += 1) {
      const { next, stored, some, join } = example(seed);
      const words = wordsOf({ [A]: "Shown to them.", [B]: "Also\n\nshown." });
      const blocks = composeSections(stored, words).split("\n\n");
      blocks.splice(next(blocks.length + 1), next(2), ...some());
      const sent = join(blocks);

      let kept: string;
      try {
        kept = keepSections({ stored, sent, words });
      } catch (error) {
        expect(error).toBeInstanceOf(SharedSectionChanged);
        continue;
      }
      saved += 1;
      expect(markerIds(kept).sort(), `seed ${seed}`).toEqual(
        markerIds(stored).sort(),
      );
      const shown = composeSections(kept);
      expect(shown).not.toContain("Shown to them.");
      expect(shown).not.toContain("shown.");
    }
    expect(saved).toBeGreaterThan(1_500);
  });
});
