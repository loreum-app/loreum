export interface TextPage {
  /** Characters in the whole text. */
  total: number;
  offset: number;
  text: string;
  /** Where the next page starts, or null on the last page. */
  nextOffset: number | null;
}

/**
 * One page of a long text, ending at a paragraph break, else a line or word
 * break, in the last fifth of the page when there is one, so a reader never
 * gets a word cut in half. An offset past the end returns an empty last page.
 */
export function pageOfText(
  text: string,
  offset: number,
  maxCharacters: number,
): TextPage {
  const total = text.length;
  const start = Math.min(Math.max(0, offset), total);
  let end = Math.min(start + maxCharacters, total);
  if (end < total) {
    const floor = start + Math.floor(maxCharacters * 0.8);
    const tail = text.slice(floor, end);
    for (const separator of ["\n\n", "\n", " "]) {
      const at = tail.lastIndexOf(separator);
      if (at === -1) continue;
      end = floor + at + separator.length;
      break;
    }
  }
  return {
    total,
    offset: start,
    text: text.slice(start, end),
    nextOffset: end < total ? end : null,
  };
}
