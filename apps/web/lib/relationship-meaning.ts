import type { RelationshipMeaning } from "@loreum/types";

/** The labels a relationship gets with its meaning, until the author writes others. */
export const MEANING_LABELS: Record<
  RelationshipMeaning,
  { label: string; targetLabel: string }
> = {
  needs: { label: "Needs", targetLabel: "Needed by" },
  strong_against: { label: "Strong against", targetLabel: "Weak against" },
};

/** What a meaning says of two records, such as "Blaze needs Ember". */
export function meaningText(
  meaning: RelationshipMeaning,
  source: string,
  target: string,
): string {
  return meaning === "needs"
    ? `${source} needs ${target}`
    : `${source} is strong against ${target}`;
}
