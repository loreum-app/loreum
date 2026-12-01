import { describe, expect, it } from "vitest";
import {
  formatWords,
  moveBy,
  moveItem,
  moveScene,
  outlineFrom,
  sceneOrderRequest,
  type Outline,
} from "./storyboard";

const outline: Outline = [
  { chapterId: "arrival", sceneIds: ["docks", "market", "tower"] },
  { chapterId: "escape", sceneIds: ["chase"] },
  { chapterId: "aftermath", sceneIds: [] },
];

describe("moveItem", () => {
  it("moves an item later and earlier without changing the input", () => {
    const list = ["a", "b", "c", "d"];
    expect(moveItem(list, 0, 2)).toEqual(["b", "c", "a", "d"]);
    expect(moveItem(list, 3, 1)).toEqual(["a", "d", "b", "c"]);
    expect(list).toEqual(["a", "b", "c", "d"]);
  });

  it("clamps a target past the end", () => {
    expect(moveItem(["a", "b", "c"], 0, 10)).toEqual(["b", "c", "a"]);
  });
});

describe("moveBy", () => {
  it("moves one place up or down", () => {
    expect(moveBy(["a", "b", "c"], "b", -1)).toEqual(["b", "a", "c"]);
    expect(moveBy(["a", "b", "c"], "b", 1)).toEqual(["a", "c", "b"]);
  });

  it("leaves the order alone at either end or for an unknown id", () => {
    expect(moveBy(["a", "b"], "a", -1)).toEqual(["a", "b"]);
    expect(moveBy(["a", "b"], "b", 1)).toEqual(["a", "b"]);
    expect(moveBy(["a", "b"], "z", 1)).toEqual(["a", "b"]);
  });
});

describe("moveScene", () => {
  it("reorders a scene within its chapter", () => {
    expect(moveScene(outline, "tower", "arrival", 0)).toEqual([
      { chapterId: "arrival", sceneIds: ["tower", "docks", "market"] },
      { chapterId: "escape", sceneIds: ["chase"] },
      { chapterId: "aftermath", sceneIds: [] },
    ]);
  });

  it("moves a scene into another chapter, including an empty one", () => {
    expect(moveScene(outline, "market", "escape", 1)).toEqual([
      { chapterId: "arrival", sceneIds: ["docks", "tower"] },
      { chapterId: "escape", sceneIds: ["chase", "market"] },
      { chapterId: "aftermath", sceneIds: [] },
    ]);
    expect(moveScene(outline, "chase", "aftermath", 0)).toEqual([
      { chapterId: "arrival", sceneIds: ["docks", "market", "tower"] },
      { chapterId: "escape", sceneIds: [] },
      { chapterId: "aftermath", sceneIds: ["chase"] },
    ]);
  });

  it("returns the outline unchanged for an unknown scene or chapter", () => {
    expect(moveScene(outline, "nowhere", "escape", 0)).toBe(outline);
    expect(moveScene(outline, "docks", "nowhere", 0)).toBe(outline);
  });
});

describe("sceneOrderRequest", () => {
  it("sends the full order of the chapter that now holds the moved scene", () => {
    const after = moveScene(outline, "market", "escape", 0);
    expect(sceneOrderRequest(outline, after, "market")).toEqual({
      chapterId: "escape",
      sceneIds: ["market", "chase"],
    });
  });

  it("sends nothing when the scene was dropped where it started", () => {
    const after = moveScene(outline, "market", "arrival", 1);
    expect(sceneOrderRequest(outline, after, "market")).toBeNull();
  });
});

describe("outlineFrom", () => {
  it("groups scenes under their chapters, keeping both orders", () => {
    expect(
      outlineFrom(
        [{ id: "b" }, { id: "a" }],
        [
          { id: "s1", chapterId: "a" },
          { id: "s2", chapterId: "b" },
          { id: "s3", chapterId: "a" },
        ],
      ),
    ).toEqual([
      { chapterId: "b", sceneIds: ["s2"] },
      { chapterId: "a", sceneIds: ["s1", "s3"] },
    ]);
  });
});

describe("formatWords", () => {
  it("uses the singular for one and groups thousands", () => {
    expect(formatWords(0)).toBe("0 words");
    expect(formatWords(1)).toBe("1 word");
    expect(formatWords(12040)).toBe("12,040 words");
  });
});
