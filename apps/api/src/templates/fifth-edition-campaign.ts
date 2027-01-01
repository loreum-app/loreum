import type {
  TemplateCustomType,
  TemplateField,
  TemplateRefTarget,
  WorldTemplate,
} from "@loreum/types";

// Names and rules terms below come from the System Reference Document 5.2.1,
// which Wizards of the Coast licenses under CC-BY-4.0. The licence asks for
// this attribution and no other attribution to Wizards, so the template is
// described only as compatible with fifth edition.
export const SRD_ATTRIBUTION =
  'This work includes material from the System Reference Document 5.2.1 ("SRD 5.2.1") by Wizards of the Coast LLC, available at https://www.dndbeyond.com/srd. The SRD 5.2.1 is licensed under the Creative Commons Attribution 4.0 International License, available at https://creativecommons.org/licenses/by/4.0/legalcode.';

const ABILITIES = [
  "Strength",
  "Dexterity",
  "Constitution",
  "Intelligence",
  "Wisdom",
  "Charisma",
];

const SKILLS = [
  "Acrobatics",
  "Animal Handling",
  "Arcana",
  "Athletics",
  "Deception",
  "History",
  "Insight",
  "Intimidation",
  "Investigation",
  "Medicine",
  "Nature",
  "Perception",
  "Performance",
  "Persuasion",
  "Religion",
  "Sleight of Hand",
  "Stealth",
  "Survival",
];

// Exhaustion has levels, so it is its own field, six tick boxes.
const CONDITIONS = [
  "Blinded",
  "Charmed",
  "Deafened",
  "Frightened",
  "Grappled",
  "Incapacitated",
  "Invisible",
  "Paralyzed",
  "Petrified",
  "Poisoned",
  "Prone",
  "Restrained",
  "Stunned",
  "Unconscious",
];

const ALIGNMENTS = [
  "Lawful Good",
  "Neutral Good",
  "Chaotic Good",
  "Lawful Neutral",
  "Neutral",
  "Chaotic Neutral",
  "Lawful Evil",
  "Neutral Evil",
  "Chaotic Evil",
];

const SPELL_LEVELS = [
  "Cantrip",
  "Level 1",
  "Level 2",
  "Level 3",
  "Level 4",
  "Level 5",
  "Level 6",
  "Level 7",
  "Level 8",
  "Level 9",
];

const SCHOOLS = [
  "Abjuration",
  "Conjuration",
  "Divination",
  "Enchantment",
  "Evocation",
  "Illusion",
  "Necromancy",
  "Transmutation",
];

const CREATURE_TYPES = [
  "Aberration",
  "Beast",
  "Celestial",
  "Construct",
  "Dragon",
  "Elemental",
  "Fey",
  "Fiend",
  "Giant",
  "Humanoid",
  "Monstrosity",
  "Ooze",
  "Plant",
  "Undead",
];

const DAMAGE_TYPES = [
  "Acid",
  "Bludgeoning",
  "Cold",
  "Fire",
  "Force",
  "Lightning",
  "Necrotic",
  "Piercing",
  "Poison",
  "Psychic",
  "Radiant",
  "Slashing",
  "Thunder",
];

const CHALLENGE_RATINGS = [
  "0",
  "1/8",
  "1/4",
  "1/2",
  ...Array.from({ length: 30 }, (_, i) => String(i + 1)),
];

const HOMEBREW: TemplateField = {
  key: "homebrew",
  label: "Homebrew",
  type: "boolean",
  description: "Made for this campaign rather than taken from a rulebook.",
};

/**
 * Fields shown on the sheet in the main column of a record's page. The rest
 * of the template's fields keep the default summary placement beside it.
 */
function onSheet(fields: TemplateField[]): TemplateField[] {
  return fields.map((field) => ({ ...field, placement: "sheet" }));
}

