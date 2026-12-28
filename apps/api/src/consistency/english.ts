/** Words that English texts are full of and few other languages have. */
const ENGLISH_WORDS = new Set(
  "the and with from his who by of for to".split(" "),
);
const LEAST_SHARE = 0.05;

/**
 * Whether a world's names and summaries are in English, as far as they tell.
 * False when they are too short to say.
 */
export function isEnglish(texts: readonly (string | null)[]): boolean {
  const words = texts.flatMap(
    (text) => text?.toLowerCase().match(/[\p{L}\p{M}]+/gu) ?? [],
  );
  const known = words.filter((word) => ENGLISH_WORDS.has(word));
  return (
    known.some((word) => word === "the" || word === "and") &&
    known.length >= words.length * LEAST_SHARE
  );
}
