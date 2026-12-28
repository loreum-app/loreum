/*
 * The parts of a text that a translation has to keep: variables, tags, and
 * formatting marks. A game replaces or reads them, so a missing or misspelled
 * one shows on the player's screen.
 */

const TAG = /<\/?[A-Za-z][^<>]*>|\[\/?[A-Za-z]+(?:=[^\][]*)?\]/g;
const PLACEHOLDER = /%(?:\d+\$)?(?:\.\d+)?[sdif@]/g;
const EMPHASIS =
  /\*{1,3}|(?<![\p{L}\p{N}])_{1,3}(?=\S)|(?<=\S)_{1,3}(?![\p{L}\p{N}])/gu;

/**
 * Each `{...}` as a translation must repeat it. Of one with choices, such as
 * `{count, plural, one {step} other {steps}}`, only the name and the kind,
 * since the words in it are translated.
 */
function variables(text: string): { found: string[]; rest: string } {
  const found: string[] = [];
  let rest = "";
  let depth = 0;
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (character === "{" && depth++ === 0) start = index;
    if (depth === 0) rest += character;
    if (character === "}" && depth > 0 && --depth === 0) {
      const inside = text.slice(start + 1, index);
      const [name, kind] = inside.split(",");
      found.push(
        kind === undefined
          ? `{${inside}}`
          : `{${name!.trim()}, ${kind.trim()}, ...}`,
      );
    }
  }
  // A brace that is never closed is plain text.
  return { found, rest: depth ? rest + text.slice(start) : rest };
}

function marksIn(text: string): string[] {
  const { found, rest } = variables(text);
  const plain = rest.replace(TAG, (tag) => {
    found.push(tag);
    return " ";
  });
  return [
    ...found,
    ...(plain.match(PLACEHOLDER) ?? []),
    ...(plain.match(EMPHASIS) ?? []),
  ];
}

function without(list: readonly string[], taken: readonly string[]): string[] {
  const left = new Map<string, number>();
  for (const mark of taken) left.set(mark, (left.get(mark) ?? 0) + 1);
  return list.filter((mark) => {
    const count = left.get(mark) ?? 0;
    if (count > 0) left.set(mark, count - 1);
    return count === 0;
  });
}

/** The marks a translation lacks, and those only it has, in any order. */
export function compareMarks(
  original: string,
  translation: string,
): { missing: string[]; extra: string[] } {
  const wanted = marksIn(original);
  const given = marksIn(translation);
  return { missing: without(wanted, given), extra: without(given, wanted) };
}
