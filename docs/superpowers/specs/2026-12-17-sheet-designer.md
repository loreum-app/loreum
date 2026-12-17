# Sheet designer (0.13.0)

Status: design for the owner's approval. No code has been written.

## Why

0.12.0 shipped a character sheet for fifth edition: custom fields placed on a sheet in the main column, ability scores shown with their modifiers, and a 5e world template. 0.13.0 lets a world's authors lay out a sheet for any game and any type of record. Warhammer 40,000, StarCraft, Star Citizen, and World of Warcraft guide which capabilities the sheet needs: weapon profile tables, damage per second, cargo and hardpoints, and health and mana pools. Loreum ships no types, fields, or data for those games; authors build such sheets themselves with the capabilities below. Game designers balancing their own games are a second audience alongside GMs and novelists.

## Who uses it

- **A GM** keeps player characters, NPCs, and monsters with their stats, and starts from the 5e template.
- **A game designer** models units and weapons, and wants derived numbers such as damage per second or expected hits to update when a base number changes.
- **A novelist** writing military science fiction gives ships and weapons a short spec sheet that the public wiki shows.
- **An MCP client** fills in sheets from a rulebook or a design document, so every sheet value must be readable and writable through the MCP tools.

## Scope

- Sheets on every type: characters, locations, organizations, and custom types. A "Ships" type gets a ship sheet.
- Numbers that show their meaning: units (m/s, SCU, ″), decimals, percentages, signed bonuses, and rolls to beat such as 3+.
- Dice expressions (2d6+1, D6) as one value type among others. Loreum does not roll them.
- Pools with a current and a maximum (health, shields, mana, fuel, ammo), shown as a bar, as tick boxes (pips), or as "31 / 45".
- Tables with author-defined columns: weapon profiles, attacks, inventory, loadouts, hardpoints. A column can link to a record, such as the weapon fitted to a hardpoint.
- Calculated values from a small formula language: DPS from damage and cooldown, a 5e modifier from its score, a total cost from a table.
- A designer page for a type's fields and sheet layout, with a live preview.
- The 5e template's character and creature fields, rebuilt with pools, tick boxes, and calculated values.

Out of scope for 0.13.0 is listed at the end.

## What exists today

A 0.12 sheet is a set of custom fields with `placement: "sheet"`.

- Field definitions are JSON in `entity_field_schemas.fieldSchema` (built-in types) and `item_types.fieldSchema` (custom types). `FieldDefinition` is in `packages/types/src/entity-types/types.ts`, and `apps/api/src/entity-field-schemas/field-schema.ts` validates schemas (`prepareFieldSchema`) and values (`mergeCustomFields`).
- Values are JSON keyed by field key in `characters.customFields`, `locations.customFields`, `organizations.customFields`, and `items.fields`. Values of removed fields stay stored and are listed as retired.
- `apps/web/components/fields/field-sheet.tsx` lays out a sheet from field types: ability scores as score boxes, long text as blocks, everything else as cells. `components/workspace/sheet-section.tsx` collapses a blank sheet to one line. The workspace and the wiki (`components/wiki/parts.tsx`) share `FieldSheet`.
- `abilityModifier` and `signed` are display options on number fields. Nothing is computed or stored beyond the score.
- `packages/references/src/field-values.ts` formats values the same way for the web app and the change history.
- Schema and value changes already go through `AuditLedgerService`, so they appear in history and can be undone.
- The MCP `entities` and `entity_types` tools write values and schemas, and `get_entity` returns values described by `describeFields`.
- The public wiki returns the schema and stored values (`public-wiki.service.ts`), with fields of other kinds removed. Custom field values are not searched.

The design extends these pieces. It adds no table, service, queue, or dependency.

## Worked examples

These are capability tests: sheets an author could build with the designer, used to check that the design covers each game's needs and reused as test fixtures. None of them ships in code, and Loreum ships no types, fields, or data for these games. The numbers are illustrative.

### Warhammer 40,000 unit

Type "Units", kind "Infantry". Sheet:

- Profile, as score boxes: Movement 6″ (number, unit ″), Toughness 4, Save 3+ (number, roll to beat), Wounds 2, Leadership 6+ (roll to beat), Objective control 2.
- Wounds remaining: a pool shown as pips, with its maximum calculated from Wounds (`maxFormula: "wounds"`), 2 of 2.
- Weapons, a table:

| Weapon (text)       | Type (select) | Range (″) | A   | BS/WS (3+) | S   | AP (signed) | D (dice) | Abilities (text) | Expected hits (calc) |
| ------------------- | ------------- | --------- | --- | ---------- | --- | ----------- | -------- | ---------------- | -------------------- |
| Bolt rifle          | Ranged        | 24        | 2   | 3+         | 4   | −1          | 1        | Assault, Heavy   | 1.33                 |
| Lascannon           | Ranged        | 48        | 1   | 3+         | 12  | −3          | D6+1     |                  | 0.67                 |
| Close combat weapon | Melee         |           | 3   | 3+         | 4   | 0           | 1        |                  | 2                    |

