import { z } from "zod";
import { omit } from "../../common/utils/omit";
import { playerNameRefusal } from "../../world-access/player-edits";
import { EntitiesService } from "../../entities/entities.service";
import { EntityFieldSchemasService } from "../../entity-field-schemas/entity-field-schemas.service";
import {
  FIELD_DISPLAYS,
  FIELD_PLACEMENTS,
  FIELD_TYPES,
  MAX_DECIMALS,
  MAX_PIPS,
  MAX_TABLE_COLUMNS,
  NUMBER_FORMATS,
  POOL_STYLES,
  TABLE_COLUMN_TYPES,
  readFieldSchema,
} from "../../entity-field-schemas/field-schema";
import { worldTemplates } from "../../templates/world-templates";
import { CreateEntityDto } from "../../entities/dto/create-entity.dto";
import { UpdateEntityDto } from "../../entities/dto/update-entity.dto";
import { McpAuthContext } from "../../oauth/oauth.types";
import { MAX_ENTITY_NAMES, MAX_NAME_LENGTH } from "../../entities/entity-names";
import {
  DEFAULT_STATUS_LABELS,
  MAX_ENTITY_STATUSES,
  MAX_STATUS_LENGTH,
} from "../../entities/entity-statuses";
import { auditContextFromMcp } from "../../audit/audit.types";
import { relationshipFromSide } from "./entity-relationships";
import {
  ToolRegistrar,
  idArg,
  periodBound,
  slugArg,
  textResult,
  referenceSafeName,
  secretArg,
  expectedTexts,
  sectionsArg,
  shownTextsArg,
} from "../tool-utils";
import { PROSE_MAX } from "../../common/prose-limits";

const ENTITY_TYPES = ["CHARACTER", "LOCATION", "ORGANIZATION", "ITEM"] as const;

const FIELD_VALUE_RULES =
  'Values must match the field type exactly: number fields take JSON numbers within the field min and max (the string "172" is rejected), boolean fields true/false, multi_select a list of its options, select one of its options, entity_ref the slug or id of an entity in this world, or of a quest when the field\'s entityTypeId is "QUEST" (stored as its id, so it survives renames), dice a dice expression such as "2d6+1", "D6", or "3", others text. A number field with format "percent" stores a fraction: send 0.253 for 25.3%. A pool takes { "current": 31, "max": 45 } and merges over the stored pool, so { "current": 20 } changes only the current value; current must be between 0 and the maximum, and a pool with a maxFormula takes only current. A table takes a full list of rows, which replaces it, such as [{ "cells": { "hardpoint": "Nose", "weapon": "mass-driver-s3" } }], each cell keyed by column key and checked like a field of the column\'s type (a link cell takes an entity\'s slug or id, of the column\'s type), at most 200 rows and 1000 characters per text cell; rows keep their id, and a row without one gets a new id. To change some rows without resending the rest, send row changes instead: { "add": [{ "cells": {...} }], "update": [{ "id": "r8k2x0qa", "cells": { "range": 30 } }], "remove": ["r9x1b7c2"] }, where updated cells merge by column key and null clears a cell; get_entity lists row ids. Calculated fields and calculated columns are computed from other values and can\'t be written. On update, only the keys you send change; send null for a key to remove it, including keys no longer in the schema.';

const FORMULA_RULES =
  'A formula is an expression over field keys of the same type: numbers, "text" in double quotes, + - * / ( ), comparisons = != < <= > >=, and the functions floor, ceil, round(x, digits), min, max, abs, if(condition, then, else), and, or, not, has(multi_select, "Option"), ifempty(x, fallback), and expected(dice) (the average roll: 2d6+1 is 8). A pool reads as its current value and pool.max as its maximum; a percentage reads as its fraction. A table column is read with sum, count, average, min, or max, such as sum(attacks.dps); a calculated column reads the columns of its own row by key. link.field reads a field of the record an entity_ref field or link column points at, such as weapon.dps, when the link has an entityTypeId; formulas reach one link away, and a link to a missing or hidden record reads as empty. Arithmetic with an empty value is empty. A formula can read fields of its own kind or of no kind, can\'t use itself through other formulas, and has at most 500 characters. Examples: "damage * hits / cooldown" for damage per second, "floor((strength - 10) / 2)" for a fifth edition ability modifier, and "sum(hardpoints.dps)" for a ship\'s total.';

