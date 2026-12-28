import { settingOf, wordsFor } from "./settings";
import { fill, sentence, type WordLists } from "./text";
import type { GeneratorPart, PartContext } from "./types";

type Lines = readonly string[] | ((context: PartContext) => readonly string[]);

/**
 * A part written as one sentence: a line picked from a list, with its {words}
 * filled in from the setting and from any lists of the part's own.
 */
export function linePart(
  part: Omit<GeneratorPart, "write">,
  lines: Lines,
  own: WordLists = {},
): GeneratorPart {
  return {
    ...part,
    write: (context) => {
      const { random, options } = context;
      const list = typeof lines === "function" ? lines(context) : lines;
      const line = random.pick(list);
      const words = { ...wordsFor(settingOf(options), random), ...own };
      return { text: sentence(fill(line, words, random)), line };
    },
  };
}

/** The lists a choice covers: its own, or every one when it is "any". */
export function linesOf(
  lists: Readonly<Record<string, readonly string[]>>,
  choice: string | undefined,
): readonly string[] {
  return choice && lists[choice] ? lists[choice] : Object.values(lists).flat();
}