The columns' keys are `weapon`, `type`, `range`, `attacks`, `skill`, `strength`, `armour_penetration`, `damage`, `abilities`, and `expected_hits`. Expected hits is `attacks * (7 - skill) / 6`. A sheet-level calculated value "Expected ranged damage" is `sum(weapons.expected_damage)`, where the table has another calculated column `expected_damage = expected_hits * expected(damage)`, and `expected(D6+1)` is 4.5.

### StarCraft unit

Type "Units", kind "Protoss". Sheet:

- Shields: pool, bar, 50 / 50. Hit points: pool, bar, 100 / 100. Armor: 1.
- Cost: Minerals 100, Supply 2, Build time 27 (unit s).
- Attacks, a table: Name, Damage, Hits, Cooldown (s, 2 decimals), Range, Targets (multi-select), DPS (calculated, `damage * hits / cooldown`, 1 decimal).

| Name       | Damage | Hits | Cooldown | Range | Targets | DPS  |
| ---------- | ------ | ---- | -------- | ----- | ------- | ---- |
| Psi blades | 8      | 2    | 0.86 s   | 0.1   | Ground  | 18.6 |

- Total DPS: calculated, `sum(attacks.dps)`.

### Star Citizen ship

Two custom types. "Ship weapons" has Size (select S1 to S10), Alpha damage, Fire rate (unit rpm), and DPS (calculated, `alpha_damage * fire_rate / 60`, 1 decimal). A mass driver with alpha 130 at 400 rpm shows DPS 866.7.

"Ships" has:

- Cargo 46 SCU, SCM speed 205 m/s, Crew 2.
- Shields: pool, bar, 3 840 / 3 840. Quantum fuel: pool, bar.
- Hardpoints, a table: Hardpoint (text), Size (select), Mount (select Fixed, Gimbal, Turret), Weapon (link to a Ship weapons record), DPS (calculated, `weapon.dps`).

| Hardpoint | Size | Mount  | Weapon         | DPS   |
| --------- | ---- | ------ | -------------- | ----- |
| Nose      | S3   | Gimbal | Mass driver S3 | 866.7 |
| Left wing | S3   | Gimbal | Mass driver S3 | 866.7 |

- Total DPS: calculated, `sum(hardpoints.dps)`, shows 1 733.3. The weapon's stats stay on the weapon record; the ship shows them only through these two formulas.

### World of Warcraft character

Character kind "Player character":

- Level 70, Item level 615 (calculated, `round(average(gear.item_level))`).
- Stamina 9 200, Intellect 11 400.
- Health: pool with a calculated maximum, `stamina * 20`, so it reads 184 000 / 184 000 when full.
- Mana: pool, bar, 250 000 / 250 000.
- Critical strike 25.3% and Haste 18.0% (percent, 1 decimal).
- Gear, a table: Slot (select), Item (link to an "Equipment" record), Item level.

### Fifth edition, expressed in the new model

Version 2 of the 5e template's character fields, which new worlds made from the template get:

- Strength 16: a number shown as a score box, with the calculated `strength_modifier` (`floor((strength - 10) / 2)`, signed) shown under the score. Likewise for the other five abilities.
- Proficiency bonus: calculated from Level, `ceil(level / 4) + 1`.
- Hit points: pool, bar. Temporary hit points: number.
- Spell slots for levels 1 to 9: pools shown as pips. Death saves: two pools of 3 pips, successes and failures. Exhaustion: pool of 6 pips.
- Spell save DC: calculated, `8 + proficiency_bonus + if(spellcasting_ability = "Wisdom", wisdom_modifier, if(spellcasting_ability = "Charisma", charisma_modifier, intelligence_modifier))`.
- Passive Perception: `10 + wisdom_modifier + if(has(skill_proficiencies, "Perception"), proficiency_bonus, 0) + if(has(skill_expertise, "Perception"), proficiency_bonus, 0)`.
- Attacks, a table: Name, Attack bonus (signed), Damage (dice), Damage type (select), Notes. The Actions text block stays for everything else.
- Coins, armor class, speed, conditions, and proficiencies stay as they are.

## Data model

### Decision: a sheet is still a type's field schema

The layout is the ordered field list: each field has a section, a placement, and a display option. The designer edits that list. A separate "sheet layout" record per type would duplicate the field order and sections the schema already holds, and every reader (wiki, MCP, history, export) would need to read both. Keeping one list means every existing reader keeps working, and new field types are the only additions those readers must learn.

