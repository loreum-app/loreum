import { segments, splitTarget } from "./index";

// Han, Hiragana, and Katakana are written without spaces between words, so
// each character counts as one word, as word processors count them.
const SPACELESS_SCRIPT =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu;

// A run of letters, digits, or marks, joined across inner apostrophes and
// hyphens so "don't" and "well-known" count once.
const WORD = /[\p{L}\p{N}\p{M}]+(?:['’-][\p{L}\p{N}\p{M}]+)*/gu;

/**
 * Words a reader would count in Markdown prose. A [[reference]] counts as the
 * text it shows (its label, else the name without a type prefix), link and
 * image targets are not counted, and Markdown punctuation such as "#", "*",
 * and ">" is never a word. The API stores this count for every scene, and the
 * editor shows the same number while typing.
 */
export function countWords(markdown: string | null | undefined): number {
  if (!markdown) return 0;
  const visible = segments(markdown)
    .map((segment) =>
      segment.kind === "text"
        ? segment.text
        : (segment.reference.label ??
          splitTarget(segment.reference.target).name),
    )
    .join("");
  const prose = visible
    // Keep a link's text and an image's alt text, drop the destination.
    // Destinations stop at "]" and tags at "<" so that each match attempt
    // ends at the next one; without that, text full of "](" or "<" took
    // time quadratic in its length on every scene save.
    .replace(/\]\([^)\s\]]*(?:\s+"[^"]*")?\)/g, "]")
    // Bare URLs and HTML tags are markup, not prose.
    .replace(/<[^<>\n]+>/g, " ")
    .replace(/\bhttps?:\/\/\S+/g, " ")
    .replace(SPACELESS_SCRIPT, " $& ");
  return prose.match(WORD)?.length ?? 0;
}
