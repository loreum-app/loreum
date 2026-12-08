import { describe, expect, it } from "vitest";
import { API_URL } from "@/lib/api";
import { sceneTheme } from "@/lib/themes/scene";
import {
  nodeArtKey,
  portraitCrossOrigin,
  ringSpin,
  squareCrop,
} from "./node-art";

describe("squareCrop", () => {
  it("takes the centred square of a landscape image when it has no crop", () => {
    expect(squareCrop({ width: 300, height: 100 }, null)).toEqual({
      x: 100,
      y: 0,
      side: 100,
    });
  });

  it("places the square at the crop's percentages along the overflowing axis", () => {
    expect(squareCrop({ width: 300, height: 100 }, { x: 25, y: 90 })).toEqual({
      x: 50,
      y: 0,
      side: 100,
    });
    expect(squareCrop({ width: 100, height: 300 }, { x: 25, y: 100 })).toEqual({
      x: 0,
      y: 200,
      side: 100,
    });
  });
});

describe("portraitCrossOrigin", () => {
  it("sends credentials only to this app's image API", () => {
    expect([
      portraitCrossOrigin(`${API_URL}/images/abc?w=160`),
      portraitCrossOrigin("https://example.com/vader.png"),
    ]).toEqual(["use-credentials", "anonymous"]);
  });
});

describe("ringSpin", () => {
  it("turns the reticle only for the console artwork, the hover ring the other way", () => {
    expect(
      (["standard", "flat", "heraldic", "console"] as const).map(ringSpin),
    ).toEqual([
      { focus: 0, hover: 0 },
      { focus: 0, hover: 0 },
      { focus: 0, hover: 0 },
      { focus: 0.6, hover: -1 },
    ]);
  });
});

describe("nodeArtKey", () => {
  const font = { family: "Sora", weight: 600 };
  const flat = sceneTheme("flat", "light");
  const luke = {
    name: "Luke Skywalker",
    shape: "circle",
    color: "#2e60ee",
  } as const;

  it("gives nodes drawn alike the same key, so they share one texture", () => {
    expect(nodeArtKey(flat, font, luke)).toBe(
      nodeArtKey(flat, font, { ...luke, name: "Lando Calrissian" }),
    );
  });

  it("gives a different key when the initial, shape, color, font, or artwork differs", () => {
    const keys = [
      nodeArtKey(flat, font, luke),
      nodeArtKey(flat, font, { ...luke, name: "Han Solo" }),
      nodeArtKey(flat, font, { ...luke, shape: "hex" }),
      nodeArtKey(flat, font, { ...luke, color: "#0f9d76" }),
      nodeArtKey(flat, { family: "Onest", weight: 600 }, luke),
      nodeArtKey(sceneTheme("console", "dark"), font, luke),
      nodeArtKey(sceneTheme("flat", "dark"), font, luke),
    ];
    expect(new Set(keys).size).toBe(keys.length);
  });
});
