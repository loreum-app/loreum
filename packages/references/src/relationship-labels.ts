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

/** The kinds of parent, and of child, a family relationship can be. */
export const PARENT_KINDS = [
  "birth",
  "adoptive",
  "step",
  "foster",
  "other",
] as const;
export type ParentKind = (typeof PARENT_KINDS)[number];

/**
 * What the source of a relationship is to its target in a family. The API
 * stores these values in Relationship.family, along with "none".
 */
export type FamilyMeaning =
  | "parent"
  | "adoptive_parent"
  | "step_parent"
  | "foster_parent"
  | "other_parent"
  | "child"
  | "adoptive_child"
  | "step_child"
  | "foster_child"
  | "other_child"
  | "partner"
  | "sibling";

const REVERSED: Record<FamilyMeaning, FamilyMeaning> = {
  parent: "child",
  adoptive_parent: "adoptive_child",
  step_parent: "step_child",
  foster_parent: "foster_child",
  other_parent: "other_child",
  child: "parent",
  adoptive_child: "adoptive_parent",
  step_child: "step_parent",
  foster_child: "foster_parent",
  other_child: "other_parent",
  partner: "partner",
  sibling: "sibling",
};

/** The same family relationship read from the other side. */
export function reverseFamily(meaning: FamilyMeaning): FamilyMeaning {
  return REVERSED[meaning];
}

export interface LabelPair {
  source: Record<GenderColumn, string>;
  target: Record<GenderColumn, string>;
  /** What the source is to the target, for a pair that means family. */
  family?: FamilyMeaning;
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
    family: "parent",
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
    family: "sibling",
  },
  {
    source: words("Husband of", "Wife of", "Spouse of"),
    target: words("Husband of", "Wife of", "Spouse of"),
    family: "partner",
  },
  {
    source: oneWord("Partner of"),
    target: oneWord("Partner of"),
    family: "partner",
  },
  {
    source: words(
      "Adoptive father of",
      "Adoptive mother of",
      "Adoptive parent of",
    ),
    target: words("Adopted son of", "Adopted daughter of", "Adopted child of"),
    family: "adoptive_parent",
  },
  {
    source: words("Stepfather of", "Stepmother of", "Stepparent of"),
    target: words("Stepson of", "Stepdaughter of", "Stepchild of"),
    family: "step_parent",
  },
  {
    source: words("Foster father of", "Foster mother of", "Foster parent of"),
    target: words("Foster son of", "Foster daughter of", "Foster child of"),
    family: "foster_parent",
  },
  {
    source: words("Half-brother of", "Half-sister of", "Half-sibling of"),
    target: words("Half-brother of", "Half-sister of", "Half-sibling of"),
    family: "sibling",
  },
  { source: oneWord("Master of"), target: oneWord("Apprentice of") },
  { source: oneWord("Mentor of"), target: oneWord("Mentored by") },
  { source: oneWord("Leader of"), target: oneWord("Led by") },
  { source: oneWord("Ruler of"), target: oneWord("Ruled by") },
  { source: oneWord("Member of"), target: oneWord("Has member") },
  {
    source: oneWord("Married to"),
    target: oneWord("Married to"),
    family: "partner",
  },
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

/** What someone with this label is to the other side, or null. */
function meaningOfLabel(label: string): FamilyMeaning | null {
  const key = label.trim().toLowerCase();
  return LABEL_MEANINGS.get(key) ?? null;
}

const LABEL_MEANINGS: ReadonlyMap<string, FamilyMeaning> = new Map(
  LABEL_PAIRS.flatMap(({ source, target, family }) =>
    family === undefined
      ? []
      : COLUMNS.flatMap((column): [string, FamilyMeaning][] => [
          [target[column].toLowerCase(), reverseFamily(family)],
          [source[column].toLowerCase(), family],
        ]),
  ),
);

/**
 * What a relationship's labels alone say its source is to its target. Only
 * the pair table's words mean family, and when both sides have a label they
 * have to agree: "Father of" with "Adopted son of" gives null.
 */
export function familyFromLabels(rel: {
  label: string;
  targetLabel: string | null;
}): FamilyMeaning | null {
  const source = meaningOfLabel(rel.label);
  if (source === null || rel.targetLabel === null) return source;
  const target = meaningOfLabel(rel.targetLabel);
  return target !== null && reverseFamily(target) === source ? source : null;
}

/** Whether either label is a family word of the pair table. */
export function hasFamilyWord(rel: {
  label: string;
  targetLabel: string | null;
}): boolean {
  return (
    meaningOfLabel(rel.label) !== null ||
    (rel.targetLabel !== null && meaningOfLabel(rel.targetLabel) !== null)
  );
}

/**
 * What the source of a relationship is to its target in a family: the
 * meaning its author chose, or else what its labels say. Null when it isn't
 * a family relationship.
 */
export function familyMeaning(rel: {
  label: string;
  targetLabel: string | null;
  family: FamilyMeaning | "none" | null;
}): FamilyMeaning | null {
  if (rel.family === "none") return null;
  return rel.family ?? familyFromLabels(rel);
}

/** Every word of the pair table that doesn't mean family. */
const OTHER_WORDS: ReadonlySet<string> = new Set(
  LABEL_PAIRS.flatMap(({ source, target, family }) =>
    family === undefined
      ? COLUMNS.flatMap((column) => [
          source[column].toLowerCase(),
          target[column].toLowerCase(),
        ])
      : [],
  ),
);

/**
 * Whether only an author can say if a relationship is family: they haven't,
 * and its labels are their own words or family words that disagree.
 */
export function familyUnsettled(rel: {
  label: string;
  targetLabel: string | null;
  family: FamilyMeaning | "none" | null;
}): boolean {
  if (rel.family !== null || familyFromLabels(rel) !== null) return false;
  return [rel.label, rel.targetLabel].some(
    (label) => label !== null && !OTHER_WORDS.has(label.trim().toLowerCase()),
  );
}

/** The same for two relationships whose labels compare as the same. */
export function labelsKey(rel: {
  label: string;
  targetLabel: string | null;
}): string {
  return JSON.stringify([
    rel.label.trim().toLowerCase(),
    rel.targetLabel?.trim().toLowerCase() ?? null,
  ]);
}

/** The built-in labels for a family relationship, by each side's gender. */
export function familyLabels(
  meaning: FamilyMeaning,
  sourceGender: string | null,
  targetGender: string | null,
): { label: string; targetLabel: string } | null {
  for (const pair of LABEL_PAIRS) {
    if (pair.family === undefined) continue;
    if (pair.family === meaning) {
      return {
        label: pair.source[genderColumn(sourceGender)],
        targetLabel: pair.target[genderColumn(targetGender)],
      };
    }
    if (reverseFamily(pair.family) === meaning) {
      return {
        label: pair.target[genderColumn(sourceGender)],
        targetLabel: pair.source[genderColumn(targetGender)],
      };
    }
  }
  return null;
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