const tableColumnSchema = z.object({
  key: z
    .string()
    .min(1)
    .max(64)
    .describe(
      "Column key, unique in the table and different from every field key of the type: lowercase letters, digits and single underscores, e.g. armour_penetration.",
    ),
  label: z.string().min(1).max(100).describe("Column heading"),
  type: z
    .enum(TABLE_COLUMN_TYPES)
    .describe(
      'Cell type. "entity_ref" links each row to a record, such as the weapon fitted to a hardpoint; "calculated" computes the cell from a formula over the row\'s columns and the record\'s fields.',
    ),
  options: z
    .array(z.string().min(1))
    .optional()
    .describe("select and multi_select columns (required): the choices"),
  entityTypeId: z
    .string()
    .max(100)
    .optional()
    .describe(
      'entity_ref columns: the type cells link to, "CHARACTER", "LOCATION", "ORGANIZATION", "QUEST" (tabletop and video game worlds), or the slug or id of a custom type. Cells must then link to records of that type, and formulas can read their fields, such as weapon.dps; a quest has none to read.',
    ),
  unit: z
    .string()
    .min(1)
    .max(24)
    .optional()
    .describe("number and calculated columns: unit shown after the value"),
  format: z
    .enum(NUMBER_FORMATS)
    .optional()
    .describe(
      'number and calculated columns: "plain", "signed", "percent" (stored as a fraction), or "target" (a roll to beat such as 3+)',
    ),
  decimals: z
    .number()
    .int()
    .min(0)
    .max(MAX_DECIMALS)
    .optional()
    .describe("number and calculated columns: digits shown after the point"),
  min: z.number().optional().describe("number columns: lowest value"),
  max: z.number().optional().describe("number columns: highest value"),
  formula: z
    .string()
    .optional()
    .describe(
      'calculated columns (required): the formula, such as "damage * hits / cooldown" or "weapon.dps", in the language the field formula describes.',
    ),
});

const customFieldsSchema = z
  .record(z.string(), z.unknown())
  .optional()
  .describe(
    `Values for project-defined custom fields, keyed by field key (get_entity_field_schema for keys and types). ${FIELD_VALUE_RULES}`,
  );

/** Marks a custom type's records as characters. */
export const actsAsCharacterArg = z
  .boolean()
  .optional()
  .describe(
    "Whether the type's records are characters, such as droids or creatures (off by default). true lets them speak in conversations, give quests, and appear on a quest's cards.",
  );

/** One field definition, shared by the built-in and custom type schema tools. */
/** The per-type switch that shows or hides a type's sheet on the public wiki. */
export const showSheetOnWikiArg = z
  .boolean()
  .optional()
  .describe(
    "Whether the public wiki shows the type's sheet fields and calculated values (on by default). false leaves only the summary fields on the wiki, e.g. to keep a monster's hit points from players.",
  );

