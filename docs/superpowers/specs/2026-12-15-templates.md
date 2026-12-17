# World templates

A world template sets up a new world for a genre: the fields of the built-in
types, custom types with their fields, tags, and the timeline calendar. The
first templates are a fifth edition campaign compatible with the 5e SRD, and a
small fantasy novel template that shows the format is not tied to one game.

## Format

Templates are versioned data in code (`apps/api/src/templates`), checked by
the same field-schema rules as everything else when they are applied.

```ts
interface WorldTemplate {
  key: string; // "5e-campaign"
  version: number; // bumped when the template's content changes
  name: string;
  summary: string; // one line for the picker
  attribution?: string; // licence text shown wherever the template is
  builtInTypes: Partial<
    Record<
      "CHARACTER" | "LOCATION" | "ORGANIZATION",
      { kinds?: string[]; fields: TemplateField[] }
    >
  >;
  customTypes: {
    key: string;
    name: string;
    description: string;
    icon: string;
    color: string;
    fields: TemplateField[];
  }[];
  tags: { name: string; color: string }[];
  timeline?: {
    mode: "standard" | "custom";
    labelPrefix?: string;
    labelSuffix?: string;
  };
  firstEntities: {
    type: "CHARACTER" | "LOCATION" | "ORGANIZATION";
    kind?: string;
    prompt: string;
  }[]; // what the guided setup asks for
}
```

A `TemplateField` is a `FieldDefinition` whose reference target is
`refersTo: "CHARACTER" | … | { customType: key }` in place of a type id, so a
field can point at a custom type the same template creates. Ids are filled in
as the types are created.

## Applying

A template is applied only to a world it has just created. `POST
/templates/:key/worlds` creates the world through `ProjectsService.create`,
unchanged, then applies the template in one ledger batch through the existing
services: `EntityFieldSchemasService.saveSchema` per built-in type,
`EntityTypesService.create` per custom type, `TagsService.create`, and
`ProjectsService.saveTimelineConfig`. The batch is one history entry, and undoing it removes everything the
template made. The
world's own creation stays a separate entry, because a project's creation is
not reversible.

The two steps can't share one transaction: a batch needs an existing project
and can't nest inside another transaction. When the batch fails, the world it
just created is deleted, so a failed request leaves nothing behind.

Nothing new is stored on the project. Each type and field carries its
guidance in its description (for example, how to link a character to the
spells it knows), so the GM can edit it and MCP clients read it through the
existing schema tools.

## Ability modifiers

Fields do not compute values. Storing a score and its modifier separately
would let them disagree, so number fields get a display option,
`abilityModifier`, that shows the 5e modifier, (score − 10) ÷ 2 rounded down,
after the value: "16 (+3)". A second option, `signed`, shows a bonus with its
sign: "+3", "+0", "-1"; the template sets it on the initiative, proficiency,
and spell attack bonuses. A field can't have both. Nothing extra is stored; the
GM can turn either on for any number field. Skill and save bonuses stay with
the player, who knows their proficiencies.

## Sheet placement

A field's `placement` is `summary` (the default) or `sheet`. Summary fields
are shown beside the article, in the workspace rail and the wiki infobox;
sheet fields are shown in the main column, grouped by section, so a full
character sheet doesn't become one long column of numbers in the rail. The
layout comes from field types: ability scores become a row of score boxes,
long text becomes blocks, and everything else becomes a grid of cells. The
workspace shows every sheet field, empty ones as a dash, so a new character's
sheet is visible before anything is filled in; the wiki shows filled fields
only. The 5e template puts a character's Adventurer section and a creature's
Details section in the summary and every other section on the sheet.

## 5e campaign fields

All names and rules terms come from the SRD 5.2.1 (CC-BY-4.0). The
attribution is shown on the templates page, in the guided setup, and in the
docs.

**Characters** (kinds: Player character, NPC)

| Section        | Fields                                                                                                                           |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Adventurer     | Class, Subclass, Level (1–20), Background, Alignment, Experience points, Heroic inspiration, Player (player characters only)     |
| Ability scores | Strength, Dexterity, Constitution, Intelligence, Wisdom, Charisma (1–30, with modifiers)                                         |
| Combat         | Armor class, Initiative bonus, Speed (ft), Hit points max, Hit points current, Temporary hit points, Hit dice, Proficiency bonus |
| Proficiencies  | Saving throws, Skill proficiencies, Skill expertise (the 18 SRD skills), Other proficiencies and training                        |
| Condition      | Conditions (the SRD conditions), Exhaustion level (0–6), Senses, Defenses                                                        |
| Spellcasting   | Spellcasting ability, Spell save DC, Spell attack bonus, Spell slots for levels 1 to 9                                           |
| Wealth         | Copper, Silver, Electrum, Gold, Platinum                                                                                         |
| Features       | Features and traits, Actions                                                                                                     |

Species uses the character's built-in species field.

**Locations** (kinds: City, Town, Village, Dungeon, Wilderness, Plane).
**Organizations** (kinds: Faction, Guild, Religious order, Government), with
an Alignment field.

**Custom types**

| Type      | Fields                                                                                                                                                                                                                              |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Spells    | Spell level, School, Casting time, Range, Components, Material components, Duration, Concentration, Ritual, Spell lists, Homebrew                                                                                                   |
| Equipment | Category, Rarity, Requires attunement, Quantity, Weight (lb), Cost (gp), Damage, Armor class, Properties, Charges, Homebrew                                                                                                         |
| Creatures | Size, Creature type, Alignment, Armor class, Hit points, Hit dice, Speed, Challenge rating, Experience points, six ability scores, Saving throws, Skills, Defenses, Senses, Languages, Traits, Actions, Legendary actions, Homebrew |
| Quests    | Status, Quest giver (character), Location (location), Reward, Recommended level                                                                                                                                                     |
| Sessions  | Session number, Played on, Experience awarded, Quest (quest), Loot                                                                                                                                                                  |

Inventory, known spells, and companions are relationships, so they appear on
both entities' pages and can hold for a period: "Carries" / "Carried by",
"Knows" / "Known by", "Has prepared" / "Prepared by", and "Companion of". GM-only
notes go in the existing secrets field. Every type, field, and option is
editable after setup, so homebrew items, spells, and house-rule fields are
ordinary edits.

Tags: Party, Main quest, Side quest, Villain.

## Stats over time (proposal, not built)

Status changes (`EntityStatus`) already give an entity a value that changes at
timeline events. Field values could follow the same pattern with an
`EntityFieldChange` table: entity, field key, JSON value, an event or a
detached date, and a position for ties. The value of a field at a point in the
story is the latest change at or before it; the value in `customFields` stays
the current one, so every existing reader keeps working. The workspace would
offer "record a change at an event" on a field, the wiki's story cutoff would
pick the value at the cutoff, and level-ups in a campaign would become
timeline events. Expand/migrate/contract: add the table, read through it with
a fallback to `customFields`, then write changes through it.