/**
 * The six ability scores as score boxes, each with its calculated modifier,
 * (score - 10) / 2 rounded down, shown inside the box.
 */
function abilityScores(section: string): TemplateField[] {
  return ABILITIES.flatMap((ability): TemplateField[] => {
    const key = ability.toLowerCase();
    return [
      {
        key,
        label: ability,
        type: "number",
        min: 1,
        max: 30,
        step: 1,
        display: "box",
        boxNote: `${key}_modifier`,
        section,
      },
      {
        key: `${key}_modifier`,
        label: `${ability} modifier`,
        type: "calculated",
        formula: `floor((${key} - 10) / 2)`,
        format: "signed",
        section,
      },
    ];
  });
}

/**
 * Spell slots for levels 1 to 9 as tick boxes. Each record stores how many
 * slots it has, since that follows its class and level.
 */
function spellSlots(): TemplateField[] {
  return Array.from({ length: 9 }, (_, i): TemplateField => ({
    key: `spell_slots_${i + 1}`,
    label: `Level ${i + 1} slots`,
    type: "pool",
    poolStyle: "pips",
    section: "Spellcasting",
  }));
}

/**
 * The spellcasting ability's modifier: Intelligence unless the character
 * casts with Wisdom or Charisma.
 */
const SPELLCASTING_MODIFIER =
  'if(spellcasting_ability = "Wisdom", wisdom_modifier, if(spellcasting_ability = "Charisma", charisma_modifier, intelligence_modifier))';

function coins(): TemplateField[] {
  const coinTypes: [key: string, label: string, unit: string][] = [
    ["copper", "Copper", "cp"],
    ["silver", "Silver", "sp"],
    ["electrum", "Electrum", "ep"],
    ["gold", "Gold", "gp"],
    ["platinum", "Platinum", "pp"],
  ];
  return coinTypes.map(([key, label, unit]): TemplateField => ({
    key,
    label,
    type: "number",
    unit,
    min: 0,
    step: 1,
    section: "Wealth",
  }));
}