No database migration is needed. Schemas and values are already JSON columns.

### Field definitions

`FieldDefinition` gains four types and a few options.

```ts
type FieldType =
  | "text"
  | "textarea"
  | "number"
  | "boolean"
  | "select"
  | "multi_select"
  | "date"
  | "url"
  | "entity_ref"
  | "dice" // new: a dice expression such as "2d6+1" or "D6"
  | "pool" // new: a current value and a maximum
  | "table" // new: rows with the columns below
  | "calculated"; // new: a formula; never stored per record

type NumberFormat = "plain" | "signed" | "percent" | "target";

interface FieldDefinition {
  // ...existing: key, label, type, options, entityTypeId, required,
  // description, unit, min, max, step, section, placement, kind

  /** number, calculated, table columns: how the number reads. Replaces `signed`. */
  format?: NumberFormat;
  /** number, calculated, pool: digits shown after the point, 0 to 6. Display only. */
  decimals?: number;
  /** number, calculated: "box" is a large score box; "cell" (default) a grid cell. */
  display?: "cell" | "box";
  /** A box's second line: the key of a calculated field, such as strength_modifier. */
  boxNote?: string;

  /** pool: "bar" (default), "pips" (tick boxes, max 30), or "count" ("31 / 45"). */
  poolStyle?: "bar" | "pips" | "count";
  /** pool: a formula for the maximum; the record then stores only `current`. */
  maxFormula?: string;

  /** calculated, and calculated table columns. */
  formula?: string;

  /** table: the columns, in order. */
  columns?: TableColumn[];

  /** Legacy, accepted on input and converted (see Migration). */
  abilityModifier?: boolean;
  signed?: boolean;
}

interface TableColumn {
  key: string;
  label: string;
  type:
    | "text"
    | "number"
    | "dice"
    | "select"
    | "multi_select"
    | "boolean"
    | "entity_ref"
    | "calculated";
  options?: string[];
  entityTypeId?: string;
  unit?: string;
  format?: NumberFormat;
  decimals?: number;
  min?: number;
  max?: number;
  formula?: string;
}
```

Rules added to `prepareFieldSchema`:

- Options apply only to the types listed in their comments, as `unit`, `min`, and `max` already do.
- A table is always on the sheet. It has 1 to 20 columns with unique keys, and a column key may not equal a field key of the same type, so a bare name in a formula has one meaning.
- `boxNote` names a calculated field of the same type and kind. The sheet shows that field inside the box and not again as its own cell.
- A pool with `poolStyle: "pips"` has a maximum of at most 30.
- Every formula parses, references fields that exist, and takes part in no cycle (see Formulas).

### Number formats

| Format  | Stored | Shown   | Typed by the author |
| ------- | ------ | ------- | ------------------- |
| plain   | 205    | 205 m/s | 205                 |
| signed  | -1     | −1      | -1 or −1            |
| percent | 0.253  | 25.3%   | 25.3 or 25.3%       |
| target  | 3      | 3+      | 3 or 3+             |

Percentages are stored as fractions, as spreadsheets store them, so a formula such as `damage * (1 + crit_chance)` gives the right answer without dividing by 100. The MCP tool descriptions say so with an example. `min` and `max` on a percent field are fractions as well, and the designer shows them as percentages.

A unit that is one symbol character (″, °, %) is written against the number ("6″"). Any other unit has a space before it ("205 m/s").

### Values per record

Values stay in `customFields` and `items.fields`, keyed by field key.

| Type       | Stored value                                                                       |
| ---------- | ---------------------------------------------------------------------------------- |
| dice       | `"2d6+1"`, `"D6"`, or `"3"`, trimmed, as typed                                     |
| pool       | `{ "current": 31, "max": 45 }`; `{ "current": 31 }` when the maximum is calculated |
| table      | `[{ "id": "r8k2", "cells": { "weapon": "Bolt rifle", "range": 24 } }]`             |
| calculated | nothing; a write is refused                                                        |

Dice must match `^(\d+|\d*[dD]\d+([+-]\d+)?)$`. A pool's current must be between 0 and its maximum when it is written. Row ids are short random strings, unique within the table, kept across edits so that history and concurrent edits can address a row. A table holds at most 200 rows, and a text cell at most 1 000 characters.

Writes keep the existing merge-by-key rule and extend it inside the new types:

- A pool value merges over the stored pool, so `{ "current": 20 }` changes only the current value.
- A table value is either a full list of rows, which replaces the table, or an object of row changes: `{ "add": [...], "update": [{ "id": "r8k2", "cells": { "range": 30 } }], "remove": ["r9x1"] }`. Updated cells merge by column key, and `null` clears a cell. Rows added without an id get one.

