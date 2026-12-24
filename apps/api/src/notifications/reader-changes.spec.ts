import { describe, expect, it } from "vitest";
import type { StoryCutoff } from "../projects/story-cutoff";
import { readerSeesChange } from "./reader-changes";

const nothingRenamed = { hidden: { asOf: new Map() } as StoryCutoff };

const change = (before: object | null, after: object | null) => ({
  targetModel: "Entity",
  targetId: "kael",
  beforeData: before,
  afterData: after,
});

describe("readerSeesChange", () => {
  it.each([
    ["a new record", change(null, { name: "Kael" }), true],
    [
      "an edited description",
      change({ description: "Rows" }, { description: "Rows at night" }),
      true,
    ],
    [
      "a record that stopped being secret",
      change({ name: "Vess", secret: true }, { name: "Vess", secret: false }),
      true,
    ],
    [
      "an edit made while the record was secret",
      change(
        { summary: "A spy", secret: true },
        { summary: "A thief", secret: true },
      ),
      false,
    ],
    ["the secrets field", change({ secrets: null }, { secrets: "x" }), false],
    [
      "the sheet",
      change({ customFields: {} }, { customFields: { hp: 3 } }),
      false,
    ],
    [
      "a secret section added to a text",
      change(
        { description: "Rows at night.\n\nSings." },
        {
          description:
            "Rows at night.\n\n<!-- loreum:section abc123 -->\n\nSings.",
        },
      ),
      false,
    ],
    ["a deletion", change({ name: "Kael" }, null), false],
  ])("%s", (_what, entry, seen) => {
    expect(readerSeesChange(nothingRenamed, entry)).toBe(seen);
  });

  it("leaves out a rename of a record shown by an earlier name at the story cutoff", () => {
    const cutoff = {
      hidden: {
        asOf: new Map([["kael", { name: "Kael", slug: "kael" }]]),
      } as unknown as StoryCutoff,
    };

    expect(
      readerSeesChange(cutoff, change({ name: "Kael" }, { name: "Drowned" })),
    ).toBe(false);
  });
});