const CHARACTER_FIELDS: TemplateField[] = [
  {
    key: "class",
    label: "Class",
    type: "text",
    description:
      'The character\'s class, or classes with their levels for a multiclass character, e.g. "Fighter 3 / Wizard 2".',
    section: "Adventurer",
  },
  { key: "subclass", label: "Subclass", type: "text", section: "Adventurer" },
  {
    key: "level",
    label: "Level",
    type: "number",
    min: 1,
    max: 20,
    step: 1,
    description: "Total character level.",
    section: "Adventurer",
  },
  {
    key: "background",
    label: "Background",
    type: "text",
    section: "Adventurer",
  },
  {
    key: "alignment",
    label: "Alignment",
    type: "select",
    options: ALIGNMENTS,
    section: "Adventurer",
  },
  {
    key: "experience_points",
    label: "Experience points",
    type: "number",
    unit: "XP",
    min: 0,
    step: 1,
    section: "Adventurer",
  },
  {
    key: "heroic_inspiration",
    label: "Heroic inspiration",
    type: "boolean",
    section: "Adventurer",
  },
  {
    key: "player",
    label: "Player",
    type: "text",
    description: "Who plays this character at the table.",
    section: "Adventurer",
    kind: "Player character",
  },
  ...onSheet([
    ...abilityScores("Ability scores"),
    {
      key: "armor_class",
      label: "Armor class",
      type: "number",
      min: 0,
      step: 1,
      section: "Combat",
    },
    {
      key: "initiative_bonus",
      label: "Initiative bonus",
      type: "number",
      step: 1,
      format: "signed",
      section: "Combat",
    },
    {
      key: "speed",
      label: "Speed",
      type: "number",
      unit: "ft",
      min: 0,
      step: 5,
      section: "Combat",
    },
    {
      key: "hit_points",
      label: "Hit points",
      type: "pool",
      section: "Combat",
    },
    {
      key: "temporary_hit_points",
      label: "Temporary hit points",
      type: "number",
      min: 0,
      step: 1,
      section: "Combat",
    },
    {
      key: "hit_dice",
      label: "Hit dice",
      type: "text",
      description: 'Hit dice remaining of the total, e.g. "3d10 of 5d10".',
      section: "Combat",
    },
    {
      key: "proficiency_bonus",
      label: "Proficiency bonus",
      type: "calculated",
      formula: "ceil(level / 4) + 1",
      format: "signed",
      description: "From the character's level.",
      section: "Combat",
    },
    {
      key: "death_save_successes",
      label: "Death save successes",
      type: "pool",
      poolStyle: "pips",
      maxFormula: "3",
      section: "Combat",
    },
    {
      key: "death_save_failures",
      label: "Death save failures",
      type: "pool",
      poolStyle: "pips",
      maxFormula: "3",
      section: "Combat",
    },
    {
      key: "attacks",
      label: "Attacks",
      type: "table",
      columns: [
        { key: "name", label: "Name", type: "text" },
        {
          key: "attack_bonus",
          label: "Attack bonus",
          type: "number",
          format: "signed",
        },
        { key: "damage", label: "Damage", type: "dice" },
        {
          key: "damage_type",
          label: "Damage type",
          type: "select",
          options: DAMAGE_TYPES,
        },
        { key: "notes", label: "Notes", type: "text" },
      ],
      section: "Combat",
    },
    {
      key: "saving_throws",
      label: "Saving throw proficiencies",
      type: "multi_select",
      options: ABILITIES,
      section: "Proficiencies",
    },
    {
      key: "skill_proficiencies",
      label: "Skill proficiencies",
      type: "multi_select",
      options: SKILLS,
      section: "Proficiencies",
    },
    {
      key: "skill_expertise",
      label: "Skill expertise",
      type: "multi_select",
      options: SKILLS,
      description:
        "Skills where the character adds double their proficiency bonus.",
      section: "Proficiencies",
    },
    {
      key: "passive_perception",
      label: "Passive Perception",
      type: "calculated",
      formula:
        '10 + wisdom_modifier + if(has(skill_proficiencies, "Perception"), proficiency_bonus, 0) + if(has(skill_expertise, "Perception"), proficiency_bonus, 0)',
      section: "Proficiencies",
    },
    {
      key: "other_proficiencies",
      label: "Other proficiencies and training",
      type: "textarea",
      description: "Armor, weapons, tools, and languages.",
      section: "Proficiencies",
    },
    {
      key: "conditions",
      label: "Conditions",
      type: "multi_select",
      options: CONDITIONS,
      section: "Condition",
    },
    {
      key: "exhaustion",
      label: "Exhaustion",
      type: "pool",
      poolStyle: "pips",
      maxFormula: "6",
      section: "Condition",
    },
    {
      key: "senses",
      label: "Senses",
      type: "text",
      description: 'e.g. "Darkvision 60 ft".',
      section: "Condition",
    },
    {
      key: "defenses",
      label: "Defenses",
      type: "textarea",
      description: "Resistances, immunities, and vulnerabilities.",
      section: "Condition",
    },
    {
      key: "spellcasting_ability",
      label: "Spellcasting ability",
      type: "select",
      options: ["Intelligence", "Wisdom", "Charisma"],
      section: "Spellcasting",
    },
    {
      key: "spell_save_dc",
      label: "Spell save DC",
      type: "calculated",
      formula: `8 + proficiency_bonus + ${SPELLCASTING_MODIFIER}`,
      description:
        "From the proficiency bonus and the spellcasting ability's modifier.",
      section: "Spellcasting",
    },
    {
      key: "spell_attack_bonus",
      label: "Spell attack bonus",
      type: "number",
      step: 1,
      format: "signed",
      section: "Spellcasting",
    },
    ...spellSlots(),
    ...coins(),
    {
      key: "features_and_traits",
      label: "Features and traits",
      type: "textarea",
      description: "Class features, species traits, and feats.",
      section: "Features",
    },
    {
      key: "actions",
      label: "Actions",
      type: "textarea",
      description:
        "Actions beyond the attacks table, such as spells cast and special moves.",
      section: "Features",
    },
  ]),
];

