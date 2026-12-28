import { describe, expect, it } from "vitest";
import { GENERATORS, generatorAt } from "./index";
import { seededRandom } from "./random";
import {
  choicesFrom,
  generate,
  newResult,
  rerollPart,
  resultPath,
  toText,
  type Choices,
} from "./result";

const numbers = (seed: string) => seededRandom(seed).next;
const paramsOf = (path: string) =>
  Object.fromEntries(new URL(path, "https://example.test").searchParams);

const repeatsIn = (lines: string[]) =>
  lines.filter((line, index) => lines.indexOf(line) !== index);

describe.each(GENERATORS.map((generator) => [generator.slug, generator]))(
  "the %s generator",
  (_, generator) => {
    const start = choicesFrom(generator, "1", {}, numbers("start"));

    it("gives the same result again from its address", () => {
      const reopened = choicesFrom(
        generator,
        "1",
        paramsOf(resultPath(generator, start)),
        numbers("another visit"),
      );
      expect(generate(generator, reopened)).toEqual(generate(generator, start));
    });

    it("replaces one line and leaves the lines that don't follow it", () => {
      const before = generate(generator, start);
      for (const { part, text } of before) {
        const after = generate(
          generator,
          rerollPart(generator, start, part.key, [], numbers(part.key)),
        );
        const changed = after
          .filter((line, index) => line.text !== before[index]!.text)
          .map((line) => line.part);
        expect(changed.map(({ key }) => key)).toContain(part.key);
        expect(
          changed.filter(
            (other) => other.key !== part.key && other.follows !== part.key,
          ),
        ).toEqual([]);
        expect(after.find((line) => line.part === part)!.text).not.toBe(text);
      }
    });

    it("fills in every line for every choice of options", () => {
      const next = numbers("every choice");
      for (const option of generator.options) {
        for (const { value } of option.choices) {
          for (let draw = 0; draw < 60; draw += 1) {
            const choices = newResult(
              generator,
              {
                version: "1",
                options: { ...start.options, [option.key]: value },
              },
              [],
              next,
            );
            for (const { text } of generate(generator, choices)) {
              expect(text).toMatch(/^[^\s{}[\]|—]([^{}[\]|—]*[^\s{}[\]|—])?$/);
              expect(text).not.toMatch(/undefined|\s\s|\.\.|\ba [aeio]/);
            }
          }
        }
      }
    });

    it("repeats no line in 20 presses, for any choice of options", () => {
      const next = numbers("twenty presses");
      for (const option of generator.options) {
        for (const { value } of option.choices) {
          const chosen = {
            version: "1",
            options: { ...start.options, [option.key]: value },
          };
          const results: Choices[] = [];
          while (results.length < 20) {
            results.push(newResult(generator, chosen, results, next));
          }
          const shown = results.map((choices) => generate(generator, choices));
          for (const [index, part] of generator.parts.entries()) {
            const lines = shown.map((result) => result[index]!.text);
            expect(repeatsIn(lines), `${value}: ${part.label}`).toEqual([]);
          }
        }
      }
    }, 60_000);

    it("shows no line again in 20 presses of Replace", () => {
      const next = numbers("twenty replacements");
      for (const { key } of generator.parts) {
        const results = [start];
        while (results.length < 20) {
          results.push(
            rerollPart(generator, results.at(-1)!, key, results, next),
          );
        }
        const lines = results.map(
          (choices) =>
            generate(generator, choices).find(({ part }) => part.key === key)!
              .text,
        );
        expect(repeatsIn(lines), key).toEqual([]);
      }
    }, 60_000);
  },
);

it("shows ten different names in a list", () => {
  const generator = generatorAt("names")!;
  for (let list = 0; list < 200; list += 1) {
    const names = generate(
      generator,
      choicesFrom(
        generator,
        "1",
        { sound: "homely", form: "first" },
        numbers(`list ${list}`),
      ),
    ).map(({ text }) => text);
    expect(new Set(names).size).toBe(10);
  }
});

it("uses defaults and new seeds for an address with unknown values", () => {
  const generator = generatorAt("characters")!;
  const choices = choicesFrom(
    generator,
    "1",
    { setting: "atlantis", part: ["ally", "rival"], "s-name": "<script>" },
    numbers("bad address"),
  );
  expect(choices.options).toEqual({ setting: "fantasy", part: "any" });
  expect(choices.seeds.name).toMatch(/^[0-9a-z]{5}$/);
});

it("copies a result as its name and labelled lines", () => {
  const generator = generatorAt("quests")!;
  const parts = generate(
    generator,
    choicesFrom(generator, "1", {}, numbers("copy")),
  );
  const [title, blank, goal] = toText(generator, parts).split("\n");
  expect([title, blank, goal]).toEqual([
    parts[0]!.text,
    "",
    `Goal: ${parts[1]!.text}`,
  ]);
});
