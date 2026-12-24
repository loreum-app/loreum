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
} from "./result";

const numbers = (seed: string) => seededRandom(seed).next;
const paramsOf = (path: string) =>
  Object.fromEntries(new URL(path, "https://example.test").searchParams);

describe.each(GENERATORS.map((generator) => [generator.slug, generator]))(
  "the %s generator",
  (_, generator) => {
    const start = choicesFrom(generator, {}, numbers("start"));

    it("gives the same result again from its address", () => {
      const reopened = choicesFrom(
        generator,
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
          rerollPart(generator, start, part.key, numbers(part.key)),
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
              { ...start.options, [option.key]: value },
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

    it("gives at least 85 different names in a hundred results", () => {
      const next = numbers("a hundred");
      const names = Array.from(
        { length: 100 },
        () => generate(generator, newResult(generator, start.options, next))[0],
      ).map((line) => line!.text);
      expect(new Set(names).size).toBeGreaterThanOrEqual(85);
    });
  },
);

it("shows ten different names in a list", () => {
  const generator = generatorAt("names")!;
  for (let list = 0; list < 200; list += 1) {
    const names = generate(
      generator,
      choicesFrom(
        generator,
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
    choicesFrom(generator, {}, numbers("copy")),
  );
  const [title, blank, goal] = toText(generator, parts).split("\n");
  expect([title, blank, goal]).toEqual([
    parts[0]!.text,
    "",
    `Goal: ${parts[1]!.text}`,
  ]);
});