export const fieldDefinitionSchema = z.object({
  key: z
    .string()
    .min(1)
    .max(64)
    .describe(
      "Unique field identifier. New keys must be lowercase letters, digits and single underscores (e.g. shield_strength); keys already in the schema are kept as they are.",
    ),
  label: z.string().min(1).max(100).describe("Display label"),
  type: z
    .enum(FIELD_TYPES)
    .describe(
      'Field type. "dice" holds a dice expression such as 2d6+1; "pool" a current value and a maximum, such as hit points; "table" rows with the columns in columns, such as weapon profiles or hardpoints, always on the sheet; "calculated" a value computed from a formula on every read, never stored.',
    ),
  options: z
    .array(z.string().min(1))
    .optional()
    .describe(
      "Options for select/multi_select fields (required for those types)",
    ),
  entityTypeId: z
    .string()
    .max(100)
    .optional()
    .describe(
      'entity_ref only: which records the web picker offers, "CHARACTER", "LOCATION", "ORGANIZATION", "QUEST" for the quests of a tabletop or video game world (values are then quest slugs or ids), or the slug or id of a custom type from get_entity_types. It is stored as the type id, so it keeps working when the type is renamed. Omit for any entity.',
    ),
  required: z.boolean().optional(),
  description: z.string().max(500).optional(),
  unit: z
    .string()
    .min(1)
    .max(24)
    .optional()
    .describe(
      'Number and calculated fields: unit shown after the value, e.g. "MJ". A unit of one symbol, such as ″, is written against the number.',
    ),
  min: z.number().optional().describe("Number fields only: lowest value"),
  max: z.number().optional().describe("Number fields only: highest value"),
  step: z
    .number()
    .positive()
    .optional()
    .describe("Number fields only: input increment (not enforced)"),
  format: z
    .enum(NUMBER_FORMATS)
    .optional()
    .describe(
      'Number and calculated fields: how the number reads. "signed" shows its sign (+3, −1), for bonuses; "percent" is stored as a fraction (0.253) and shown as 25.3%, so formulas such as damage * (1 + crit_chance) need no division by 100; "target" is a roll to beat, stored as 3 and shown as 3+. Plain when left out.',
    ),
  decimals: z
    .number()
    .int()
    .min(0)
    .max(MAX_DECIMALS)
    .optional()
    .describe(
      "Number, calculated, and pool fields: digits shown after the point, 0 to 6. Display only.",
    ),
  display: z
    .enum(FIELD_DISPLAYS)
    .optional()
    .describe(
      'Number and calculated fields on the sheet: "box" for a large score box, "cell" (the default) for a grid cell.',
    ),
  boxNote: z
    .string()
    .min(1)
    .max(64)
    .optional()
    .describe(
      'With display "box": the key of a calculated field of the same kind shown inside the box, such as strength_modifier under Strength. That field is then not shown again as its own cell.',
    ),
  poolStyle: z
    .enum(POOL_STYLES)
    .optional()
    .describe(
      `Pool fields: "bar" (the default), "pips" for tick boxes (a maximum of ${MAX_PIPS} at most), or "count" for 31 / 45.`,
    ),
  maxFormula: z
    .string()
    .optional()
    .describe(
      `Pool fields: a formula for the maximum, such as "stamina * 20"; values then store only current. ${FORMULA_RULES}`,
    ),
  formula: z
    .string()
    .optional()
    .describe(`Calculated fields (required): the formula. ${FORMULA_RULES}`),
  columns: z
    .array(tableColumnSchema)
    .min(1)
    .max(MAX_TABLE_COLUMNS)
    .optional()
    .describe(
      `Table fields (required): the columns, in order, 1 to ${MAX_TABLE_COLUMNS}.`,
    ),
  abilityModifier: z
    .boolean()
    .optional()
    .describe(
      'Refused since 0.13. For an ability score, set display "box" and boxNote to a calculated field such as strength_modifier with the formula floor((strength - 10) / 2).',
    ),
  signed: z
    .boolean()
    .optional()
    .describe('Refused since 0.13. Use format "signed".'),
  section: z
    .string()
    .min(1)
    .max(60)
    .optional()
    .describe(
      'Section the field is grouped under, e.g. "Offense" or "Defense". Sections show in the order their first field appears.',
    ),
  placement: z
    .enum(FIELD_PLACEMENTS)
    .optional()
    .describe(
      'Where an entity\'s page shows the field: "summary" (the default) in the infobox beside the article, for a few identifying facts, or "sheet" in the main column, laid out as a character sheet with ability scores as score boxes. Use "sheet" for stat blocks and other long sets of numbers.',
    ),
  kind: z
    .string()
    .min(1)
    .max(60)
    .optional()
    .describe(
      "Built-in types only: the kind the field belongs to, one of the type's kinds. Only entities of that kind have it; leave out for every entity of the type.",
    ),
});

const characterFields = z
  .object({
    status: z
      .string()
      .optional()
      .describe(
        "Deprecated: use statuses, which tie each status to a timeline event. Still stored, but not shown on the public wiki.",
      ),
    species: z
      .string()
      .optional()
      .describe(
        "The species as text. In a world whose characters have an entity_ref field with the key species (get_entity_field_schema), set the link in customFields.species instead; reading gives the linked record's name here",
      ),
    age: z.string().optional(),
    gender: z
      .string()
      .max(60)
      .nullable()
      .optional()
      .describe(
        'Free text, e.g. "Male", "Female", "Nonbinary", or anything the world needs. Null or empty clears it. Changing it to another of male, female, or neutral lists the relationships whose labels could change (update_entity returns relabelSuggestions); apply them with the relationships tool.',
      ),
    pronouns: z
      .string()
      .max(60)
      .nullable()
      .optional()
      .describe(
        'Free text, e.g. "she/her", "he/him", "they/them". Refused while the world has "Use pronouns" off; turn it on with the world tool (project.usePronouns). Null or empty clears it.',
      ),
    role: z
      .string()
      .optional()
      .describe("e.g. protagonist, antagonist, supporting, minor"),
    customFields: customFieldsSchema,
  })
  .optional()
  .describe("Character-only fields (type CHARACTER)");

const locationFields = z
  .object({
    region: z.string().optional(),
    condition: z
      .string()
      .optional()
      .describe("e.g. ruins, functional, fortified, contested"),
    waypoint: z
      .boolean()
      .optional()
      .describe(
        "A minor place on a map, such as a camp on a journey: maps draw it as a small dot, and lists of places (the workspace Locations list and the public wiki) leave it out. Still found by search.",
      ),
    customFields: customFieldsSchema,
  })
  .optional()
  .describe("Location-only fields (type LOCATION)");