The web form sends only the fields that changed, as it does today, and saves one section at a time (see the record page). The row-change form lets MCP clients edit one row of a long table without resending the rest.

## Formulas

### Language

A formula is a short expression over the record's values.

```
expression := comparison
comparison := sum ( ("=" | "!=" | "<" | "<=" | ">" | ">=") sum )?
sum        := product ( ("+" | "-") product )*
product    := unary ( ("*" | "/") unary )*
unary      := "-" unary | primary
primary    := number | "string" | reference | call | "(" expression ")"
reference  := name | name "." name
call       := name "(" expression ( "," expression )* ")"
```

- **References.** A bare name is a field of the record, or in a table's calculated column, a column of the same row. `table.column` names a column of a table field, for use in aggregates. `link.field` reads a field of the record that an entity_ref field or column links to, such as `weapon.dps`.
- **Functions:** `floor`, `ceil`, `round(x, digits?)`, `min`, `max`, `abs`, `if(condition, then, else)`, `and`, `or`, `not`, `has(multi_select, "Option")`, `ifempty(x, fallback)`, `expected(dice)` (the average roll: 2d6+1 is 8), and the table aggregates `sum`, `count`, `average`, `min`, and `max` over `table.column`.
- **Values** are numbers, text (select values), booleans, empty, or an error. A pool reads as its current value, and `hit_points.max` reads its maximum. A target "3+" reads as 3, and a percentage as its fraction.
- **Empty values.** Arithmetic with an empty value gives an empty result, which shows as a dash, so a new unit with no cooldown shows DPS as a dash. Aggregates skip empty cells; `sum` and `count` of no rows are 0, and `average` of no rows is empty. A comparison with an empty value is empty, and `if` with an empty condition is empty. `ifempty(x, 0)` treats a blank as zero where the author wants that.
- **Errors** are division by zero, a stored value of the wrong kind (a legacy string in a number field), and a reference that no longer resolves after an undo or a change to a linked type. An error shows as a dash with a warning in the workspace, and as a dash on the wiki. MCP returns it as `error` with a sentence such as "Cooldown is 0, so DPS can't be divided by it."

### Decisions

- **Formulas are stored as text with field keys** (`damage * hits / cooldown`). The designer shows labels and inserts keys from a picker, so authors rarely type a key, and keys are already lowercase words that read well.
- **A hand-written parser and evaluator, with no `eval`, `Function`, or third-party expression library.** The grammar is small, and Loreum needs its own reference resolution and dependency extraction. General expression libraries bring a much larger surface for a feature that takes untrusted input from every author and MCP client. The parser limits a formula to 500 characters and 32 levels of nesting.
- **One hop through links.** `weapon.dps` may read the linked record's stored fields and its calculated fields that themselves read no links. A formula can't reach two links away. This covers hardpoints, gear, and loadouts, and it bounds the work per read to one batched load of linked records.
- **Kinds.** A formula applies to the records its field applies to. A field with no kind may not read a field that belongs to one kind, because every other record would always get an empty result.
- **Cycles are refused at save.** The schema validator builds the dependency graph of every calculated field, calculated column, pool maximum, and box note in the type, and refuses a cycle with the loop by label: "DPS uses Attack speed, which uses DPS."
- **Cross-type references.** Saving a type refuses to remove a field that another type's formula reads through a link, and names that formula: "Ships › Hardpoints › DPS reads Ship weapons › DPS." Other changes to the linked type, such as changing that field to text, give an error value at read time, and the designer of the reading type lists it under Problems.

### Values from linked records

A linked record's stats stay on that record. Loreum never copies them onto the record that links to it, so a ship fitted with a mass driver does not gain the mass driver's fields. A sheet uses a linked record's values only where its author writes a formula that reads them, for example:

- a column that shows the fitted weapon's DPS (`weapon.dps`);
- a total that adds up the fitted weapons (`sum(hardpoints.dps)`);
- a buff or nerf, such as a shield generator that adds 10% to the ship's shields: a Components table with a calculated column `bonus = component.shield_bonus`, and the ship's shield maximum `base_shields * (1 + sum(components.bonus))`.

Those values update as soon as the linked record changes, because they are computed on every read. A sheet whose formulas read nothing from its links is unaffected by changes to the linked records. The owner confirmed this behavior.

### Where values are computed

The evaluator is a pure module, `packages/references/src/formula.ts`, beside `field-values.ts`, which already holds value formatting shared by the web app and the API.

- **The API computes every calculated value on read** and returns them with the stored values, in the workspace REST responses, the public wiki responses, and MCP `get_entity`. Linked records' values are loaded in one query per read. The wiki receives the results and never receives the fields of a linked record.
- **The web app runs the same evaluator while editing**, so a changed cooldown updates DPS in the form before it is saved. Linked records' values come from the last read.
- **Nothing calculated is stored.** A calculated value can't disagree with its inputs, and a change to a weapon shows on every ship at once without a fan-out job.

