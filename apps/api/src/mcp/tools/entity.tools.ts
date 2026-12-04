import { z } from "zod";
import { EntitiesService } from "../../entities/entities.service";
import { EntityFieldSchemasService } from "../../entity-field-schemas/entity-field-schemas.service";
import { FIELD_TYPES } from "../../entity-field-schemas/field-schema";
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
import {
  ToolRegistrar,
  slugArg,
  textResult,
  referenceSafeName,
} from "../tool-utils";

const ENTITY_TYPES = ["CHARACTER", "LOCATION", "ORGANIZATION", "ITEM"] as const;

const FIELD_VALUE_RULES =
  'Values must match the field type exactly: number fields take JSON numbers within the field min and max (the string "172" is rejected), boolean fields true/false, multi_select a list of its options, select one of its options, entity_ref the id of an entity in this world, others text. On update, only the keys you send change; send null for a key to remove it, including keys no longer in the schema.';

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
      'entity_ref only: which entities the web picker offers, "CHARACTER", "LOCATION", "ORGANIZATION", or a custom type id from get_entity_types. It keeps working when the type is renamed. Omit for any entity.',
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
  section: z
    .string()
    .min(1)
    .max(60)
    .optional()
    .describe(
      'Section the field is grouped under, e.g. "Offense" or "Defense". Sections show in the order their first field appears.',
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
      .describe("Entity id of the parent organization"),
    customFields: customFieldsSchema,
  })
  .optional()
  .describe("Organization-only fields (type ORGANIZATION)");

const itemFields = z
  .object({
    itemTypeId: z
      .string()
      .optional()
      .describe("Custom item type id from get_entity_types"),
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
  z
    .object({
      eventId: z
        .string()
        .optional()
        .describe(
          `A timeline event id (get_timeline); the period ${side === "start" ? "starts where the event starts" : "ends where the event ends"}`,
        ),
      date: z
        .string()
        .max(100)
        .optional()
        .describe(
          "ISO YYYY-MM-DD in standard-calendar worlds; an optional label in custom-calendar worlds (see get_project → timeline.dateGuide)",
        ),
      dateValue: z
        .number()
        .optional()
        .describe(
          "Numeric position; custom-calendar worlds only, required there",
        ),
    })
    .nullable()
    .optional()
    .describe(
      `${side === "start" ? "Start" : "End"} of the period the name holds for: an eventId or a date, not both. Omit or null for a period open at the ${side}.`,
    );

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
      secret: z
        .boolean()
        .optional()
        .describe("Secret names are never shown or matched on the public wiki"),
      start: nameBound("start"),
      end: nameBound("end"),
    }),
  )
  .max(MAX_ENTITY_NAMES)
  .optional()
  .describe(
    "Other names the entity is known by (aliases, titles, former names), in order. [[...]] references, search, and list_entities q find the entity by any of them. A name with a start or end holds for that period: timeline events report it as the entity's displayName when it applies at the event's date (the first applicable name in this order wins). Each name must differ from the main name and from the others, ignoring case; two entities may share a name, which makes [[that name]] ambiguous. On update this replaces the whole list; send [] to remove all, and send the current list back, each name with its id, together with your change to keep the rest.",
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
    "Status changes over the timeline, e.g. Alive at a birth event and Deceased at a death event. Each status takes effect at its event and holds until the entity's next change; changes are ordered by their event's date, so moving an event moves its change, and changes at the same event keep the order sent. Every change needs an event; there are no free dates. Replaces the deprecated character and organization status field. On update this replaces the whole list; send [] to remove all, and send the current list back with your change to keep the rest.",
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
  names: namesField,
  statuses: statusesField,
  character: characterFields,
  location: locationFields,
  organization: organizationFields,
  item: itemFields,
};

/** Flatten join tables so the model sees tags as names, not nested rows. */
function shapeEntity<T extends { entityTags?: { tag: { name: string } }[] }>(
  e: T,
) {
  const { entityTags, ...rest } = e;
  return { ...rest, tags: entityTags?.map((t) => t.tag.name) ?? [] };
}

