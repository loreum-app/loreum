import { describe, expect, it } from "vitest";
import { API_URL } from "@/lib/api";
import { portraitCrossOrigin, squareCrop } from "./node-art";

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