const organizationFields = z
  .object({
    ideology: z.string().optional(),
    territory: z.string().optional(),
    status: z
      .string()
      .optional()
      .describe(
        "Deprecated: use statuses, which tie each status to a timeline event. Still stored, but not shown on the public wiki.",
      ),
    parentOrgId: z
      .string()
      .optional()
      .describe("Slug or id of the parent organization (stored as its id)"),
    customFields: customFieldsSchema,
  })
  .optional()
  .describe("Organization-only fields (type ORGANIZATION)");

const itemFields = z
  .object({
    itemTypeId: z
      .string()
      .optional()
      .describe(
        "Slug or id of a custom item type from get_entity_types (stored as its id)",
      ),
    fields: z
      .record(z.string(), z.unknown())
      .optional()
      .describe(
        `Values for the item type's fieldSchema (get_entity_types), keyed by field key. ${FIELD_VALUE_RULES}`,
      ),
  })
  .optional()
  .describe("Item-only fields (type ITEM)");

const nameBound = (side: "start" | "end") =>
  periodBound(side, "the name holds for");

const secretNameFlag = z
  .boolean()
  .optional()
  .describe("Secret names are never shown or matched on the public wiki");

const namesField = z
  .array(
    z.object({
      id: z
        .string()
        .optional()
        .describe(
          "An existing name's id from get_entity names. Send it to update that name in place, even when renaming it",
        ),
      name: referenceSafeName("name", MAX_NAME_LENGTH),
      secret: secretNameFlag,
      start: nameBound("start"),
      end: nameBound("end"),
    }),
  )
  .max(MAX_ENTITY_NAMES)
  .optional()
  .describe(
    "Other names the entity is known by (aliases, titles, former names), in order. [[...]] references, search, and list_entities q find the entity by any of them. A name with a start or end holds for that period: timeline events report it as the entity's displayName when it applies at the event's date (of the names that apply, the one whose period started last wins; ties go to this order). Each name must differ from the main name and from the others, ignoring case; two entities may share a name, which makes [[that name]] ambiguous. On update this replaces the whole list; send [] to remove all, and send the current list back, each name with its id, together with your change to keep the rest. To change single names without resending the list, use namesPatch on update_entity instead.",
  );

const statusesField = z
  .array(
    z.object({
      status: z
        .string()
        .min(1)
        .max(MAX_STATUS_LENGTH)
        .describe(
          `The status label, any text, e.g. ${DEFAULT_STATUS_LABELS.join(", ")}. A label that matches one the world already uses, ignoring case and spacing, is stored with the world's spelling.`,
        ),
      eventId: z
        .string()
        .optional()
        .describe(
          "The timeline event where the status takes effect (get_timeline). Required for a new change; a change sent by id without one stays where it is.",
        ),
      secret: z
        .boolean()
        .optional()
        .describe("Secret status changes are never shown on the public wiki"),
      id: z
        .string()
        .optional()
        .describe(
          "An existing change's id from get_entity statuses. Send it to update that change in place and keep its id; required to keep a change with needsEvent: true",
        ),
    }),
  )
  .max(MAX_ENTITY_STATUSES)
  .optional()
  .describe(
    "Status changes over the timeline, e.g. Alive at a birth event and Deceased at a death event. Each status takes effect at its event and holds until the entity's next change; changes are ordered by their event's date, so moving an event moves its change, and changes at the same event keep the order sent. Every change needs an event; there are no free dates. Replaces the deprecated character and organization status field. On update this replaces the whole list; send [] to remove all, and send the current list back with your change to keep the rest. To change single status changes without resending the list, use statusesPatch on update_entity instead.",
  );

const namesPatchField = z
  .object({
    add: z
      .array(
        z.object({
          name: referenceSafeName("name", MAX_NAME_LENGTH),
          secret: secretNameFlag,
          start: nameBound("start"),
          end: nameBound("end"),
        }),
      )
      .max(MAX_ENTITY_NAMES)
      .optional()
      .describe("New names, added after the existing ones"),
    update: z
      .array(
        z.object({
          id: idArg("name, from get_entity names"),
          name: referenceSafeName("name", MAX_NAME_LENGTH).optional(),
          secret: secretNameFlag,
          start: nameBound("start"),
          end: nameBound("end"),
        }),
      )
      .max(MAX_ENTITY_NAMES)
      .optional()
      .describe(
        "Changes to existing names. A field you leave out keeps its stored value; start or end set to null opens that end of the period",
      ),
    remove: z
      .array(idArg("name, from get_entity names"))
      .max(MAX_ENTITY_NAMES)
      .optional()
      .describe("Ids of names to delete"),
  })
  .optional()
  .describe(
    "Adds, changes, or removes individual other names and leaves every other name as it is. Use it instead of names, which replaces the whole list; sending both is an error. An id that is not one of this entity's names is an error.",
  );

