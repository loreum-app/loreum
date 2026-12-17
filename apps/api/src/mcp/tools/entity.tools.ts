import { z } from "zod";
import { EntitiesService } from "../../entities/entities.service";
import { EntityFieldSchemasService } from "../../entity-field-schemas/entity-field-schemas.service";
import {
  FIELD_PLACEMENTS,
  FIELD_TYPES,
} from "../../entity-field-schemas/field-schema";
import { WORLD_TEMPLATES } from "../../templates/world-templates";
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
} from "../tool-utils";

const ENTITY_TYPES = ["CHARACTER", "LOCATION", "ORGANIZATION", "ITEM"] as const;

const FIELD_VALUE_RULES =
  'Values must match the field type exactly: number fields take JSON numbers within the field min and max (the string "172" is rejected), boolean fields true/false, multi_select a list of its options, select one of its options, entity_ref the slug or id of an entity in this world (stored as its id, so it survives renames), others text. On update, only the keys you send change; send null for a key to remove it, including keys no longer in the schema.';

const customFieldsSchema = z
  .record(z.string(), z.unknown())
  .optional()
  .describe(
    `Values for project-defined custom fields, keyed by field key (get_entity_field_schema for keys and types). ${FIELD_VALUE_RULES}`,
  );

/** One field definition, shared by the built-in and custom type schema tools. */
export const fieldDefinitionSchema = z.object({
  key: z
    .string()
    .min(1)
    .max(64)
    .describe(
      "Unique field identifier. New keys must be lowercase letters, digits and single underscores (e.g. shield_strength); keys already in the schema are kept as they are.",
    ),
  label: z.string().min(1).max(100).describe("Display label"),
  type: z.enum(FIELD_TYPES).describe("Field type"),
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
      'entity_ref only: which entities the web picker offers, "CHARACTER", "LOCATION", "ORGANIZATION", or the slug or id of a custom type from get_entity_types. It is stored as the type id, so it keeps working when the type is renamed. Omit for any entity.',
    ),
  required: z.boolean().optional(),
  description: z.string().max(500).optional(),
  unit: z
    .string()
    .min(1)
    .max(24)
    .optional()
    .describe('Number fields only: unit shown after the value, e.g. "MJ"'),
  min: z.number().optional().describe("Number fields only: lowest value"),
  max: z.number().optional().describe("Number fields only: highest value"),
  step: z
    .number()
    .positive()
    .optional()
    .describe("Number fields only: input increment (not enforced)"),
  abilityModifier: z
    .boolean()
    .optional()
    .describe(
      'Number fields only: show the value as a fifth edition ability score with its modifier, e.g. "16 (+3)". Only the score is stored; never store the modifier in another field. Not combined with signed.',
    ),
  signed: z
    .boolean()
    .optional()
    .describe(
      'Number fields only: show the value with its sign, as for a bonus, e.g. "+3", "+0", "-1". Store the plain number. Not combined with abilityModifier.',
    ),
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
    species: z.string().optional(),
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
    .optional()
    .describe("Full description (markdown allowed)"),
  backstory: z.string().optional().describe("History before the story begins"),
  secrets: z
    .string()
    .optional()
    .describe("Hidden truths; never shown on public wikis"),
  notes: z.string().optional().describe("Author notes"),
  imageUrl: z
    .string()
    .url()
    .optional()
    .describe(
      "External image URL to show for the entity. Normally this is the URL of the profile image chosen in the entity's gallery; setting it directly makes no gallery image the profile image.",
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
  const { pronouns: _hidden, ...character } = entity.character;
  return { ...entity, character };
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
) {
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
      const rows = await entities.findAllByProject(ctx.projectId, {
        type,
        q,
        kind,
      });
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
        "Everything about one entity: all text fields (including secrets and notes), a character's gender and pronouns (pronouns only while the world uses them), other names (names: name, secret, and the start and end of the period each holds for, as an event or a date), status changes in timeline order (statuses: id, status, secret, eventId, eventName, eventDate, and needsEvent, which is true when the change's event was deleted and eventDate is the date it kept), relationships in both directions read from this entity's side (relationships: id, kind, direction, label for this entity's side, which is absent on the target side of an older relationship saved with only the source's label, otherSideLabel, the deprecated bidirectional, description, start, end, period, age with ageText for this entity's age at the start when it is a character or organization with a life start such as Born or Founded, and other; memberships are relationships with kind membership), timeline events it appears in, linked lore articles, tags, and its image gallery (gallery: imageId, url, label, caption, position, isProfile, crop, and size per image in display order, for the gallery tools; imageUrl is the profile image's url; image URLs of private worlds need the owner's session or an API key to open). fieldValues lists its custom or item type field values in display order with label, section, unit, a readable display string, and the entity an entity_ref points at; retired: true marks a value whose field was removed from the schema. A slug the entity had before a rename, or the slug form of an other name no other entity has, also finds it; slug in the result is the current one. formerSlugs lists the old slugs that still lead to this entity, each with the name it had then and public, which is true when the public wiki follows the slug too; it does not while that name is one of the entity's secret names. Keys whose value is null are left out, so a missing key means the entity has no value there.",
      access: "read",
      linkedFrom: "Entity",
      input: z.object({ entitySlug: slugArg("entity") }),
    },
    async ({ entitySlug }) => {
      const e = await entities.findBySlugWithHub(ctx.projectId, entitySlug);
      const fieldValues = await entities.describeFieldValues(ctx.projectId, e);
      const {
        sourceRelationships,
        targetRelationships,
        timelineEventEntities,
        loreArticleEntities,
        entityTags,
        ...rest
      } = e;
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

  reg.operation(
    "update_entity",
    {
      description:
        "Partially update an entity. Only the fields you pass change; renaming may change the slug (the response includes the current slug). Tags replace the existing tag set when provided. To add, change, or remove a single other name or status change, use namesPatch or statusesPatch; names and statuses replace the whole list.",
      references: "Entity",
      input: z.object({
        entitySlug: slugArg("entity"),
        name: z.string().min(1).max(100).optional(),
        ...contentFields,
        namesPatch: namesPatchField,
        statusesPatch: statusesPatchField,
      }),
    },
    async ({ entitySlug, ...updates }) => {
      const before =
        updates.character?.gender !== undefined
          ? await entities.findBySlug(ctx.projectId, entitySlug)
          : null;
      const updated = await entities.update(
        ctx.projectId,
        entitySlug,
        updates as UpdateEntityDto,
        auditContextFromMcp(ctx),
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
          "Get the custom field schema defined for a built-in entity type (CHARACTER, LOCATION, or ORGANIZATION): `kinds`, the kinds the world defines for the type (such as Droid), and `fieldSchema`, the field definitions. A field with a `kind` applies only to entities of that kind.",
        access: "read",
        input: z.object({
          entityType: z
            .enum(CONFIGURABLE_ENTITY_TYPES)
            .describe("The built-in entity type"),
        }),
      },
      async ({ entityType }) => ({
        kinds: await entityFieldSchemas.getKinds(ctx.projectId, entityType),
        fieldSchema: await entityFieldSchemas.getSchema(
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
          "The templates the web app offers when a world is created, such as a 5e campaign: each one's custom types and fields, the kinds and fields it gives the built-in types, tags, calendar, and the relationship labels its descriptions ask for (inventory as Carries / Carried by, for example). Use it to fill a templated world's fields the way the template means them; the connected world's own fields, which its owner may have changed since, are in get_entity_field_schema and get_entity_types. In a refersTo, customType names another type of the same template by its key. A template with an attribution must show it wherever its content is reproduced.",
        access: "read",
        input: z.object({
          key: z
            .enum(WORLD_TEMPLATES.map((t) => t.key) as [string, ...string[]])
            .optional()
            .describe("One template's key; leave out for all of them"),
        }),
      },
      async ({ key }) =>
        WORLD_TEMPLATES.filter((t) => key === undefined || t.key === key),
    );

    reg.operation(
      "update_entity_field_schema",
      {
        description:
          "Create or replace the custom field schema for a built-in entity type (CHARACTER, LOCATION, or ORGANIZATION). Each field definition has: key, label, type (text/textarea/number/boolean/select/multi_select/date/url/entity_ref), and optional options (for select/multi_select), required, description, section, placement (summary or sheet), kind, and for number fields unit, min, max, step, abilityModifier (an ability score shown with its modifier), and signed (a bonus shown with its sign; not both). A url field's values must be http or https addresses. Send kinds to replace the type's kinds first (a kind entities or fields still use can't be removed).",
        input: z.object({
          entityType: z
            .enum(CONFIGURABLE_ENTITY_TYPES)
            .describe("The built-in entity type"),
          fieldSchema: z
            .array(fieldDefinitionSchema)
            .describe("The complete field schema (replaces existing)"),
          kinds: z
            .array(z.string().min(1).max(60))
            .max(50)
            .optional()
            .describe(
              "The type's kinds, in order (replaces existing), e.g. Droid and Clone for characters",
            ),
        }),
      },
      async ({ entityType, fieldSchema, kinds }) => {
        // Kinds and fields are saved and checked together, as one change.
        await entityFieldSchemas.saveSchema(
          ctx.projectId,
          entityType,
          { fieldSchema, kinds },
          auditContextFromMcp(ctx),
        );
        return textResult(
          `Updated custom field schema for ${entityType} with ${fieldSchema.length} field(s).`,
        );
      },
    );
  }
}
