import { expect, it } from "vitest";
import { GENERATORS, generatorAt, versionFrom } from "./index";
import { hashOf } from "./random";
import { choicesFrom, generate, resultPath } from "./result";
import type { Generator } from "./types";

/** A number that stands for 50 results of every option of a generator. */
function fingerprint(generator: Generator): number {
  const texts: string[] = [];
  const defaults = Object.fromEntries(
    generator.options.map(({ key, choices }) => [key, choices[0]!.value]),
  );
  for (const { key, choices } of generator.options) {
    for (const { value } of choices) {
      for (let index = 0; index < 50; index += 1) {
        const result = generate(generator, {
          version: "1",
          options: { ...defaults, [key]: value },
          seeds: Object.fromEntries(
            generator.parts.map((part) => [part.key, `x${index}`]),
          ),
        });
        texts.push(...result.map(({ text }) => text));
      }
    }
  }
  return hashOf(texts.join("\n"));
}

/*
 * When this fails, a released word list has changed, and shared links to its
 * results now show something else. Add a new version instead; see LISTS. The
 * numbers are updated only before a list is released, or when a name was
 * added to refused-names.ts.
 */
it("keeps the results of the first word lists as they were released", () => {
  expect(
    Object.fromEntries(
      GENERATORS.map(({ slug }) => [
        slug,
        fingerprint(generatorAt(slug, "1")!),
      ]),
    ),
  ).toEqual({
    characters: 500759190,
    creatures: 4125419692,
    items: 631783942,
    names: 2652455479,
    organizations: 3638821143,
    places: 2057484398,
    quests: 3790674790,
  });
}, 60_000);

it("names the word lists in a result's address", () => {
  const generator = generatorAt("quests")!;
  const path = resultPath(generator, choicesFrom(generator, "1", {}));
  expect(new URL(path, "https://example.test").searchParams.get("v")).toBe("1");
});

it("uses the current word lists for an address that names none it knows", () => {
  expect([undefined, "", "99", "toString", ["1"]].map(versionFrom)).toEqual([
    "1",
    "1",
    "1",
    "1",
    "1",
  ]);
});
