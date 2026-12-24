import { newSeed, SEED_PATTERN, seededRandom } from "./random";
import type { Generator, GeneratorPart, PartText } from "./types";

/**
 * What a result is made from: the options chosen, and a seed for each part.
 * The same choices always give the same result, so the address can hold them.
 */
export interface Choices {
  options: Readonly<Record<string, string>>;
  seeds: Readonly<Record<string, string>>;
}

export interface ResultPart {
  part: GeneratorPart;
  text: string;
}

/** The address parameter that opens the review step after signing in. */
export const ADD_PARAM = "add";

type RandomNumber = () => number;
type AddressParams = Record<string, string | string[] | undefined>;

/** How many seeds are tried for one that reads differently. */
const ATTEMPTS = 40;

export function generate(
  generator: Generator,
  { options, seeds }: Choices,
): ResultPart[] {
  const written = new Map<string, PartText>();
  const write = (part: GeneratorPart): PartText => {
    const done = written.get(part.key);
    if (done) return done;
    const source = generator.parts.find((other) => other.key === part.follows);
    const result = part.write({
      random: seededRandom(`${part.key}:${seeds[part.key]}`),
      options,
      followed: (source && write(source).facts) ?? {},
    });
    written.set(part.key, result);
    return result;
  };
  return generator.parts.map((part) => ({ part, text: write(part).text }));
}

/** The same options with every part new. */
export function newResult(
  generator: Generator,
  options: Choices["options"],
  random: RandomNumber = Math.random,
): Choices {
  const seeds = Object.fromEntries(
    generator.parts.map((part) => [part.key, newSeed(random)]),
  );
  return generator.nameList
    ? withoutRepeats(generator, { options, seeds }, random)
    : { options, seeds };
}

/** One part new and the rest as they were, except a part that follows it. */
export function rerollPart(
  generator: Generator,
  choices: Choices,
  key: string,
  random: RandomNumber = Math.random,
): Choices {
  const shown = new Set(generate(generator, choices).map(({ text }) => text));
  let next = choices;
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    next = {
      options: choices.options,
      seeds: { ...choices.seeds, [key]: newSeed(random) },
    };
    const text = generate(generator, next).find(
      ({ part }) => part.key === key,
    )!.text;
    if (!shown.has(text)) return next;
  }
  return next;
}

/** Replaces any name that a list already shows. */
function withoutRepeats(
  generator: Generator,
  choices: Choices,
  random: RandomNumber,
): Choices {
  const shown = new Set<string>();
  let result = choices;
  for (const { part, text } of generate(generator, choices)) {
    if (shown.has(text))
      result = rerollPart(generator, result, part.key, random);
    shown.add(text);
  }
  return result;
}

/**
 * Reads a result from its address. An option or a seed that is missing or
 * unknown gets its default or a new seed, so an edited address still works.
 */
export function choicesFrom(
  generator: Generator,
  params: AddressParams,
  random: RandomNumber = Math.random,
): Choices {
  const options = Object.fromEntries(
    generator.options.map(({ key, choices }) => [
      key,
      choices.find(({ value }) => value === params[key])?.value ??
        choices[0]!.value,
    ]),
  );
  const fresh = newResult(generator, options, random);
  const seeds = Object.fromEntries(
    generator.parts.map(({ key }) => {
      const seed = params[seedParam(key)];
      const valid = typeof seed === "string" && SEED_PATTERN.test(seed);
      return [key, valid ? seed : fresh.seeds[key]!];
    }),
  );
  return { options, seeds };
}

/** The part of the address after "?" that gives this result again. */
export function toQuery(generator: Generator, choices: Choices): string {
  const params = new URLSearchParams();
  for (const { key } of generator.options) {
    params.set(key, choices.options[key]!);
  }
  for (const { key } of generator.parts) {
    params.set(seedParam(key), choices.seeds[key]!);
  }
  return params.toString();
}

/** Seeds have a prefix because an option and a part can share a key. */
const seedParam = (key: string) => `s-${key}`;

export function resultPath(generator: Generator, choices: Choices): string {
  return `/generators/${generator.slug}?${toQuery(generator, choices)}`;
}

/** The result as plain text, for copying. */
export function toText(
  generator: Generator,
  parts: readonly ResultPart[],
): string {
  if (generator.nameList) return parts.map(({ text }) => text).join("\n");
  const [name, ...rest] = parts;
  return [
    name!.text,
    "",
    ...rest.map(({ part, text }) => `${part.label}: ${text}`),
  ].join("\n");
}