Responses gain a `calculated` map:

```json
{
  "calculated": {
    "total_dps": { "value": 1733.3, "display": "1 733.3" },
    "hardpoints": {
      "rows": { "r8k2": { "dps": { "value": 866.7, "display": "866.7" } } }
    },
    "cargo_per_crew": {
      "value": null,
      "display": "",
      "error": "Crew is 0, so Cargo can't be divided by it."
    }
  }
}
```

## Visibility, wiki, and players

- The wiki shows filled sheet fields as it does now, including pools, tables, and calculated values.
- A link in a table cell to a record the reader can't see (hidden by the story cutoff today, or by the restrictions in the collaboration design) shows as a dash, and every formula that reads through that link treats it as empty. The wiki therefore never shows a number derived from a record the reader can't see.
- A calculated value is shown to a reader only when every field it reads is visible to that reader. This applies the collaboration design's `restrictedFields` to calculated values, so a restricted "True strength" can't be worked out from a visible "Attack bonus".
- Under the collaboration design, a player edits values on their assigned characters' sheets. Only authors open the designer.
- Values are the current values. Values as of the story cutoff need the "stats over time" proposal in the templates spec and are out of scope.

## Designer

The designer is a page, `app/projects/[slug]/entities/<type>/design`, for built-in and custom types. It edits all of a type's fields, summary and sheet, and replaces `entity-field-schema-dialog.tsx`. The dialog's row model and validation move into the page. The owner's direction that a new world should not be a modal applies here as well: a sheet with tables and formulas needs room for a field list, settings, and a preview at once. The type list's "Fields" button opens the page.

### Desktop

```
┌ Units › Fields and sheet ──────────────────────────────────────────────────── [Save] ┐
│ FIELDS                                  │ [Settings] [Preview]   Preview as: Zealot ▾│
│                                         │                                            │
│ Summary (beside the article)            │  Attacks · Table                           │
│   ⋮⋮ Faction         Select             │  Label    [Attacks          ]              │
│   ⋮⋮ Role            Text               │  Section  [Offense        ▾]               │
│                                         │                                            │
│ Sheet                                   │  Columns                                   │
│   ▾ Defense                             │   ⋮⋮ Name       Text                        │
│     ⋮⋮ Shields       Pool · bar         │   ⋮⋮ Damage     Number                      │
│     ⋮⋮ Hit points    Pool · bar         │   ⋮⋮ Hits       Number                      │
│     ⋮⋮ Armor         Number             │   ⋮⋮ Cooldown   Number · s · 2 decimals     │
│   ▾ Offense                             │   ⋮⋮ DPS        Calculated        [edit]    │
│   ▸ ⋮⋮ Attacks       Table · 6 columns  │   + Add column                             │
│     ⋮⋮ Total DPS     Calculated         │                                            │
│   ▾ Cost                                │  Problems                                  │
│     ⋮⋮ Minerals      Number             │   None                                     │
│                                         │                                            │
│ + Add field    + Add section            │                                            │
└─────────────────────────────────────────┴────────────────────────────────────────────┘
```

Fields drag between sections and between summary and sheet. Selecting a field shows its settings in the right pane; the Preview tab renders the sheet with a chosen record's values, or sample values when the type has no records. The Section box from 0.12 stays and suggests the sections the type already uses.

### Formula editor

```
┌ DPS · Calculated column ───────────────────────────────────────┐
│ Formula                                                        │
│ ┌────────────────────────────────────────────────────────────┐ │
│ │ damage * hits / cooldown                                   │ │
│ └────────────────────────────────────────────────────────────┘ │
│ Reads: Damage × Hits ÷ Cooldown                                │
│ Zealot › Psi blades: 18.6                                      │
│                                                                │
│ Insert  [Damage] [Hits] [Cooldown] [Range]   Functions ▾       │
│ Format  (•) Plain ( ) Signed ( ) Percent ( ) Roll to beat      │
│ Decimals [1]   Unit [    ]                                     │
└────────────────────────────────────────────────────────────────┘
```

Errors appear under the box as the author types ("Unknown field: cooldwn. Did you mean Cooldown?") and block Save.

### Mobile

