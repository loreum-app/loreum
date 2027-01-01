import type { FamilyMeaning, ParentKind } from "@loreum/references";
import type { RelationshipFamily } from "@loreum/types";
import type { SiblingLink } from "./graph";

/** What someone is to someone else in a family. */
export const MEANING_WORDS: Record<FamilyMeaning, string> = {
  parent: "Parent",
  adoptive_parent: "Adoptive parent",
  step_parent: "Stepparent",
  foster_parent: "Foster parent",
  other_parent: "Other kind of parent",
  child: "Child",
  adoptive_child: "Adopted child",
  step_child: "Stepchild",
  foster_child: "Foster child",
  other_child: "Other kind of child",
  partner: "Partner",
  sibling: "Sibling",
};

/** What a relationship can be set to mean, in the order a list offers it. */
export const FAMILY_ITEMS: Record<RelationshipFamily, string> = {
  none: "Not family",
  ...MEANING_WORDS,
};
export const FAMILY_CHOICES = Object.entries(FAMILY_ITEMS) as [
  RelationshipFamily,
  string,
][];

/** What a parent of each kind is called; nothing for a birth parent. */
export const PARENT_WORDS: Record<ParentKind, string | null> = {
  birth: null,
  adoptive: "Adoptive",
  step: "Stepparent",
  foster: "Foster",
  other: "Other kind",
};

export const CHILD_WORDS: Record<ParentKind, string | null> = {
  birth: null,
  adoptive: "Adopted",
  step: "Stepchild",
  foster: "Foster",
  other: "Other kind",
};

export const SIBLING_WORDS: Record<SiblingLink["kind"], string | null> = {
  sibling: null,
  half: "Half-sibling",
  adoptive: "By adoption",
  step: "Stepsibling",
  foster: "Foster",
  other: "Other kind",
};

/** "3 children", "1 child". */
export function countOf(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}
