import {
  SPECIES_FIELD_KEY,
  type FieldDefinition,
  type ReadyMadeDefinition,
  type ReadyMadeField,
  type ReadyMadeType,
} from "@loreum/types";

/** Fields that a section of the record's sheet shows. */
const onSheet = (
  section: string,
  fields: readonly ReadyMadeField[],
): ReadyMadeField[] =>
  fields.map((field) => ({ ...field, placement: "sheet", section }));

/**
 * The types an author can add to any world. Everything about them can be
 * changed after they are added, so a change here reaches only types added
 * later.
 */
export const READY_MADE: readonly ReadyMadeDefinition[] = [
  {
    key: "species",
    name: "Species",
    description: "The peoples and creatures characters can belong to.",
    icon: "dna",
    color: "#059669",
    sameAs: ["species", "race", "races", "people", "peoples"],
    characterField: { key: SPECIES_FIELD_KEY, label: "Species" },
    fields: [
      {
        key: "homeland",
        label: "Homeland",
        type: "entity_ref",
        refersTo: "LOCATION",
      },
      { key: "lifespan", label: "Lifespan", type: "text" },
      { key: "size", label: "Size", type: "text" },
      { key: "diet", label: "Diet", type: "text" },
      {
        key: "appearance",
        label: "Appearance",
        type: "textarea",
        placement: "sheet",
      },
      {
        key: "traits",
        label: "Traits",
        type: "table",
        placement: "sheet",
        description: "What its members can do, need, or suffer from.",
        columns: [
          { key: "trait", label: "Trait", type: "text" },
          { key: "effect", label: "Effect", type: "text" },
        ],
      },
    ],
  },
  {
    key: "culture",
    name: "Cultures",
    description: "How a people lives: its values, customs, and rituals.",
    icon: "drum",
    color: "#d97706",
    sameAs: ["cultures", "culture"],
    characterField: { key: "culture", label: "Culture" },
    fields: [
      {
        key: "homeland",
        label: "Homeland",
        type: "entity_ref",
        refersTo: "LOCATION",
      },
      {
        key: "language",
        label: "Language",
        type: "entity_ref",
        refersTo: { readyMade: "language" },
      },
      {
        key: "values",
        label: "Values",
        type: "textarea",
        placement: "sheet",
        description: "What its people admire and what they look down on.",
      },
      { key: "taboos", label: "Taboos", type: "textarea", placement: "sheet" },
      {
        key: "rituals",
        label: "Rituals",
        type: "table",
        placement: "sheet",
        columns: [
          { key: "ritual", label: "Ritual", type: "text" },
          { key: "occasion", label: "Occasion", type: "text" },
          { key: "what_happens", label: "What happens", type: "text" },
        ],
      },
    ],
  },
  {
    key: "language",
    name: "Languages",
    description: "The languages of the world, with their words.",
    icon: "book-open",
    color: "#0891b2",
    sameAs: ["languages", "language"],
    fields: [
      {
        key: "comes_from",
        label: "Comes from",
        type: "entity_ref",
        refersTo: { readyMade: "language" },
        description: "The older language it grew out of.",
      },
      {
        key: "script",
        label: "Script",
        type: "text",
        description: "How it is written.",
      },
      {
        key: "sound",
        label: "Sound",
        type: "textarea",
        placement: "sheet",
        description: "How it sounds, and the rules its names follow.",
      },
      {
        key: "words",
        label: "Words",
        type: "table",
        placement: "sheet",
        columns: [
          { key: "word", label: "Word", type: "text" },
          { key: "meaning", label: "Meaning", type: "text" },
          { key: "notes", label: "Notes", type: "text" },
        ],
      },
    ],
  },
  {
    key: "magic_system",
    name: "Magic systems",
    description:
      "How magic works: where it comes from, what it costs, and what it can't do. A school of magic can be part of a larger system.",
    icon: "wand-sparkles",
    color: "#8b5cf6",
    sameAs: [
      "magic-systems",
      "magic-system",
      "schools-of-magic",
      "magic-schools",
    ],
    fields: [
      {
        key: "part_of",
        label: "Part of",
        type: "entity_ref",
        refersTo: { readyMade: "magic_system" },
      },
      ...onSheet("How it works", [
        { key: "source", label: "Source", type: "text" },
        { key: "cost", label: "Cost", type: "textarea" },
        { key: "limits", label: "Limits", type: "textarea" },
      ]),
    ],
  },
  {
    key: "spell",
    name: "Spells and abilities",
    description: "What characters can cast, learn, or do.",
    icon: "sparkles",
    color: "#7c3aed",
    sameAs: ["spells-and-abilities", "spells", "abilities", "skills"],
    fields: [
      {
        key: "magic_system",
        label: "Magic system",
        type: "entity_ref",
        refersTo: { readyMade: "magic_system" },
        description: "The system or school it belongs to.",
      },
      ...onSheet("Basics", [
        {
          key: "type",
          label: "Type",
          type: "select",
          options: ["Attack", "Defense", "Healing", "Support", "Passive"],
        },
        { key: "level", label: "Level", type: "number", min: 0, step: 1 },
        {
          key: "target",
          label: "Target",
          type: "text",
          description: 'e.g. "One enemy" or "Self".',
        },
      ]),
      ...onSheet("Use", [
        {
          key: "cost",
          label: "Cost",
          type: "text",
          description: 'e.g. "20 mana" or "one use a day".',
        },
        {
          key: "cooldown",
          label: "Cooldown",
          type: "number",
          min: 0,
          unit: "s",
        },
        { key: "range", label: "Range", type: "text" },
        { key: "duration", label: "Duration", type: "text" },
      ]),
      ...onSheet("Effect", [
        { key: "power", label: "Damage or healing", type: "text" },
        { key: "effect", label: "Effect", type: "textarea" },
      ]),
      ...onSheet("Ranks", [
        {
          key: "ranks",
          label: "Ranks",
          type: "table",
          description: "What each rank changes.",
          columns: [
            { key: "rank", label: "Rank", type: "text" },
            // A column can't have the key of a field on the same sheet.
            { key: "rank_effect", label: "Effect", type: "text" },
            { key: "rank_cost", label: "Cost", type: "text" },
          ],
        },
      ]),
    ],
  },
  {
    key: "technology",
    name: "Technologies",
    description: "Discoveries and inventions, and what they make possible.",
    icon: "cog",
    color: "#2563eb",
    sameAs: ["technologies", "technology", "inventions", "discoveries"],
    fields: [
      {
        key: "discovered_at",
        label: "Discovered at",
        type: "entity_ref",
        refersTo: "LOCATION",
      },
      ...onSheet("Basics", [
        {
          key: "area",
          label: "Area",
          type: "text",
          description: 'e.g. "Metalwork" or "Medicine".',
        },
        { key: "level", label: "Level", type: "number", min: 0, step: 1 },
      ]),
      ...onSheet("Research", [
        { key: "cost", label: "Cost", type: "text" },
        { key: "time", label: "Time", type: "text" },
      ]),
      ...onSheet("Effect", [
        { key: "effect", label: "Effect", type: "textarea" },
        {
          key: "unlocks",
          label: "Unlocks",
          type: "table",
          description: "The units, buildings, or items it makes possible.",
          columns: [
            { key: "name", label: "Name", type: "text" },
            { key: "what_it_does", label: "What it does", type: "text" },
          ],
        },
      ]),
    ],
  },
];

/**
 * Fields as definitions, with links to ready-made types as the ids of the
 * world's own. A link to one the world doesn't have is left out.
 */
export function readyMadeFields(
  fields: readonly ReadyMadeField[],
  typeIds: ReadonlyMap<ReadyMadeType, string>,
): FieldDefinition[] {
  return fields.flatMap(({ refersTo, ...field }) => {
    if (refersTo === undefined) return [field];
    const entityTypeId =
      refersTo === "LOCATION" ? refersTo : typeIds.get(refersTo.readyMade);
    return entityTypeId === undefined ? [] : [{ ...field, entityTypeId }];
  });
}