const statusesPatchField = z
  .object({
    add: z
      .array(
        z.object({
          status: z.string().min(1).max(MAX_STATUS_LENGTH),
          eventId: z
            .string()
            .describe("The timeline event where the status takes effect"),
          secret: z.boolean().optional(),
        }),
      )
      .max(MAX_ENTITY_STATUSES)
      .optional()
      .describe("New status changes, added after the existing ones"),
    update: z
      .array(
        z.object({
          id: idArg("status change, from get_entity statuses"),
          status: z.string().min(1).max(MAX_STATUS_LENGTH).optional(),
          eventId: z
            .string()
            .optional()
            .describe("Moves the change to this event"),
          secret: z.boolean().optional(),
        }),
      )
      .max(MAX_ENTITY_STATUSES)
      .optional()
      .describe(
        "Changes to existing status changes. A field you leave out keeps its stored value",
      ),
    remove: z
      .array(idArg("status change, from get_entity statuses"))
      .max(MAX_ENTITY_STATUSES)
      .optional()
      .describe("Ids of status changes to delete"),
  })
  .optional()
  .describe(
    "Adds, changes, or removes individual status changes and leaves every other change as it is. Use it instead of statuses, which replaces the whole list; sending both is an error. An id that is not one of this entity's status changes is an error.",
  );

const contentFields = {
  summary: z
    .string()
    .max(2000)
    .optional()
    .describe("One or two sentence summary"),
  description: z
    .string()
    .max(PROSE_MAX)
    .optional()
    .describe("Full description (markdown allowed)"),
  backstory: z
    .string()
    .max(PROSE_MAX)
    .optional()
    .describe("History before the story begins"),
  secrets: z
    .string()
    .max(PROSE_MAX)
    .optional()
    .describe("Hidden truths; never shown on public wikis"),
  notes: z
    .string()
    .max(PROSE_MAX)
    .optional()
    .describe(
      "Notes for the world's authors. Players and the public wiki never get them.",
    ),
  sections: sectionsArg("description, backstory, or notes"),
  secret: secretArg,
  imageUrl: z
    .string()
    .url()
    .optional()
    .describe(
      "External image URL to show for the entity. Normally this is the URL of the profile image chosen in the entity's gallery; setting it directly makes no gallery image the profile image.",
    ),
  icon: z
    .string()
    .max(64)
    .nullable()
    .optional()
    .describe(
      "The record's own icon, shown when it has no image: a Lucide icon name in kebab case, e.g. flame, swords, crown. Names outside the web app's icon set show a box. null shows its type's icon.",
    ),
  tags: z
    .array(z.string().min(1).max(50))
    .max(50)
    .optional()
    .describe("Tag names; created if missing"),
  kind: z
    .string()
    .max(60)
    .nullable()
    .optional()
    .describe(
      "Characters, locations, and organizations: one of the kinds the world defines for the type (get_entity_field_schema lists them), such as Droid. Fields of that kind then apply. null clears it on update.",
    ),
  names: namesField,
  statuses: statusesField,
  character: characterFields,
  location: locationFields,
  organization: organizationFields,
  item: itemFields,
};

/**
 * Leaves the character's pronouns key out entirely while the world doesn't
 * use pronouns, so a client can't mistake their absence for "none set".
 */
function withoutHiddenPronouns<
  T extends { character?: { pronouns?: string | null } | null },
>(entity: T, usePronouns: boolean): T {
  if (usePronouns || !entity.character) return entity;
  return { ...entity, character: omit(entity.character, "pronouns") };
}

/** Flatten join tables so the model sees tags as names, not nested rows. */
function shapeEntity<T extends { entityTags?: { tag: { name: string } }[] }>(
  e: T,
) {
  const { entityTags, ...rest } = e;
  return { ...rest, tags: entityTags?.map((t) => t.tag.name) ?? [] };
}

const CONFIGURABLE_ENTITY_TYPES = [
  "CHARACTER",
  "LOCATION",
  "ORGANIZATION",
] as const;

