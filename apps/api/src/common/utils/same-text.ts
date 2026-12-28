/**
 * `text` with the wildcards of a LIKE pattern taken literally: without this,
 * "Half_Elf" also matches "Half-Elf".
 */
export function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/**
 * A Prisma filter for a column that holds `text`, ignoring case. Prisma sends
 * a case-insensitive `equals` as ILIKE and doesn't escape it.
 */
export function sameText(text: string) {
  return { equals: escapeLike(text), mode: "insensitive" as const };
}
