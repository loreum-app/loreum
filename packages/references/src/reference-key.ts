/**
 * The form names are compared in: ASCII whitespace trimmed and collapsed to
 * single spaces, lower-cased, then Unicode NFC. The database side must match
 * step for step; see REFERENCE_KEY_SQL in the API.
 */
export function referenceKey(name: string): string {
  return name
    .replace(/^[ \t\n\r\f\v]+|[ \t\n\r\f\v]+$/g, "")
    .replace(/[ \t\n\r\f\v]+/g, " ")
    .toLowerCase()
    .normalize("NFC");
}