```
┌ Units › Fields ──────── [Save] ┐      ┌ ‹ Attacks ─────────────────┐
│ [Fields] [Preview]             │      │ Label   [Attacks        ]  │
│                                │      │ Section [Offense       ▾]  │
│ Summary                        │      │                            │
│  Faction · Select            › │      │ Columns                    │
│  Role · Text                 › │      │  Name · Text             › │
│ Sheet › Defense                │      │  Damage · Number         › │
│  Shields · Pool              › │      │  DPS · Calculated        › │
│  Hit points · Pool           › │      │  + Add column              │
│ Sheet › Offense                │      │                            │
│  Attacks · Table             › │      │ [Move up] [Move down]      │
│  Total DPS · Calculated      › │      │ [Delete field]             │
│ + Add field                    │      └────────────────────────────┘
└────────────────────────────────┘
```

On a phone, a field opens as its own screen, and Move up and Move down replace dragging.

## The record page

### View

```
┌ Zealot ────────────────────────────────────────────────────────────────┐
│ DEFENSE                                                         [Edit] │
│  Shields     ████████████████████  50 / 50                             │
│  Hit points  ████████████████████ 100 / 100        Armor  1            │
│                                                                        │
│ OFFENSE                                                         [Edit] │
│  Name         Damage  Hits  Cooldown  Range  Targets   DPS             │
│  Psi blades        8     2    0.86 s    0.1  Ground    18.6            │
│                                                                        │
│  Total DPS  18.6                                                       │
│                                                                        │
│ COST                                                            [Edit] │
│  Minerals 100     Supply 2     Build time 27 s                         │
└────────────────────────────────────────────────────────────────────────┘
```

A 40k unit's profile uses score boxes and pips:

```
┌───┐ ┌───┐ ┌───┐ ┌───┐ ┌───┐ ┌───┐
│ M │ │ T │ │ SV│ │ W │ │ LD│ │ OC│     Wounds remaining  ■ ■
│ 6″│ │ 4 │ │ 3+│ │ 2 │ │ 6+│ │ 2 │
└───┘ └───┘ └───┘ └───┘ └───┘ └───┘
```

A blank sheet still collapses to one line, as in 0.12.

### Edit

Each section has its own Edit button and opens alone, so editing Offense shows the attacks table and the Total DPS line without the rest of the sheet. Saving sends that section's changed values only. Calculated values update as the author types and can't be edited.

```
│ OFFENSE                                              [Cancel] [Save] │
│  Name          Damage  Hits  Cooldown  Range  Targets      DPS       │
│  [Psi blades]  [8   ]  [2 ]  [0.86  ]  [0.1]  [Ground ▾]   18.6   ⋯  │
│  + Add row                                                           │
│  Total DPS  18.6                                                     │
```

The row menu (⋯) moves, duplicates, and deletes a row. A link column opens the existing record picker, which can create the linked record.

### Mobile

Tables become one card per row, and a row opens as a bottom sheet for editing.

```
┌ OFFENSE ──────────────── [Edit] ┐
│ Psi blades                    ⋯ │
│ Damage 8 · Hits 2 · Cooldown    │
│ 0.86 s · Range 0.1 · Ground     │
│ DPS 18.6                        │
│                                 │
│ Total DPS 18.6                  │
└─────────────────────────────────┘
```

### Room for quick play controls

Quick play controls (− and + on hit points, ticking a spell slot during a session) wait for feedback from D&D players. The design leaves room for them without building them:

- Pools store `current` separately from `max`, and a write of `{ "current": 20 }` already changes only the current value, so a − button needs no new endpoint.
- Pips are pools, so ticking a box is the same write.
- The pool view keeps space at its right edge where the buttons would go.
- If many small adjustments make history noisy, the ledger can later merge consecutive adjustments of one pool by the same person into one entry. Nothing in this design prevents that.

## The 5e template

The only ready-made fields that ship are the 5e template's, which 0.12 already has. 0.13 rewrites the template's character and creature fields in the new model (version 2, shown under Worked examples), so new worlds made from the template get pools, tick boxes, and calculated values. No game-specific types or fields are added for other games.

- The template keeps its existing format and application path (`apps/api/src/templates/`, applied once to a newly created world in one ledger batch). No separate preset format, menu, or applier is added.
- Applying the 5e fields to a world made from the 0.12 template waits for the owner's answer to question 1. If the answer is a button, it reuses the template's field list and the same rule a template follows: fields whose key the type already uses are skipped and listed, nothing changes until the GM confirms, and the change is one history entry that can be undone.
- Suggested fields beyond the template are out of scope. If they are added later, they get generic names, and the author picks, changes, or ignores them; Loreum never adds them by itself.

## History and undo

No new ledger model. Schema changes are already recorded as updates to `EntityFieldSchema` and `ItemType`, and value changes as updates to the extension rows, through `AuditLedgerService`, and undo restores those snapshots.

`describe-entry.ts` learns the new value shapes so history reads as the sheet does: "Hit points 45 / 45 → 31 / 45", "Hardpoints: added Nose (Mass driver S3)", "Weapons › Bolt rifle: Range 24″ → 30″". Calculated values are not recorded, because they change only when their inputs change and those changes are recorded.

