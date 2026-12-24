import { expect, it } from "vitest";
import { exposedPassages } from "./exposed-passages";

const exposed = (restored: string, current: string, section: string) =>
  exposedPassages({ restored, current, sections: [section] });

it("finds a sentence that was moved into a secret section", () => {
  expect(
    exposed(
      "The harbor is busy. Kael is the lost heir. Gulls circle.",
      "The harbor is busy. Gulls circle.",
      "Kael is the lost heir. Only Vela knows.",
    ),
  ).toEqual(["Kael is the lost heir."]);
});

it("finds it whatever its case, punctuation, line breaks, and links", () => {
  expect(
    exposed(
      "- **Kael** is the [[House Orme|lost]] heir!",
      "",
      "kael is\nthe lost heir",
    ),
  ).toEqual(["**Kael** is the [[House Orme|lost]] heir!"]);
});

it("finds a sentence that was partly rewritten in the secret section", () => {
  expect(
    exposed(
      "Long ago the duke sold the city to the raiders for gold.",
      "",
      "Everyone suspects it: the duke sold the city to the raiders.",
    ),
  ).toEqual(["Long ago the duke sold the city to the raiders for gold."]);
});

it("finds a sentence in a language written without spaces", () => {
  expect(
    exposed(
      "港は静かだ。カエルは失われた王の子である。",
      "",
      "カエルは失われた王の子である。",
    ),
  ).toEqual(["カエルは失われた王の子である。"]);
});

it("leaves out words both have in common, and what readers can read now", () => {
  expect(
    exposed(
      "He left. The city by the sea is old. The tide comes in at dawn.",
      "Once more, the tide comes in at dawn.",
      "He left. The heir hid in the city by the river. The tide comes in at dawn.",
    ),
  ).toEqual([]);
});

it("ignores the lines that mark where sections belong", () => {
  const marker = `<!-- loreum:section ${"heir".padEnd(24, "0")} -->`;
  expect(exposed(marker, "", marker)).toEqual([]);
});