export function registerEntityTools(
  reg: ToolRegistrar,
  ctx: McpAuthContext,
  entities: EntitiesService,
  entityFieldSchemas?: EntityFieldSchemasService,
  /** Whether quests are on (QUESTS_ENABLED), which changes the templates. */
  questsEnabled = false,
) {
  const templates = worldTemplates(questsEnabled);
  reg.tool(
    "list_entities",
    {
      title: "List entities",
      description:
        "List characters, locations, organizations, and items in the world with their summaries, type-specific fields, other names, and status changes. Filter by type or a name fragment. For full detail on one entity use get_entity.",
      access: "read",
      input: z.object({
        type: z.enum(ENTITY_TYPES).optional().describe("Only this entity type"),
        q: z
          .string()
          .max(200)
          .optional()
          .describe(
            "The main name or one of the other names contains this text (case-insensitive)",
          ),
        kind: z
          .string()
          .max(60)
          .optional()
          .describe(
            'Only entities of this kind (case-insensitive), or "none" for entities without one',
          ),
      }),
    },
    async ({ type, q, kind }) => {
      const rows = await entities.findAllByProject(
        ctx.projectId,
        { type, q, kind },
        await reg.visibility(),
      );
      const usePronouns = await entities.usesPronouns(ctx.projectId);
      return rows.map((row) =>
        withoutHiddenPronouns(shapeEntity(row), usePronouns),
      );
    },
  );

  reg.tool(
    "get_entity",
    {
      title: "Get entity",
      description:
        "Everything about one entity: all text fields (secrets and notes included; notes are for the world's authors, so a player gets none, and secrets only of their own characters), the secret sections of its text (sections: id, field, body, and grantCount, how many grants show it to someone; the text has a marker line where each belongs), a character's gender and pronouns (pronouns only while the world uses them), other names (names: name, secret, and the start and end of the period each holds for, as an event or a date), status changes in timeline order (statuses: id, status, secret, eventId, eventName, eventDate, and needsEvent, which is true when the change's event was deleted and eventDate is the date it kept), relationships in both directions read from this entity's side (relationships: id, kind, direction, label for this entity's side, which is absent on the target side of an older relationship saved with only the source's label, otherSideLabel, the deprecated bidirectional, description, start, end, period, age with ageText for this entity's age at the start when it is a character or organization with a life start such as Born or Founded, and other; memberships are relationships with kind membership), timeline events it appears in, linked lore articles, tags, and its image gallery (gallery: imageId, url, label, caption, position, isProfile, crop, and size per image in display order, for the gallery tools; imageUrl is the profile image's url; image URLs of private worlds need the owner's session or an API key to open). fieldValues lists its custom or item type field values in display order with label, section, unit, a readable display string, and the entity an entity_ref points at; a pool reads as { current, max } with display \"31 / 45\", a table has rows (id, and cells by column key, each with label, value, display, the entity a link cell points at, and error for a calculated cell that can't be computed), and a calculated field has the computed value, its display, and error, a sentence such as \"Cooldown is 0, so DPS can't be divided by it.\" when it can't be computed; retired: true marks a value whose field was removed from the schema. A slug the entity had before a rename, or the slug form of an other name no other entity has, also finds it; slug in the result is the current one. formerSlugs lists the old slugs that still lead to this entity, each with the name it had then and public, which is true when the public wiki follows the slug too; it does not while that name is one of the entity's secret names. speciesCharacters, on a record that characters have as their species, has their total and the first 50 by name. requirement is the level, or the name such as Bronze Age, that the record needs because of level lines in skill and tech trees (get_tree). Keys whose value is null are left out, so a missing key means the entity has no value there.",
      access: "read",
      linkedFrom: "Entity",
      input: z.object({ entitySlug: slugArg("entity") }),
    },
    async ({ entitySlug }) => {
      const e = await entities.findBySlugWithHub(
        ctx.projectId,
        entitySlug,
        await reg.visibility(),
      );
      const fieldValues = await entities.describeFieldValues(
        ctx.projectId,
        e,
        await reg.visibility(),
      );
      const {
        sourceRelationships,
        targetRelationships,
        timelineEventEntities,
        loreArticleEntities,
        entityTags,
        ...rest
        // fieldValues carries the calculated values with their fields.
      } = omit(e, "calculated");
      return withoutHiddenPronouns(
        {
          ...rest,
          tags: entityTags.map((t) => t.tag.name),
          relationships: [
            ...sourceRelationships.map(({ targetEntity, ...r }) =>
              relationshipFromSide(r, "source", targetEntity),
            ),
            ...targetRelationships.map(({ sourceEntity, ...r }) =>
              relationshipFromSide(r, "target", sourceEntity),
            ),
          ],
          timelineEvents: timelineEventEntities.map((t) => ({
            ...t.timelineEvent,
            role: t.role,
          })),
          loreArticles: loreArticleEntities.map((l) => l.loreArticle),
          fieldValues,
        },
        await entities.usesPronouns(ctx.projectId),
      );
    },
  );

  reg.operation(
    "create_entity",
    {
      description:
        "Create a character, location, organization, or item. Returns the new entity including its slug. Check with search_project first to avoid duplicates.",
      references: "Entity",
      input: z.object({
        type: z.enum(ENTITY_TYPES),
        name: referenceSafeName("name", 100),
        ...contentFields,
      }),
    },
    async (input) => {
      const created = await entities.create(
        ctx.projectId,
        input as CreateEntityDto,
        auditContextFromMcp(ctx),
      );
      return withoutHiddenPronouns(
        shapeEntity(created),
        await entities.usesPronouns(ctx.projectId),
      );
    },
  );

  const updateEntityInput = z.object({
    entitySlug: slugArg("entity"),
    name: z.string().min(1).max(100).optional(),
    ...contentFields,
    namesPatch: namesPatchField,
    statusesPatch: statusesPatchField,
  });
  reg.operation(
    "update_entity",
    {
      description:
        "Partially update an entity. Only the fields you pass change; renaming may change the slug (the response includes the current slug). Tags replace the existing tag set when provided. To add, change, or remove a single other name or status change, use namesPatch or statusesPatch; names and statuses replace the whole list.",
      references: "Entity",
      // A player changes their own characters' text, other names, and
      // custom fields; see player-edits.ts.
      forPlayers: true,
      input: reg.isPlayer
        ? updateEntityInput
            .pick({
              entitySlug: true,
              name: true,
              summary: true,
              description: true,
              backstory: true,
              secrets: true,
              names: true,
              namesPatch: true,
              character: true,
            })
            .extend({
              shownTexts: z
                .record(z.string(), z.string())
                .optional()
                .describe(
                  'Send this whenever you change summary, description, backstory, or secrets: for each of them you send, the whole text exactly as you last read it with get_entity, or "" when it had none, such as { "description": "A sailor." }. If the text changed since you read it, nothing is saved; read the character again and redo the change.',
                ),
            })
        : updateEntityInput.extend({
            shownTexts: shownTextsArg("get_entity", [
              "summary",
              "description",
              "backstory",
              "secrets",
              "notes",
            ]),
          }),
      beforeCall: ({ entitySlug, ...given }, earlier) =>
        reg.admitNames(
          entitySlug,
          given,
          earlier.filter((item) => item.entitySlug === entitySlug),
        ),
      afterRefusal: ({ entitySlug, ...given }, error) =>
        reg.noteRefusedNames(entitySlug, given, error),
    },
    async ({ entitySlug, shownTexts, ...edits }) => {
      const given = {
        ...edits,
        // A player's save compares them with what the player may read.
        ...(reg.isPlayer
          ? shownTexts && { shownTexts }
          : expectedTexts(shownTexts)),
      };
      const updates = await reg.checkedEntityUpdate(entitySlug, given);
      const before =
        updates.character?.gender !== undefined
          ? await entities.findBySlug(ctx.projectId, entitySlug)
          : null;
      const updated = await entities
        .update(
          ctx.projectId,
          entitySlug,
          updates as UpdateEntityDto,
          auditContextFromMcp(ctx),
          await reg.visibility(),
        )
        .catch(
          reg.isPlayer
            ? playerNameRefusal(updates as Record<string, unknown>)
            : (error: unknown) => {
                throw error;
              },
        );
      const { entityTags, ...rest } = updated;
      const result = withoutHiddenPronouns(
        { ...rest, tags: entityTags.map((t) => t.tag.name) },
        await entities.usesPronouns(ctx.projectId),
      );
      if (!before) return result;
      const relabelSuggestions = await entities.relabelSuggestions(
        ctx.projectId,
        updated.id,
        before.character?.gender ?? null,
        updated.character?.gender ?? null,
      );
      return relabelSuggestions.length > 0
        ? { ...result, relabelSuggestions }
        : result;
    },
  );

  reg.operation(
    "delete_entity",
    {
      description:
        "Delete an entity together with its relationships, tag links, gallery, other names, organization memberships, and its links to timeline events, lore articles, plot points, and scenes (including point-of-view appearances). Scenes and plot points set at it as their location are kept but unlinked, and the child organizations of a deleted organization become top-level. The delete is recorded in the world's history, and undo_change restores the entity with all of those links. Confirm with the user before deleting.",
      input: z.object({ entitySlug: slugArg("entity") }),
    },
    async ({ entitySlug }) => {
      await entities.delete(
        ctx.projectId,
        entitySlug,
        auditContextFromMcp(ctx),
      );
      return textResult(`Deleted entity "${entitySlug}".`);
    },
  );

  // ── Entity field schema tools ──

  if (entityFieldSchemas) {
    reg.tool(
      "get_entity_field_schema",
      {
        title: "Get entity field schema",
        description:
          "Get the custom field schema defined for a built-in entity type (CHARACTER, LOCATION, or ORGANIZATION): `kinds`, the kinds the world defines for the type (such as Droid), `fieldSchema`, the field definitions, and `showSheetOnWiki`, whether the public wiki shows the type's sheet fields and calculated values. A field with a `kind` applies only to entities of that kind.",
        access: "read",
        input: z.object({
          entityType: z
            .enum(CONFIGURABLE_ENTITY_TYPES)
            .describe("The built-in entity type"),
        }),
      },
      async ({ entityType }) => ({
        ...(await entityFieldSchemas.shownTo(
          ctx.projectId,
          entityType,
          await reg.visibility(),
        )),
        showSheetOnWiki: await entityFieldSchemas.getShowSheetOnWiki(
          ctx.projectId,
          entityType,
        ),
      }),
    );

    reg.tool(
      "get_world_templates",
      {
        title: "Describe the world templates",
        description:
          "The templates the web app offers when a world is created, such as a 5e campaign: each one's custom types and fields, the kinds and fields it gives the built-in types, tags, calendar, and the relationship labels its descriptions ask for (inventory as Carries / Carried by, for example). Use it to fill a templated world's fields the way the template means them; the connected world's own fields, which its owner may have changed since, are in get_entity_field_schema and get_entity_types. In a refersTo, customType names another type of the same template by its key, and QUEST the world's quests. A template with an attribution must show it wherever its content is reproduced.",
        access: "read",
        input: z.object({
          key: z
            .enum(templates.map((t) => t.key) as [string, ...string[]])
            .optional()
            .describe("One template's key; leave out for all of them"),
        }),
      },
      async ({ key }) =>
        templates.filter((t) => key === undefined || t.key === key),
    );

    reg.operation(
      "update_entity_field_schema",
      {
        description:
          'Create or replace the custom field schema for a built-in entity type (CHARACTER, LOCATION, or ORGANIZATION). Each field definition has: key, label, type (text/textarea/number/boolean/select/multi_select/date/url/entity_ref/dice/pool/table/calculated), and optional options (for select/multi_select), required, description, section, placement (summary or sheet), kind, for number fields unit, min, max, step, format (plain, signed, percent stored as a fraction, or target for a roll to beat such as 3+), decimals, and display (box for a score box, with a calculated boxNote shown inside it), for pools poolStyle and maxFormula, for tables columns (each with key, label, type, and its options, entityTypeId, unit, format, decimals, min, max, or formula), and for calculated fields formula, format, decimals, and unit. Formulas read field keys, e.g. "damage * hits / cooldown", "floor((strength - 10) / 2)", or "sum(hardpoints.dps)", and link.field reads a linked record\'s field, e.g. "weapon.dps"; a schema with a formula that names a missing field or loops is refused, and so is removing a field another type\'s formula reads through a link. A url field\'s values must be http or https addresses. Send kinds to replace the type\'s kinds first (a kind entities or fields still use can\'t be removed). showSheetOnWiki false hides the type\'s sheet fields and calculated values on the public wiki, leaving the summary fields; leave fieldSchema out to change only kinds or the switch.',
        input: z.object({
          entityType: z
            .enum(CONFIGURABLE_ENTITY_TYPES)
            .describe("The built-in entity type"),
          fieldSchema: z
            .array(fieldDefinitionSchema)
            .optional()
            .describe(
              "The complete field schema (replaces existing); left out keeps it",
            ),
          kinds: z
            .array(z.string().min(1).max(60))
            .max(50)
            .optional()
            .describe(
              "The type's kinds, in order (replaces existing), e.g. Droid and Clone for characters",
            ),
          showSheetOnWiki: showSheetOnWikiArg,
        }),
      },
      async ({ entityType, fieldSchema, kinds, showSheetOnWiki }) => {
        // Kinds, fields, and the wiki switch are saved and checked together,
        // as one change.
        const saved = await entityFieldSchemas.saveSchema(
          ctx.projectId,
          entityType,
          { fieldSchema, kinds, showSheetOnWiki },
          auditContextFromMcp(ctx),
        );
        const fields = readFieldSchema(saved.fieldSchema).length;
        return textResult(
          `Updated custom field schema for ${entityType} with ${fields} field(s); the public wiki ${saved.showSheetOnWiki ? "shows" : "hides"} its sheet.`,
        );
      },
    );
  }
}