/** An organization and its members by name, for the membership tools. */
function shapeMembers(org: {
  slug: string;
  name: string;
  organization: {
    members: {
      role: string | null;
      character: { entity: { slug: string; name: string } };
    }[];
  } | null;
}) {
  return {
    organization: { slug: org.slug, name: org.name },
    members: (org.organization?.members ?? [])
      .map((m) => ({
        slug: m.character.entity.slug,
        name: m.character.entity.name,
        role: m.role,
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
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
      }),
    },
    async ({ type, q }) => {
      const rows = await entities.findAllByProject(ctx.projectId, { type, q });
      return rows.map(shapeEntity);
    },
  );

  reg.tool(
    "get_entity",
    {
      title: "Get entity",
      description:
        "Everything about one entity: all text fields (including secrets and notes), other names (names: name, secret, and the start and end of the period each holds for, as an event or a date), status changes in timeline order (statuses: id, status, secret, eventId, eventName, eventDate, and needsEvent, which is true when the change's event was deleted and eventDate is the date it kept), relationships in both directions, timeline events it appears in, linked lore articles, tags, organization membership, and its image gallery (gallery: imageId, url, label, caption, position, isProfile, crop, and size per image in display order, for the gallery tools; imageUrl is the profile image's url; image URLs of private worlds need the owner's session or an API key to open). fieldValues lists its custom or item type field values in display order with label, section, unit, a readable display string, and the entity an entity_ref points at; retired: true marks a value whose field was removed from the schema. A slug the entity had before a rename, or the slug form of an other name no other entity has, also finds it; slug in the result is the current one.",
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
      return {
        ...rest,
        tags: entityTags.map((t) => t.tag.name),
        relationships: [
          ...sourceRelationships.map((r) => ({
            id: r.id,
            direction: "outgoing",
            label: r.label,
            description: r.description,
            bidirectional: r.bidirectional,
            other: r.targetEntity,
          })),
          ...targetRelationships.map((r) => ({
            id: r.id,
            direction: "incoming",
            label: r.label,
            description: r.description,
            bidirectional: r.bidirectional,
            other: r.sourceEntity,
          })),
        ],
        timelineEvents: timelineEventEntities.map((t) => ({
          ...t.timelineEvent,
          role: t.role,
        })),
        loreArticles: loreArticleEntities.map((l) => l.loreArticle),
        fieldValues,
      };
    },
  );

  reg.tool(
    "create_entity",
    {
      title: "Create entity",
      description:
        "Create a character, location, organization, or item. Returns the new entity including its slug. Check with search_project first to avoid duplicates.",
      access: "write",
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
      return shapeEntity(created);
    },
  );

  reg.tool(
    "update_entity",
    {
      title: "Update entity",
      description:
        "Partially update an entity. Only the fields you pass change; renaming may change the slug (the response includes the current slug). Tags replace the existing tag set when provided.",
      access: "write",
      references: "Entity",
      idempotent: true,
      input: z.object({
        entitySlug: slugArg("entity"),
        name: z.string().min(1).max(100).optional(),
        ...contentFields,
      }),
    },
    async ({ entitySlug, ...updates }) => {
      const updated = await entities.update(
        ctx.projectId,
        entitySlug,
        updates as UpdateEntityDto,
        auditContextFromMcp(ctx),
      );
      const { entityTags, ...rest } = updated;
      return { ...rest, tags: entityTags.map((t) => t.tag.name) };
    },
  );

  reg.tool(
    "delete_entity",
    {
      title: "Delete entity",
      description:
        "Delete an entity together with its relationships, tag links, gallery, other names, organization memberships, and its links to timeline events, lore articles, plot points, and scenes (including point-of-view appearances). Scenes and plot points set at it as their location are kept but unlinked, and the child organizations of a deleted organization become top-level. The delete is recorded in the world's history, and undo_change restores the entity with all of those links. Confirm with the user before deleting.",
      access: "write",
      destructive: true,
      idempotent: true,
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

  reg.tool(
    "add_org_member",
    {
      title: "Add organization member",
      description:
        "Make a character a member of an organization, optionally with a role. Both are addressed by entity slug (list_entities with type ORGANIZATION or CHARACTER). Returns the organization's members.",
      access: "write",
      input: z.object({
        organizationSlug: slugArg("organization"),
        characterSlug: slugArg("character"),
        role: z
          .string()
          .max(200)
          .optional()
          .describe("Role within the organization, e.g. founder, spy"),
      }),
    },
    async ({ organizationSlug, characterSlug, role }) =>
      shapeMembers(
        await entities.addOrgMember(
          ctx.projectId,
          organizationSlug,
          characterSlug,
          role,
          auditContextFromMcp(ctx),
        ),
      ),
  );

  reg.tool(
    "remove_org_member",
    {
      title: "Remove organization member",
      description:
        "Take a character out of an organization. Both entities are kept. The change is recorded in the world's history, and undo_change restores the membership with its role. Confirm with the user before removing. Returns the organization's remaining members.",
      access: "write",
      destructive: true,
      idempotent: true,
      input: z.object({
        organizationSlug: slugArg("organization"),
        characterSlug: slugArg("character"),
      }),
    },
    async ({ organizationSlug, characterSlug }) =>
      shapeMembers(
        await entities.removeOrgMember(
          ctx.projectId,
          organizationSlug,
          characterSlug,
          auditContextFromMcp(ctx),
        ),
      ),
  );

  // ── Entity field schema tools ──

  if (entityFieldSchemas) {
    reg.tool(
      "get_entity_field_schema",
      {
        title: "Get entity field schema",
        description:
          "Get the custom field schema defined for a built-in entity type (CHARACTER, LOCATION, or ORGANIZATION). Returns an array of field definitions that describe what custom fields exist for entities of this type in the current project.",
        access: "read",
        input: z.object({
          entityType: z
            .enum(CONFIGURABLE_ENTITY_TYPES)
            .describe("The built-in entity type"),
        }),
      },
      async ({ entityType }) => {
        return entityFieldSchemas.getSchema(ctx.projectId, entityType);
      },
    );

    reg.tool(
      "update_entity_field_schema",
      {
        title: "Update entity field schema",
        description:
          "Create or replace the custom field schema for a built-in entity type (CHARACTER, LOCATION, or ORGANIZATION). Each field definition has: key, label, type (text/textarea/number/boolean/select/multi_select/date/url/entity_ref), and optional options (for select/multi_select), required, description, section, and for number fields unit, min, max, and step.",
        access: "write",
        idempotent: true,
        input: z.object({
          entityType: z
            .enum(CONFIGURABLE_ENTITY_TYPES)
            .describe("The built-in entity type"),
          fieldSchema: z
            .array(fieldDefinitionSchema)
            .describe("The complete field schema (replaces existing)"),
        }),
      },
      async ({ entityType, fieldSchema }) => {
        await entityFieldSchemas.upsertSchema(
          ctx.projectId,
          entityType,
          fieldSchema,
          auditContextFromMcp(ctx),
        );
        return textResult(
          `Updated custom field schema for ${entityType} with ${fieldSchema.length} field(s).`,
        );
      },
    );
  }
}
