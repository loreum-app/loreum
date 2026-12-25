import {
  familyFromLabels,
  familyMeaning,
  hasFamilyWord,
} from "@loreum/references";
import type { Relationship, RelationshipFamily } from "@loreum/types";

/** Relationships between characters that share both labels and a meaning. */
export interface LabelGroup {
  key: string;
  label: string;
  targetLabel: string | null;
  /** What it means in the family tree now. */
  meaning: RelationshipFamily;
  /** The labels are family words that disagree, so the tree leaves it out. */
  unclear: boolean;
  relationships: Relationship[];
}

/**
 * The labels whose family meaning only an author can give: those that no
 * built-in pair explains, and those an author has already decided. Unclear
 * ones come first, then the most used.
 */
export function labelGroups(
  relationships: readonly Relationship[],
): LabelGroup[] {
  const groups = new Map<string, LabelGroup>();
  for (const rel of relationships) {
    const { label, targetLabel, family } = rel;
    if (
      rel.kind !== "general" ||
      rel.sourceEntity.type !== "CHARACTER" ||
      rel.targetEntity.type !== "CHARACTER" ||
      (family === null && familyFromLabels(rel) !== null)
    ) {
      continue;
    }
    const key = JSON.stringify([
      label.trim().toLowerCase(),
      targetLabel?.trim().toLowerCase() ?? null,
      family,
    ]);
    const group = groups.get(key) ?? {
      key,
      label,
      targetLabel,
      meaning: familyMeaning(rel) ?? "none",
      unclear: family === null && hasFamilyWord(rel),
      relationships: [],
    };
    groups.set(key, group);
    group.relationships.push(rel);
  }
  return [...groups.values()].sort(
    (a, b) =>
      Number(b.unclear) - Number(a.unclear) ||
      b.relationships.length - a.relationships.length ||
      a.label.localeCompare(b.label),
  );
}