Undo restores a snapshot without validation, so an undo can bring back a formula that reads a field another type has since removed. That formula gives an error value at read time and appears under Problems in the designer. Readers never assume a stored formula is valid.

## MCP

- `fieldDefinitionSchema` in `mcp/tools/entity.tools.ts` gains the new types and options, and the `entity_types` and field schema tools describe them, including percent fractions and the formula language with two examples.
- `customFields` and item `fields` accept pools, tables, and table row changes, and the value rules text gains one sentence for each.
- `get_entity` returns pools as "31 / 45", tables as rows with each cell's display text, and calculated values with `value`, `display`, and `error`.
- A write to a calculated field is refused with "DPS is calculated from Damage, Hits, and Cooldown; change those instead."

## Export, search, and references

- **Export.** `project-export.service.ts` already exports schemas and values as stored, so formulas and raw values are in every backup. Calculated values are not exported, because the formulas in the same export recompute them.
- **Search.** Custom field values are not searched today, and that stays the same.
- **References.** Link cells are entity ids, as entity_ref fields are. They are not `[[links]]` and do not create backlinks.
- **Deleted linked records.** The cell keeps the id, the workspace shows "Deleted record", and the wiki shows a dash. Undoing the deletion brings the link back, because the id never changed.

## Migration

No column or table changes, so blue/green has two concerns: what 0.12 does with new shapes during the overlap, and the legacy `abilityModifier` and `signed` options.

**Expand (0.13.0 deploy).** 0.13 reads both shapes. During the overlap, a 0.12 instance refuses to save a schema that contains a new type (its type check rejects it) and refuses a pool or table value (it expects text for an unknown type), so nothing is corrupted. It displays a pool or table it reads as raw JSON text for the minutes the overlap lasts.

**Migrate.** One pure function, `upgradeFieldSchema`, converts legacy options:

- `signed: true` becomes `format: "signed"`.
- `abilityModifier: true` becomes `display: "box"` with `boxNote: "<key>_modifier"`, and a calculated field `<key>_modifier` labelled "<Label> modifier" is inserted after it with `floor((<key> - 10) / 2)`, signed, in the same section, kind, and placement. If that key is taken, `_2` and so on is appended. The result is deterministic, so the conversion is idempotent.

It runs in three places:

1. `readFieldSchema`, so every reader (web, wiki, MCP, history, undo) sees one shape whatever is stored.
2. Input, so older MCP clients that send `abilityModifier` keep working, as `entityTypeSlug` is converted today.
3. A backfill, `pnpm --filter api db:upgrade-field-schemas` (a dry run unless given `--apply`), in batches and safe to rerun. It runs after the 0.13 deploy completes, so stored schemas match what readers see and the first save after the release doesn't show "Strength modifier added" in history. It writes no history entries because nothing a reader sees changes, as with the other-name slug backfill. The upgrade note goes in docs/DEPLOYMENT.md.

**Contract.** Nothing to drop. The input conversion stays, because MCP clients written against 0.12 may keep sending the old options.

**Rollback.** After the backfill, a rollback to 0.12 would show ability scores as plain cells and calculated fields as dashes. No values are lost.

**Existing 5e worlds.** The backfill changes how 0.12 fields are stored, not what the sheet shows. Moving a 0.12 5e world to the version 2 sheet (a hit point pool, slot pips, a calculated proficiency bonus) changes what the GM sees and moves values, so it waits for the owner's answer to question 1.

## Invariants

- Calculated values are never stored, and every reader computes them with the same code.
- A schema saved by an author has no formula that fails to parse, names a missing field, or takes part in a cycle.
- Formula evaluation runs no code from the formula and is bounded in size and depth.
- A pool's current value is between 0 and its maximum when written.
- Row ids are unique within a table and don't change when a row is edited or moved.
- A reader never sees a link, or a number derived from one, to a record hidden from them, or a calculated value that reads a field hidden from them.
- Values of removed fields and columns stay stored, as retired values do today.
- A 0.12 schema reads and displays exactly as it did in 0.12.

## Failure cases

| Case                                                                   | Result                                                     |
| ---------------------------------------------------------------------- | ---------------------------------------------------------- |
| Syntax error, unknown field, or cycle in a formula                     | Save refused with the field and the problem named          |
| Division by zero, or a legacy text value in a number used by a formula | Dash with a warning; MCP returns `error`                   |
| Input empty                                                            | Dash, no warning                                           |
| Linked record deleted or hidden                                        | Dash in the cell; formulas treat the link as empty         |
| Another type's formula reads a field being removed                     | Save refused, naming the formula                           |
| Undo restores a formula whose reference no longer resolves             | Error value; listed under Problems in the designer         |
| Pool current above its maximum on write                                | Write refused with both numbers                            |
| Calculated maximum drops below a stored current value                  | Shown as stored ("2 000 / 1 400"); the next write must fit |
| Table over 200 rows or a cell over 1 000 characters                    | Write refused with the limit                               |
| 0.12 instance during the deploy overlap saves a new shape              | Refused; nothing stored                                    |

