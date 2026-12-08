import { afterEach, describe, expect, it, vi } from "vitest";
import { sceneTheme } from "@/lib/themes/scene";
import { initialOf, nodeColor, nodeShape } from "./scene-style";

describe("nodeShape", () => {
  it("draws each type in its standard shape, and heraldic shapes for the heraldic artwork", () => {
    const types = ["CHARACTER", "LOCATION", "ORGANIZATION", "ITEM"] as const;
    for (const artwork of ["standard", "flat", "console"] as const) {
      expect(types.map((t) => nodeShape(artwork, t))).toEqual([
        "circle",
        "hex",
        "square",
        "diamond",
      ]);
    }
    expect(types.map((t) => nodeShape("heraldic", t))).toEqual([
      "seal",
      "star",
      "shield",
      "diamond",
    ]);
  });
});

describe("nodeColor", () => {
  it("colors built-in types from the theme and custom types with their own color", () => {
    const scene = sceneTheme("console", "dark");
    expect([
      nodeColor(scene, { type: "CHARACTER", itemType: null }),
      nodeColor(scene, {
        type: "ITEM",
        itemType: { slug: "starship", name: "Starship", color: "#3366ff" },
      }),
      nodeColor(scene, {
        type: "ITEM",
        itemType: { slug: "relic", name: "Relic", color: null },
      }),
    ]).toEqual(["#59f0c8", "#3366ff", "#ff6f86"]);
  });

  it("uses the theme's color when a custom type's color is not a six-digit hex color", () => {
    const scene = sceneTheme("console", "dark");
    expect(
      ["red", "#36f", "#3366ffaa", "url(x)", ""].map((color) =>
        nodeColor(scene, {
          type: "ITEM",
          itemType: { slug: "relic", name: "Relic", color },
        }),
      ),
    ).toEqual(["#ff6f86", "#ff6f86", "#ff6f86", "#ff6f86", "#ff6f86"]);
  });

  it("follows the theme when the same built-in type is drawn in another theme", () => {
    expect(
      nodeColor(sceneTheme("flat", "light"), {
        type: "LOCATION",
        itemType: null,
      }),
    ).toBe("#0f9d76");
  });
});

describe("initialOf", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("uses the first letter after a leading article, and whole graphemes", () => {
    expect(
      ["The Force", "Padmé", "フォルトゥナ", "👑 Crown", "luke"].map(initialOf),
    ).toEqual(["F", "P", "フ", "👑", "L"]);
  });

  it("keeps multi-code-point graphemes whole", () => {
    expect(["👨‍👩‍👧 Family", "🇯🇵 Japan", "É́toile"].map(initialOf)).toEqual([
      "👨‍👩‍👧",
      "🇯🇵",
      "É́",
    ]);
  });

  it("keeps a name that is only the article, and words that start with it", () => {
    expect(["The", "Theed", "  Naboo", ""].map(initialOf)).toEqual([
      "T",
      "T",
      "N",
      "",
    ]);
  });

  it("uses leading punctuation as the initial", () => {
    expect(["(Lost) City", "'Ohana"].map(initialOf)).toEqual(["(", "'"]);
  });

  it("loads and falls back to the first code point when the browser has no grapheme segmenter", async () => {
    vi.stubGlobal("Intl", { ...Intl, Segmenter: undefined });
    vi.resetModules();
    const fresh = await import("./scene-style");
    expect(
      ["The Force", "フォルトゥナ", "👑 Crown"].map(fresh.initialOf),
    ).toEqual(["F", "フ", "👑"]);
  });
});