const SPELL_FIELDS: TemplateField[] = [
  {
    key: "spell_level",
    label: "Spell level",
    type: "select",
    options: SPELL_LEVELS,
  },
  { key: "school", label: "School", type: "select", options: SCHOOLS },
  {
    key: "casting_time",
    label: "Casting time",
    type: "text",
    description: 'e.g. "Action", "Bonus Action", "1 minute".',
  },
  { key: "range", label: "Range", type: "text" },
  {
    key: "components",
    label: "Components",
    type: "multi_select",
    options: ["Verbal", "Somatic", "Material"],
  },
  {
    key: "material_components",
    label: "Material components",
    type: "text",
  },
  { key: "duration", label: "Duration", type: "text" },
  { key: "concentration", label: "Concentration", type: "boolean" },
  { key: "ritual", label: "Ritual", type: "boolean" },
  {
    key: "spell_lists",
    label: "Spell lists",
    type: "text",
    description: 'The classes that can learn it, e.g. "Sorcerer, Wizard".',
  },
  HOMEBREW,
];

const EQUIPMENT_FIELDS: TemplateField[] = [
  {
    key: "category",
    label: "Category",
    type: "select",
    options: [
      "Weapon",
      "Armor",
      "Shield",
      "Adventuring gear",
      "Tool",
      "Ammunition",
      "Potion",
      "Scroll",
      "Ring",
      "Rod",
      "Staff",
      "Wand",
      "Wondrous item",
      "Treasure",
      "Mount or vehicle",
    ],
  },
  {
    key: "rarity",
    label: "Rarity",
    type: "select",
    options: [
      "Mundane",
      "Common",
      "Uncommon",
      "Rare",
      "Very rare",
      "Legendary",
      "Artifact",
    ],
  },
  {
    key: "requires_attunement",
    label: "Requires attunement",
    type: "boolean",
  },
  { key: "quantity", label: "Quantity", type: "number", min: 0, step: 1 },
  { key: "weight", label: "Weight", type: "number", unit: "lb", min: 0 },
  { key: "cost", label: "Cost", type: "number", unit: "gp", min: 0 },
  {
    key: "damage",
    label: "Damage",
    type: "text",
    description: 'Weapons: e.g. "1d8 Slashing".',
  },
  {
    key: "armor_class",
    label: "Armor class",
    type: "text",
    description: 'Armor and shields: e.g. "14 + Dex modifier (max 2)" or "+2".',
  },
  {
    key: "properties",
    label: "Properties",
    type: "text",
    description: 'e.g. "Finesse, Light, Thrown (Range 20/60)".',
  },
  { key: "charges", label: "Charges", type: "number", min: 0, step: 1 },
  HOMEBREW,
];

