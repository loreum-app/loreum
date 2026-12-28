import { expect, it } from "vitest";
import { GENERATORS } from "./index";
import { holdsRefusedWord, isRefusedName } from "./refused-names";
import { generate, type Choices } from "./result";
import { SETTING_WORDS } from "./settings";
import type { Generator } from "./types";

it.each([
  "The First Order",
  "the first order",
  "Order of the FirstOrder",
  "Cragmaw",
  "Sandcrawlers",
  "Pale Sandcrawler",
  "Fred Flintstone",
  "Aelin the Patient",
  "Vaelin's Dagger",
  "Copperfield",
  "Koran",
  "Tamil",
  "The Silver Legion",
  "The White League",
  "The Iron Guard",
])("refuses %s", (name) => {
  expect(isRefusedName(name)).toBe(true);
});

it.each(["The Brass Compass", "Millbrook", "The Ninth Lantern"])(
  "accepts %s",
  (name) => {
    expect(isRefusedName(name)).toBe(false);
  },
);

it("refuses an invented word with a refused one inside it", () => {
  expect(holdsRefusedWord("Assarel")).toBe(true);
  expect(holdsRefusedWord("Maelira")).toBe(false);
});

/** Every combination of a generator's options. */
const everyChoice = (generator: Generator) =>
  generator.options.reduce<Record<string, string>[]>(
    (all, { key, choices }) =>
      all.flatMap((chosen) =>
        choices.map(({ value }) => ({ ...chosen, [key]: value })),
      ),
    [{}],
  );

const NAMES_READ = 24_000;

it.each(GENERATORS.map((generator) => [generator.slug, generator]))(
  "gives no refused name in 24,000 results of the %s generator",
  (slug, generator) => {
    const everyOption = everyChoice(generator);
    // Only the parts a name is made from, since every line would be slow.
    const [name] = generator.parts;
    const parts = generator.nameList
      ? generator.parts
      : generator.parts.filter(
          (part) => part === name || part.key === name!.follows,
        );
    const read = new Set<string>();
    for (
      let index = 0;
      index < NAMES_READ / (generator.nameList ? 10 : 1);
      index += 1
    ) {
      const choices: Choices = {
        version: "1",
        options: everyOption[index % everyOption.length]!,
        seeds: Object.fromEntries(
          parts.map(({ key }) => [key, `${slug}${index}`]),
        ),
      };
      const lines = generate({ ...generator, parts }, choices);
      for (const { text } of generator.nameList ? lines : [lines[0]!]) {
        read.add(text);
      }
    }
    expect([...read].filter(isRefusedName)).toEqual([]);
    expect(read.size).toBeGreaterThan(NAMES_READ / 4);
  },
  60_000,
);

it("accepts every thing and place that a quest is named after", () => {
  const named = Object.values(SETTING_WORDS).flatMap(({ thing, site }) => [
    ...thing!,
    ...site!,
  ]);
  expect(named.filter(isRefusedName)).toEqual([]);
});