## Out of scope

- Ready-made types, fields, or data for games other than 5e.
- Rolling dice, and dice roll logs.
- Quick play controls (see above).
- Values that change over the story ("stats over time" in the templates spec).
- Backlinks from a linked record ("Fitted to: Gladius, Nose").
- Searching sheet values.
- Formulas that reach more than one link away, or that read other records without a link (for example, an army's total points from every unit in a list).
- Free-form canvas layouts. Sections and display options decide the layout.
- Per-row secrets in tables. The collaboration design's field restrictions apply to a whole table.
- Comparing two records' sheets side by side.

## Build plan

Each phase is a commit series on one branch, `feat/sheet-designer`, shipped as one release with the collaboration work as 0.13.0. Phases 1 and 3 can start in parallel; 2 needs 1; 4 needs 1 to 3.

1. **Formula engine and new value types.** `formula.ts` (tokenizer, parser, evaluator, dependency graph) in `packages/references`; `dice`, `pool`, `calculated`, number formats, and `upgradeFieldSchema` in `@loreum/types` and `field-schema.ts`; calculated values in the API read paths and `describeFields`; MCP schemas and descriptions; history descriptions.
2. **Tables.** Column validation, row ids, row changes, aggregates, one-hop links with batched loading, cross-type refusal, and the wiki visibility rule for links.
3. **Web.** The designer page with preview and formula editor; pool, pip, table, and calculated rendering in `FieldSheet` for the workspace and wiki; per-section editing; mobile layouts. Retire `entity-field-schema-dialog.tsx`.
4. **5e template and migration.** The 5e version 2 fields in the template, the backfill script with its DEPLOYMENT.md note, and the owner's choice for existing 5e worlds.
5. **Release.** Docs pages for fields and formulas, API reference, CHANGELOG, What's New, and Roadmap.

### Tests

- **Formula engine (unit).** The worked examples are the fixtures: Psi blades DPS 18.6, mass driver DPS 866.7, `expected("D6+1")` 4.5, a 16 Strength modifier of +3 and an 8 of −1, proficiency bonus at levels 1, 4, 5, 17, and 20, and spell save DC per spellcasting ability. Also empty propagation, division by zero, a cycle named by labels, a 501-character formula, deep nesting, and text that looks like code (`constructor`, `__proto__`) read as unknown field names.
- **Schema validation (unit).** Each refusal in the failure table, with the complete message.
- **`upgradeFieldSchema` (unit).** A 0.12 5e character schema converts to the expected schema, and converting it again changes nothing.
- **API integration.** Pool and table writes merge as described, including row changes and a refused over-maximum pool; a ship's DPS follows an edit to its weapon; the wiki shows a dash and an unchanged total for a link to a record hidden by the story cutoff; a calculated write is refused; creating a world from the 5e template and undoing the template's batch leaves the schema as before; the backfill is idempotent on a seeded database.
- **MCP.** A client builds the spaceship worked example (two custom types and a ship) as a test fixture, and `get_entity` returns the complete described sheet.
- **Web (component).** `FieldSheet` renders pools, pips, tables, and box notes in the workspace and wiki modes; the formula editor shows the live result and the error text; editing one section sends only its changed values.

## Questions for the owner

1. **Existing 5e worlds.** Worlds made from the 5e template in 0.12, such as your tester's, have "Hit points max" and "Hit points current" as two boxes and spell slots as plain numbers. The 0.13 5e sheet has a hit point bar, tick boxes for slots, and a proficiency bonus worked out from level. For those worlds, should Loreum (a) show an "Update the 5e sheet" button in the designer that lists every change first and can be undone, (b) update them automatically, or (c) leave them as they are? **Recommended: (a).** The GM may have changed the sheet since, and a button lets them see what moves before it does.

2. **Sheets on the public wiki.** A GM who publishes the world's wiki may not want players to read that the dragon has 256 hit points. Should each type have a "Show sheets on the public wiki" switch, so the GM can turn it off for Creatures but keep it on for Ships? **Recommended: yes, on by default,** so 0.12 wikis keep showing what they show today.

3. **Plans.** Should the sheet designer, formulas, and tables be available on Free worlds, or only on Pro? **Recommended: on every plan.** Custom fields are on every plan today, and sheets are how GMs and designers judge whether Loreum fits their game.
