/**
 * Colors for people in a shared text. White text is readable on each of them,
 * and each shows clearly on the light and the dark backgrounds.
 */
export const PERSON_COLORS = [
  "#cf3030",
  "#a95728",
  "#806c1e",
  "#457c1d",
  "#1e804f",
  "#1d7c79",
  "#2d70be",
  "#7656d7",
  "#a935d0",
  "#c62f87",
] as const;

/** The same color for the same person in every text and on every screen. */
export function personColor(userId: string): string {
  let hash = 0;
  for (const char of userId)
    hash = (Math.imul(hash, 31) + char.codePointAt(0)!) >>> 0;
  return PERSON_COLORS[hash % PERSON_COLORS.length]!;
}
