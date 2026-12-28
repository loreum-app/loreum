import { describe, expect, it } from "vitest";
import { isEnglish } from "./english";

describe("isEnglish", () => {
  it.each([
    [true, ["Vela Marsh", "The Fall of Saltmere", "A smith from the harbor."]],
    [false, ["Vela Marsh", "Der Fall von Salzmeer", "Schmied am Hafen."]],
    [false, ["Vela", "La chute du port", "Une femme qui vend des clés."]],
    [false, ["Вера", "Падение гавани", null]],
    [false, ["Vela", "Kael"]],
    [false, []],
  ])("is %s for %j", (expected, texts) => {
    expect(isEnglish(texts)).toBe(expected);
  });
});
