import { describe, expect, it } from "vitest";
import { placesInWork } from "./scene-places";

const scenes = (...wordCounts: number[]) =>
  wordCounts.map((wordCount, index) => ({
    id: `scene${index + 1}`,
    wordCount,
  }));

describe("Where a scene falls in its work", () => {
  it("places each scene at its middle, by words", () => {
    expect(Object.fromEntries(placesInWork(scenes(100, 300, 600)))).toEqual({
      scene1: { position: 0.05, countedIn: "words" },
      scene2: { position: 0.25, countedIn: "words" },
      scene3: { position: 0.7, countedIn: "words" },
    });
  });

  it("counts scenes while the work has no words", () => {
    expect(Object.fromEntries(placesInWork(scenes(0, 0)))).toEqual({
      scene1: { position: 0.25, countedIn: "scenes" },
      scene2: { position: 0.75, countedIn: "scenes" },
    });
  });

  it("places a scene without words where the writing before it ends", () => {
    expect(Object.fromEntries(placesInWork(scenes(100, 0, 300)))).toEqual({
      scene1: { position: 0.125, countedIn: "words" },
      scene2: { position: 0.25, countedIn: "words" },
      scene3: { position: 0.625, countedIn: "words" },
    });
  });

  it("places the only scene of a work in its middle", () => {
    expect(Object.fromEntries(placesInWork(scenes(0)))).toEqual({
      scene1: { position: 0.5, countedIn: "scenes" },
    });
  });
});
