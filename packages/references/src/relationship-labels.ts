/**
 * Relationship labels and gender. A relationship has a label for each side
 * ("Father of" from the parent's side, "Son of" from the child's). The pair
 * table below drives the editor's pre-fill and the offer to relabel a
 * character's relationships when their gender changes.
 */

export type GenderColumn = "male" | "female" | "neutral";

export const GENDER_SUGGESTIONS = ["Male", "Female", "Nonbinary"] as const;
export const PRONOUN_PRESETS = [
  "he/him",
  "she/her",
  "they/them",
  "it/its",
] as const;

const MALE_WORDS = new Set(["male", "man", "boy", "masculine"]);
const FEMALE_WORDS = new Set(["female", "woman", "girl", "feminine"]);

/** Gender is free text; only these words pick a column, and anything else is neutral. */
export function genderColumn(gender: string | null | undefined): GenderColumn {
  const word = (gender ?? "").trim().toLowerCase();
  if (MALE_WORDS.has(word)) return "male";
  if (FEMALE_WORDS.has(word)) return "female";
  return "neutral";
}

export function suggestedPronouns(
  gender: string | null | undefined,
): string | null {
  const column = genderColumn(gender);
  if (column === "male") return "he/him";
  if (column === "female") return "she/her";
  return null;
}

export interface LabelPair {
  source: Record<GenderColumn, string>;
  target: Record<GenderColumn, string>;
}

function words(male: string, female: string, neutral: string) {
  return { male, female, neutral };
}

function oneWord(word: string) {
  return words(word, word, word);
}

export const LABEL_PAIRS: readonly LabelPair[] = [
  {
    source: words("Father of", "Mother of", "Parent of"),
    target: words("Son of", "Daughter of", "Child of"),
  },
  {
    source: words("Grandfather of", "Grandmother of", "Grandparent of"),
    target: words("Grandson of", "Granddaughter of", "Grandchild of"),
  },
  {
    source: words("Uncle of", "Aunt of", "Aunt or uncle of"),
    target: words("Nephew of", "Niece of", "Niece or nephew of"),
  },
  {
    source: words("Brother of", "Sister of", "Sibling of"),
    target: words("Brother of", "Sister of", "Sibling of"),
  },
  {
    source: words("Husband of", "Wife of", "Spouse of"),
    target: words("Husband of", "Wife of", "Spouse of"),
  },
  { source: oneWord("Master of"), target: oneWord("Apprentice of") },
  { source: oneWord("Mentor of"), target: oneWord("Mentored by") },
  { source: oneWord("Leader of"), target: oneWord("Led by") },
  { source: oneWord("Ruler of"), target: oneWord("Ruled by") },
  { source: oneWord("Member of"), target: oneWord("Has member") },
  { source: oneWord("Married to"), target: oneWord("Married to") },
  { source: oneWord("Needs"), target: oneWord("Needed by") },
  { source: oneWord("Strong against"), target: oneWord("Weak against") },
];

/** What a relationship's meaning says of two records: "Blaze needs Ember". */
export function meaningText(
  meaning: "needs" | "strong_against",
  source: string,
  target: string,
): string {
  return meaning === "needs"
    ? `${source} needs ${target}`
    : `${source} is strong against ${target}`;
}

const COLUMNS: readonly GenderColumn[] = ["male", "female", "neutral"];

/** Labels compare ignoring case and surrounding spaces. */
export function sameLabel(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/**
 * The labels to pre-fill after the author types the source label. The source
 * word follows the source's gender and the target word the target's. A typed
 * label from the target side of a row ("Son of") reads the other way round.
 * Source words are checked first, so symmetric rows give the same family on
 * both sides.
 */
export function suggestLabels(
  typed: string,
  sourceGender: string | null,
  targetGender: string | null,
): { label: string; targetLabel: string } | null {
  const sourceColumn = genderColumn(sourceGender);
  const targetColumn = genderColumn(targetGender);
  for (const pair of LABEL_PAIRS) {
    if (COLUMNS.some((c) => sameLabel(pair.source[c], typed))) {
      return {
        label: pair.source[sourceColumn],
        targetLabel: pair.target[targetColumn],
      };
    }
  }
  for (const pair of LABEL_PAIRS) {
    if (COLUMNS.some((c) => sameLabel(pair.target[c], typed))) {
      return {
        label: pair.target[sourceColumn],
        targetLabel: pair.source[targetColumn],
      };
    }
  }
  return null;
}

/**
 * The word a label on the character's own side becomes when their gender
 * changes, or null when the label isn't the old gender's table word (the
 * author wrote it by hand), the column doesn't change, or the word is the same
 * in both columns.
 */
export function relabelFor(
  label: string,
  oldGender: string | null,
  newGender: string | null,
): string | null {
  const oldColumn = genderColumn(oldGender);
  const newColumn = genderColumn(newGender);
  if (oldColumn === newColumn) return null;
  for (const pair of LABEL_PAIRS) {
    for (const side of [pair.source, pair.target]) {
      if (
        sameLabel(side[oldColumn], label) &&
        !sameLabel(side[newColumn], label)
      ) {
        return side[newColumn];
      }
    }
  }
  return null;
}

export interface RelabelCandidate {
  relationshipId: string;
  side: "source" | "target";
  from: string;
  to: string;
  otherEntityId: string;
}

/**
 * The relabels to offer when an entity's gender changes: for each
 * relationship, the label on the entity's own side. An older relationship
 * saved with only the source's label has none on its target side, so it
 * offers nothing there.
 */
export function relabelCandidates(
  entityId: string,
  oldGender: string | null,
  newGender: string | null,
  relationships: readonly {
    id: string;
    sourceEntityId: string;
    targetEntityId: string;
    label: string;
    targetLabel: string | null;
  }[],
): RelabelCandidate[] {
  const candidates: RelabelCandidate[] = [];
  for (const rel of relationships) {
    const sides = [
      {
        side: "source",
        own: rel.sourceEntityId,
        label: rel.label,
        other: rel.targetEntityId,
      },
      {
        side: "target",
        own: rel.targetEntityId,
        label: rel.targetLabel,
        other: rel.sourceEntityId,
      },
    ] as const;
    for (const { side, own, label, other } of sides) {
      if (own !== entityId || label === null) continue;
      const to = relabelFor(label, oldGender, newGender);
      if (to === null) continue;
      candidates.push({
        relationshipId: rel.id,
        side,
        from: label,
        to,
        otherEntityId: other,
      });
    }
  }
  return candidates;
}

/**
 * The label on one side of a relationship, or null when that side has none.
 * Relationships saved before each side had a label have only the source's
 * label, and their target side never shows it as its own.
 */
export function sideLabel(
  rel: { label: string; targetLabel: string | null },
  side: "source" | "target",
): string | null {
  return side === "source" ? rel.label : rel.targetLabel;
}

/** Whether a label reads as a phrase ("Leader of") rather than a bare word ("Leader"). */
export function labelReadsAsPhrase(label: string): boolean {
  return label.trim().split(/\s+/).filter(Boolean).length > 1;
}
