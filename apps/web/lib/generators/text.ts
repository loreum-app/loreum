import type { Random } from "./random";

/** Word lists by the name a template uses for them. */
export type WordLists = Record<string, readonly string[]>;

/**
 * A template with each {list} replaced by a pick from that list. A list named
 * twice in one template gives two different words.
 */
export function fill(
  template: string,
  lists: WordLists,
  random: Random,
): string {
  const used = new Set<string>();
  return template.replace(/\{(\w+)\}/g, (_, key: string) => {
    const words = lists[key];
    if (!words) throw new Error(`No word list named "${key}"`);
    const unused = words.filter((word) => !used.has(word));
    const word = random.pick(unused.length > 0 ? unused : words);
    used.add(word);
    return word;
  });
}

export function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** A picked phrase as a sentence of its own. */
export function sentence(text: string): string {
  return `${capitalize(text)}.`;
}

const SMALL_WORDS = new Set(
  "a an and at below by for from in of on the to under with".split(" "),
);

/** "the cracked bell of the ninth ward" as "The Cracked Bell of the Ninth Ward". */
export function titleCase(text: string): string {
  return text
    .split(" ")
    .map((word, index) =>
      index > 0 && SMALL_WORDS.has(word) ? word : capitalize(word),
    )
    .join(" ");
}
