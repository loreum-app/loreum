import { newSeed, SEED_PATTERN, seededRandom } from "./random";
import type { Generator, GeneratorPart, PartText } from "./types";

/**
 * What a result is made from: the options chosen, and a seed for each part.
 * The same choices always give the same result, so the address can hold them.
 */
export interface Choices {
  /** Which word lists the seeds pick from; see LISTS in index.ts. */
  version: string;
  options: Readonly<Record<string, string>>;
  seeds: Readonly<Record<string, string>>;
}

export interface ResultPart {
  part: GeneratorPart;
  text: string;
}

/** The address parameter that opens the review step after signing in. */
export const ADD_PARAM = "add";

/** The address parameter that names the word lists a result was made from. */
export const VERSION_PARAM = "v";

type RandomNumber = () => number;
type AddressParams = Record<string, string | string[] | undefined>;

/** How many seeds are tried for one that wasn't shown lately. */
const ATTEMPTS = 80;

/** Writes any part of a result, each of them once. */
function writerFor(
  generator: Generator,
  { options, seeds }: Pick<Choices, "options" | "seeds">,
): (part: GeneratorPart) => PartText {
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
  return write;
}

export function generate(generator: Generator, choices: Choices): ResultPart[] {
  const write = writerFor(generator, choices);
  return generator.parts.map((part) => ({ part, text: write(part).text }));
}

/** What two lines are compared by: the pattern, or else the text. */
const lineOf = ({ line, text }: PartText) => line ?? text;

/**
 * How many results ago each text and pattern of a part was last shown. In a
 * list of names every part is one more name, so the names of all parts count.
 */
function shownBefore(
  generator: Generator,
  part: GeneratorPart,
  recent: readonly Choices[],
): Map<string, number> {
  const ages = new Map<string, number>();
  recent.forEach((choices, index) => {
    const write = writerFor(generator, choices);
    for (const other of generator.nameList ? generator.parts : [part]) {
      const written = write(other);
      ages.set(written.text, recent.length - index);
      ages.set(lineOf(written), recent.length - index);
    }
  });
  return ages;
}

/**
 * A seed for one part whose pattern wasn't used lately. When every pattern
 * was, one with other words in it, or else the text shown longest ago.
 */
function freshSeed(
  generator: Generator,
  { options, seeds }: Pick<Choices, "options" | "seeds">,
  part: GeneratorPart,
  recent: readonly Choices[],
  random: RandomNumber,
): string {
  const ages = shownBefore(generator, part, recent);
  const ageOf = (words: string) => ages.get(words) ?? Infinity;
  let best = { seed: "", text: 0, line: 0 };
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    const seed = newSeed(random);
    const written = writerFor(generator, {
      options,
      seeds: { ...seeds, [part.key]: seed },
    })(part);
    const text = ageOf(written.text);
    const line = ageOf(lineOf(written));
    if (line === Infinity) return seed;
    if (text > best.text || (text === best.text && line > best.line)) {
      best = { seed, text, line };
    }
  }
  return best.seed;
}

/**
 * The same options with every part new. `recent` holds the results shown
 * before this one, oldest first; their lines are avoided.
 */
export function newResult(
  generator: Generator,
  { version, options }: Pick<Choices, "version" | "options">,
  recent: readonly Choices[] = [],
  random: RandomNumber = Math.random,
): Choices {
  let choices: Choices = {
    version,
    options,
    seeds: Object.fromEntries(
      generator.parts.map((part) => [part.key, newSeed(random)]),
    ),
  };
  // A part is worded from the one it follows, so that one is chosen first.
  const inOrder = [...generator.parts].sort(
    (a, b) => Number(Boolean(a.follows)) - Number(Boolean(b.follows)),
  );
  for (const part of inOrder) {
    // The other names of a list count as shown, so it holds none twice.
    const shown = generator.nameList ? [...recent, choices] : recent;
    choices = withSeed(
      choices,
      part,
      freshSeed(generator, choices, part, shown, random),
    );
  }
  return choices;
}

/** One part new and the rest as they were, except a part that follows it. */
export function rerollPart(
  generator: Generator,
  choices: Choices,
  key: string,
  recent: readonly Choices[] = [],
  random: RandomNumber = Math.random,
): Choices {
  const part = generator.parts.find((other) => other.key === key)!;
  return withSeed(
    choices,
    part,
    freshSeed(generator, choices, part, [...recent, choices], random),
  );
}

const withSeed = (
  choices: Choices,
  part: GeneratorPart,
  seed: string,
): Choices => ({
  ...choices,
  seeds: { ...choices.seeds, [part.key]: seed },
});

/**
 * Reads a result from its address. An option or a seed that is missing or
 * unknown gets its default or a new seed, so an edited address still works.
 * `generator` must be the one of `version`; see generatorAt in index.ts.
 */
export function choicesFrom(
  generator: Generator,
  version: string,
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
  const fresh = newResult(generator, { version, options }, [], random);
  const seeds = Object.fromEntries(
    generator.parts.map(({ key }) => {
      const seed = params[seedParam(key)];
      const valid = typeof seed === "string" && SEED_PATTERN.test(seed);
      return [key, valid ? seed : fresh.seeds[key]!];
    }),
  );
  return { version, options, seeds };
}

/** The part of the address after "?" that gives this result again. */
export function toQuery(generator: Generator, choices: Choices): string {
  const params = new URLSearchParams({ [VERSION_PARAM]: choices.version });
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