const CREATURE_FIELDS: TemplateField[] = [
  {
    key: "saving_throws",
    label: "Saving throws",
    type: "text",
    description: 'e.g. "Dex +5, Wis +3".',
    section: "Details",
  },
  {
    key: "skills",
    label: "Skills",
    type: "text",
    description: 'e.g. "Perception +4, Stealth +6".',
    section: "Details",
  },
  {
    key: "defenses",
    label: "Defenses",
    type: "textarea",
    description:
      "Damage resistances, immunities, and vulnerabilities, and condition immunities.",
    section: "Details",
  },
  { key: "senses", label: "Senses", type: "text", section: "Details" },
  { key: "languages", label: "Languages", type: "text", section: "Details" },
  ...onSheet([
    {
      key: "size",
      label: "Size",
      type: "select",
      options: ["Tiny", "Small", "Medium", "Large", "Huge", "Gargantuan"],
      section: "Stat block",
    },
    {
      key: "creature_type",
      label: "Creature type",
      type: "select",
      options: CREATURE_TYPES,
      section: "Stat block",
    },
    {
      key: "alignment",
      label: "Alignment",
      type: "select",
      options: [...ALIGNMENTS, "Unaligned"],
      section: "Stat block",
    },
    {
      key: "armor_class",
      label: "Armor class",
      type: "number",
      min: 0,
      step: 1,
      section: "Stat block",
    },
    {
      key: "hit_points",
      label: "Hit points",
      type: "pool",
      section: "Stat block",
    },
    {
      key: "hit_dice",
      label: "Hit dice",
      type: "dice",
      description: 'e.g. "7d8+14".',
      section: "Stat block",
    },
    {
      key: "speed",
      label: "Speed",
      type: "text",
      description: 'e.g. "30 ft, Fly 60 ft".',
      section: "Stat block",
    },
    {
      key: "challenge_rating",
      label: "Challenge rating",
      type: "select",
      options: CHALLENGE_RATINGS,
      section: "Stat block",
    },
    {
      key: "experience_points",
      label: "Experience points",
      type: "number",
      unit: "XP",
      min: 0,
      step: 1,
      section: "Stat block",
    },
    ...abilityScores("Ability scores"),
  ]),
  ...onSheet([
    {
      key: "traits",
      label: "Traits",
      type: "textarea",
      section: "Traits and actions",
    },
    {
      key: "actions",
      label: "Actions",
      type: "textarea",
      section: "Traits and actions",
    },
    {
      key: "legendary_actions",
      label: "Legendary actions",
      type: "textarea",
      section: "Traits and actions",
    },
    { ...HOMEBREW, section: "Traits and actions" },
  ]),
];

/** The session log, whose Quest field refers to `refersTo`. */
function sessionsType(refersTo: TemplateRefTarget): TemplateCustomType {
  return {
    key: "sessions",
    name: "Sessions",
    description:
      "A log of the sessions played: what happened goes in the description, and what only the GM knows in secrets.",
    icon: "dices",
    color: "#64748b",
    fields: [
      {
        key: "session_number",
        label: "Session number",
        type: "number",
        min: 1,
        step: 1,
      },
      { key: "played_on", label: "Played on", type: "date" },
      {
        key: "experience_awarded",
        label: "Experience awarded",
        type: "number",
        unit: "XP",
        min: 0,
        step: 1,
      },
      {
        key: "quest",
        label: "Quest",
        type: "entity_ref",
        refersTo,
      },
      { key: "loot", label: "Loot", type: "textarea" },
    ],
  };
}

