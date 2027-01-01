const SAME_IN_THE_SINGULAR = new Set(["species", "series"]);

function singularWord(word: string): string {
  if (SAME_IN_THE_SINGULAR.has(word)) return word;
  if (word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (/(ch|sh|x|ss)es$/.test(word)) return word.slice(0, -2);
  if (word.endsWith("ss")) return word;
  return word.replace(/s$/, "");
}

/**
 * One of a custom type, in lowercase for the middle of a sentence:
 * "Technologies" gives "technology", and "Spells and abilities" gives
 * "spell or ability".
 */
export function singularTypeName(name: string): string {
  return name
    .toLowerCase()
    .split(/ (?:and|&) /)
    .map((part) => part.replace(/\S+$/, singularWord))
    .join(" or ");
}
