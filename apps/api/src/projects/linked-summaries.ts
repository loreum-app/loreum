/** The most of a linked record's summary that a list gives: a hover preview. */
const LINKED_SUMMARY_MAX = 300;

/**
 * Cuts every `summary` of a list whose summaries all belong to linked records.
 * A record can be linked from thousands of rows, and each repeats it; the
 * record's own page has the whole.
 */
export function withShortSummaries<T>(list: T): T {
  return shortened(list) as T;
}

function shortened(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(shortened);
  if (value === null || typeof value !== "object" || value instanceof Date) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, inner]) => [
      key,
      key === "summary" && typeof inner === "string"
        ? cut(inner)
        : shortened(inner),
    ]),
  );
}

function cut(summary: string): string {
  if (summary.length <= LINKED_SUMMARY_MAX) return summary;
  const start = summary.slice(0, LINKED_SUMMARY_MAX);
  // A cut between the two halves of a character would give invalid text.
  return `${start.replace(/[\uD800-\uDBFF]$/, "").trimEnd()}…`;
}