export const FIFTH_EDITION_CAMPAIGN: WorldTemplate = {
  key: "5e-campaign",
  version: 3,
  name: "5e campaign",
  summary:
    "A tabletop campaign compatible with fifth edition and the 5e SRD: character sheets, spells, equipment, creatures, quests, and sessions.",
  attribution: SRD_ATTRIBUTION,
  worldKind: "TABLETOP",
  builtInTypes: {
    CHARACTER: {
      kinds: ["Player character", "NPC"],
      fields: CHARACTER_FIELDS,
    },
    LOCATION: {
      kinds: ["City", "Town", "Village", "Dungeon", "Wilderness", "Plane"],
      fields: [],
    },
    ORGANIZATION: {
      kinds: ["Faction", "Guild", "Religious order", "Government"],
      fields: [
        {
          key: "alignment",
          label: "Alignment",
          type: "select",
          options: ALIGNMENTS,
        },
      ],
    },
  },
  customTypes: [
    {
      key: "spells",
      readyMade: "spell",
      name: "Spells",
      description:
        'Spells, including homebrew ones. Link a character to a spell with a "Knows" relationship (read back as "Known by"), or "Has prepared" ("Prepared by") for prepared spells.',
      icon: "sparkles",
      color: "#8b5cf6",
      fields: SPELL_FIELDS,
    },
    {
      key: "equipment",
      name: "Equipment",
      description:
        'Weapons, armor, gear, and magic items, including homebrew ones. Give a character an item with a "Carries" relationship (read back as "Carried by").',
      icon: "backpack",
      color: "#d97706",
      fields: EQUIPMENT_FIELDS,
    },
    {
      key: "creatures",
      name: "Creatures",
      description:
        'Monsters and other creatures, with their stat blocks. A companion or familiar is linked to its character with a "Companion of" relationship.',
      icon: "skull",
      color: "#dc2626",
      fields: CREATURE_FIELDS,
      // Stat blocks stay with the GM until they choose otherwise, as NPCs' do.
      showSheetOnWiki: false,
      actsAsCharacter: true,
    },
    sessionsType("QUEST"),
  ],
  tags: [
    { name: "Party", color: "#2563eb" },
    { name: "Main quest", color: "#059669" },
    { name: "Side quest", color: "#0891b2" },
    { name: "Villain", color: "#dc2626" },
  ],
  relationships: [
    {
      label: "Carries",
      targetLabel: "Carried by",
      from: "a character",
      to: "an Equipment entity",
      description: "The character's inventory.",
    },
    {
      label: "Knows",
      targetLabel: "Known by",
      from: "a character",
      to: "a Spells entity",
      description: "A spell the character knows.",
    },
    {
      label: "Has prepared",
      targetLabel: "Prepared by",
      from: "a character",
      to: "a Spells entity",
      description: "A spell the character has prepared.",
    },
    {
      label: "Companion of",
      targetLabel: "Companion",
      from: "a Creatures entity or a character",
      to: "a character",
      description: "A companion, familiar, mount, or sidekick.",
    },
  ],
  timeline: null,
  firstEntities: [
    {
      type: "CHARACTER",
      kind: "Player character",
      prompt: "Who is in the party?",
      placeholder: "Type a name, then press Enter",
    },
    {
      type: "LOCATION",
      kind: "Town",
      prompt: "Where does the adventure start?",
      placeholder: "Type a place, then press Enter",
    },
    {
      type: "ORGANIZATION",
      kind: "Faction",
      prompt: "Which factions are at play?",
      placeholder: "Type a faction, then press Enter",
    },
  ],
};

/** Quests as a custom type, for worlds without quests of their own. */
const QUESTS_TYPE: TemplateCustomType = {
  key: "quests",
  name: "Quests",
  description: "Quests the party can take on, and how they ended.",
  icon: "scroll",
  color: "#059669",
  fields: [
    {
      key: "status",
      label: "Status",
      type: "select",
      options: ["Rumored", "Active", "Completed", "Failed", "Abandoned"],
    },
    {
      key: "quest_giver",
      label: "Quest giver",
      type: "entity_ref",
      refersTo: "CHARACTER",
    },
    {
      key: "location",
      label: "Location",
      type: "entity_ref",
      refersTo: "LOCATION",
    },
    { key: "reward", label: "Reward", type: "text" },
    {
      key: "recommended_level",
      label: "Recommended level",
      type: "text",
      description: 'e.g. "3-5".',
    },
  ],
};

/**
 * The template for worlds that can't have quests: stories, and every world
 * while quests are turned off. Its quests are records of a custom type.
 * POST /quests/import recognises the type by these field keys.
 */
export const FIFTH_EDITION_CAMPAIGN_WITHOUT_QUESTS: WorldTemplate = {
  ...FIFTH_EDITION_CAMPAIGN,
  version: 2,
  customTypes: FIFTH_EDITION_CAMPAIGN.customTypes.flatMap((type) =>
    type.key === "sessions"
      ? [QUESTS_TYPE, sessionsType({ customType: "quests" })]
      : [type],
  ),
};
