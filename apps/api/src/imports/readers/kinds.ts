import type { ImportKind } from "@loreum/types";

/** The longest name of a custom type, as CreateEntityTypeDto has it. */
const TYPE_NAME_MAX = 50;

const WORDS: [ImportKind, string][] = [
  [
    "CHARACTER",
    "character person people npc pc cast hero heroes villain companion party protagonist antagonist playercharacter nonplayercharacter",
  ],
  [
    "LOCATION",
    "location place region city cities settlement town village country countries kingdom continent planet dungeon building landmark area geography geographiclocation map world",
  ],
  [
    "ORGANIZATION",
    "organization organisation faction group guild company companies army militaryunit formation",
  ],
  [
    "ARTICLE",
    "article lore note generic document history myth legend myths daily moc index journal session prose report wiki encyclopedia page",
  ],
  ["TYPE:Item", "item object artifact artefact equipment gear"],
  ["TYPE:Weapon", "weapon"],
  ["TYPE:Armor", "armor armour"],
  ["TYPE:Spell", "spell"],
  ["TYPE:Creature", "creature monster beast bestiary enemy enemies animal"],
  ["TYPE:Species", "species race ancestry ancestries"],
  ["TYPE:Vehicle", "vehicle ship"],
  ["TYPE:Quest", "quest"],
];
const BY_WORD = new Map(
  WORDS.flatMap(([kind, words]) =>
    words.split(" ").map((word) => [word, kind] as const),
  ),
);

/** The kind that a folder, sheet, or type name means, or null for others. */
export function knownKind(name: string): ImportKind | null {
  const word = name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  return BY_WORD.get(word) ?? BY_WORD.get(word.replace(/s$/, "")) ?? null;
}

/** The kind that a source's own type name means: a custom type when it is new. */
export function kindNamed(name: string): ImportKind | null {
  const known = knownKind(name);
  if (known) return known;
  const typeName = name
    .replace(/[[\]|:\r\n]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, TYPE_NAME_MAX)
    .trim();
  if (!typeName) return null;
  return `TYPE:${typeName[0]!.toUpperCase()}${typeName.slice(1)}`;
}
