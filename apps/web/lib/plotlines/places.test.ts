import type { ScenePlace } from "@loreum/types";
import { describe, expect, it } from "vitest";
import {
  countedInSentence,
  isWritten,
  percentInput,
  placeSentence,
  positionFrom,
  worksOf,
} from "./places";

const lowTide = { id: "work-1", title: "Low Tide", slug: "low-tide" };
const ebb = { id: "work-2", title: "Ebb", slug: "ebb" };
const place = (
  position: number,
  work = lowTide,
  countedIn: ScenePlace["countedIn"] = "words",
): ScenePlace => ({ position, work, countedIn });

describe("a usual position typed as a percentage", () => {
  it.each([
    ["50", 0.5],
    [" 5.5 ", 0.055],
    ["0", 0],
    ["100", 1],
    ["", null],
  ])("reads %j as %j", (text, position) => {
    expect(positionFrom(text)).toBe(position);
  });

  it.each(["101", "-1", "half", "50%", "1e1", "."])("refuses %j", (text) => {
    expect(positionFrom(text)).toBeUndefined();
  });

  it("keeps a saved position's extra digits while its text is unchanged", () => {
    expect(percentInput(0.123456)).toBe("12.35");
    expect(positionFrom("12.35", 0.123456)).toBe(0.123456);
    expect(positionFrom("12.4", 0.123456)).toBe(0.124);
  });
});

describe("whether a plot point is written", () => {
  const beat = {
    title: "Midpoint",
    label: "Midpoint",
    description: null,
    scene: null,
    timelineEvent: null,
    location: null,
    entities: [],
  };
  const record = { id: "record-1" };

  it.each([
    ["a beat as its structure gave it", {}],
    ["blank text", { description: "  \n" }],
    ["a title that differs only in case and spaces", { title: " midpoint " }],
  ])("doesn't count %s", (_, fields) => {
    expect(isWritten({ ...beat, ...fields })).toBe(false);
  });

  it.each([
    ["a description", { description: "The bell rings." }],
    ["a title of its own", { title: "Ilsa finds the bell" }],
    ["a title without a label", { label: null }],
    ["a scene", { scene: record }],
    ["an event", { timelineEvent: record }],
    ["a place", { location: record }],
    ["a character", { entities: [record] }],
  ])("counts %s", (_, fields) => {
    expect(isWritten({ ...beat, ...fields })).toBe(true);
  });
});

describe("the sentence about a plot point's place", () => {
  it("compares the usual place with the scene's", () => {
    expect(
      placeSentence({ targetPosition: 0.5, scenePlace: place(0.62) }, false),
    ).toBe("Usually around 50%. Yours is at 62%.");
  });

  it("names the work when the plotline's scenes come from several", () => {
    expect(
      placeSentence({ targetPosition: 0.5, scenePlace: place(0.62) }, true),
    ).toBe("Usually around 50%. Yours is at 62% of Low Tide.");
  });

  it("gives only the usual place without a scene, and nothing without a usual place", () => {
    expect(placeSentence({ targetPosition: 0, scenePlace: null }, false)).toBe(
      "Usually around 0%.",
    );
    expect(
      placeSentence({ targetPosition: null, scenePlace: place(0.62) }, false),
    ).toBeNull();
  });

  it("says what the places are counted in", () => {
    expect(countedInSentence(place(0.5))).toBe(
      "Yours is counted in words in Low Tide.",
    );
    expect(countedInSentence(place(0.5, ebb, "scenes"))).toBe(
      "Yours is counted in scenes in Ebb, because none of its scenes has words yet.",
    );
  });
});

it("lists the works of a plotline's scenes, the most used first", () => {
  expect(
    worksOf([
      { scenePlace: place(0.1, ebb) },
      { scenePlace: null },
      { scenePlace: place(0.2) },
      { scenePlace: place(0.3) },
    ]),
  ).toEqual([lowTide, ebb]);
});
