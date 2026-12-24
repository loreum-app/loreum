import { describe, expect, it } from "vitest";
import { PERSON_COLORS, personColor } from "./person-color";

/** Relative luminance as WCAG 2 defines it. */
function luminance(hex: string): number {
  const [red, green, blue] = [1, 3, 5].map((at) => {
    const channel = parseInt(hex.slice(at, at + 2), 16) / 255;
    return channel <= 0.04045
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
}

describe("the colors of people in a shared text", () => {
  it.each([...PERSON_COLORS])("leaves a white name readable on %s", (color) => {
    expect(1.05 / (luminance(color) + 0.05)).toBeGreaterThanOrEqual(4.5);
  });

  it("uses every color, so that few people share one", () => {
    const people = Array.from({ length: 200 }, (_, at) => `person-${at}`);
    expect(new Set(people.map(personColor))).toEqual(new Set(PERSON_COLORS));
  });
});
