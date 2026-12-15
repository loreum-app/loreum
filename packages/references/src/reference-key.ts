/**
 * The whitespace referenceKey() trims and collapses: ASCII only, the same set
 * referenceKeySql() passes to btrim in the API. String.prototype.trim() would
 * also remove Unicode spaces such as U+00A0 and break that match.
 */
const ASCII_WHITESPACE = new Set([" ", "\t", "\n", "\r", "\f", "\v"]);

/**
 * The form names are compared in: ASCII whitespace trimmed and collapsed to
 * single spaces, lower-cased, then Unicode NFC. The database side must match
 * step for step; see referenceKeySql() in the API.
 */
export function referenceKey(name: string): string {
  return trimAsciiWhitespace(name)
    .replace(/[ \t\n\r\f\v]+/g, " ")
    .toLowerCase()
    .normalize("NFC");
}

// A loop rather than /[ \t\n\r\f\v]+$/, which is quadratic on a long run of
// whitespace followed by other text.
function trimAsciiWhitespace(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && ASCII_WHITESPACE.has(text[start]!)) start++;
  while (end > start && ASCII_WHITESPACE.has(text[end - 1]!)) end--;
  return text.slice(start, end);
}
