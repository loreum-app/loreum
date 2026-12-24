import type { Prisma } from "../../generated/prisma/client";
import { fieldsFrom } from "../entities/entities.service";
import { readFieldSchema } from "../entity-field-schemas/field-schema";
import { contentsOf, contentsShownTo } from "../maps/map-contents";
import { readableWhere } from "../notes/notes.service";
import type { PrismaService } from "../prisma/prisma.service";
import { markerIds } from "../sections/section-text";
import { shownTagWhere } from "../tags/tags.service";
import type { Visibility } from "../world-access/visibility";
import type { WorldViewer } from "../world-access/world-viewer";
import type { SearchHit } from "./search-hits";

/*
 * Which rows of the search index a reader may see. The rules are the ones
 * every other read uses: Visibility for records, names, and sections, and
 * the shared rules for sheets, maps, tags, and notes. Whatever ranks, counts,
 * limits, or quotes a match works on what readableHits returns.
 */

/** Who searches. Notes need the viewer: their audience is a person's. */
export interface SearchReader {
  visibility: Visibility;
  /** Null when the search isn't to find members' notes. */
  viewer: WorldViewer | null;
}

type Rule = (hit: SearchHit) => boolean;

const CUSTOM_FIELD = "customFields.";
const ON_A_MAP = new Set(["map_layers", "map_regions", "map_routes"]);

/** The hits the reader may see; see the top of this file. */
export async function readableHits(
  prisma: PrismaService,
  projectId: string,
  hits: readonly SearchHit[],
  { visibility, viewer }: SearchReader,
): Promise<SearchHit[]> {
  const open = hits.filter((hit) => isOpen(hit, visibility));
  const from = (source: string) => open.filter((hit) => hit.source === source);
  const [customFields, sections, onMaps, tags, notes] = await Promise.all([
    customFieldRule(
      prisma,
      projectId,
      open.filter((hit) => hit.field.startsWith(CUSTOM_FIELD)),
      visibility,
    ),
    sectionRule(prisma, from("text_sections"), visibility),
    mapRule(
      prisma,
      projectId,
      open.filter((hit) => ON_A_MAP.has(hit.source)),
      visibility,
    ),
    tagRule(prisma, projectId, from("tags"), visibility),
    noteRule(prisma, projectId, from("member_notes"), viewer),
  ]);
  return open.filter((hit) => {
    if (hit.field.startsWith(CUSTOM_FIELD)) return customFields(hit);
    if (hit.source === "text_sections") return sections(hit);
    if (ON_A_MAP.has(hit.source)) return onMaps(hit);
    if (hit.source === "tags") return tags(hit);
    if (hit.source === "member_notes") return notes(hit);
    return true;
  });
}

/** The rules that need only the row and the reader. */
function isOpen(hit: SearchHit, reader: Visibility): boolean {
  if (!reader.restricted) return true;
  if (
    reader.hides(hit.recordId) ||
    hit.gates.some((id) => reader.hides(id)) ||
    !reader.shows({ id: hit.partId, secret: hit.secret })
  ) {
    return false;
  }
  if (hit.source === "entities" && hit.field === "name") {
    // Its name after the story cutoff.
    return !reader.hidden!.asOf.has(hit.recordId);
  }
  return (
    !hit.authorsOnly ||
    (hit.field === "secrets" && reader.readsSecretsOf(hit.recordId))
  );
}

const all: Rule = () => true;
const none: Rule = () => false;

/** Values the record's page shows this reader (see fieldsFrom). */
async function customFieldRule(
  prisma: PrismaService,
  projectId: string,
  hits: readonly SearchHit[],
  reader: Visibility,
): Promise<Rule> {
  if (!hits.length) return none;
  const [builtInTypes, itemTypes] = await Promise.all([
    prisma.entityFieldSchema.findMany({
      where: { projectId },
      select: { entityType: true, fieldSchema: true, showSheetOnWiki: true },
    }),
    prisma.itemType.findMany({
      where: { projectId },
      select: { id: true, fieldSchema: true, showSheetOnWiki: true },
    }),
  ]);
  const builtIn = new Map(builtInTypes.map((type) => [type.entityType, type]));
  const custom = new Map(itemTypes.map((type) => [type.id, type]));
  // A link's stored value is an id, and a calculated field has none.
  const wordless = new Map(
    [...builtIn, ...custom].map(([key, type]) => [
      key as string,
      new Set(
        readFieldSchema(type.fieldSchema)
          .filter((f) => f.type === "entity_ref" || f.type === "calculated")
          .map((f) => f.key),
      ),
    ]),
  );
  return (hit) => {
    if (!hit.entityType) return false;
    const key = hit.field.slice(CUSTOM_FIELD.length);
    if (wordless.get(hit.itemTypeId ?? hit.entityType)?.has(key)) return false;
    const stored = { customFields: { [key]: true } };
    const isItem = hit.entityType === "ITEM";
    const { values } = fieldsFrom(
      {
        id: hit.recordId,
        type: hit.entityType,
        kind: hit.entityKind,
        character: isItem ? null : stored,
        location: null,
        organization: null,
        item: isItem
          ? {
              fields: stored.customFields,
              itemType: custom.get(hit.itemTypeId ?? "") ?? null,
            }
          : null,
      },
      builtIn.get(hit.entityType) ?? null,
      reader,
    );
    return Object.hasOwn(values, key);
  };
}

/**
 * Sections the reader may see now, in a text that has their marker: a
 * reader's text shows a section only where its marker is.
 */
async function sectionRule(
  prisma: PrismaService,
  hits: readonly SearchHit[],
  reader: Visibility,
): Promise<Rule> {
  if (!hits.length) return none;
  if (!reader.restricted) return all;
  const sections = await reader.sectionsNow(hits.map((hit) => hit.partId));
  if (!sections.length) return none;
  const where = { id: { in: sections.map((section) => section.recordId) } };
  const records = (
    await Promise.all([
      prisma.entity.findMany({
        where,
        select: { id: true, description: true, backstory: true, notes: true },
      }),
      prisma.loreArticle.findMany({
        where,
        select: { id: true, content: true },
      }),
      prisma.timelineEvent.findMany({
        where,
        select: { id: true, description: true },
      }),
    ])
  ).flat();
  const texts = new Map(
    records.map((record) => [
      record.id,
      record as unknown as Record<string, string | null>,
    ]),
  );
  const shown = new Set(
    sections
      .filter(({ id, recordId, field }) =>
        markerIds(texts.get(recordId)?.[field]).includes(id),
      )
      .map((section) => section.id),
  );
  return (hit) => shown.has(hit.partId);
}

/** Layers, regions, and routes as the reader's map shows and names them. */
async function mapRule(
  prisma: PrismaService,
  projectId: string,
  hits: readonly SearchHit[],
  reader: Visibility,
): Promise<Rule> {
  if (!reader.restricted) return all;
  const names = new Map<string, string | null>();
  for (const mapId of new Set(hits.map((hit) => hit.recordId))) {
    const stored = await contentsOf(prisma, { projectId, id: mapId });
    const shown = contentsShownTo(reader, stored);
    // A region of a renamed record is shown by the record's earlier name.
    const written = new Map(stored.regions.map(({ id, name }) => [id, name]));
    for (const { id, name } of shown.regions) {
      if (written.get(id) === name) names.set(id, name);
    }
    for (const { id, name } of [...shown.layers, ...shown.routes]) {
      names.set(id, name);
    }
  }
  return (hit) => names.has(hit.partId);
}

async function tagRule(
  prisma: PrismaService,
  projectId: string,
  hits: readonly SearchHit[],
  reader: Visibility,
): Promise<Rule> {
  if (!hits.length || !reader.restricted) return all;
  const shown = await prisma.tag.findMany({
    where: { projectId, ...idIn(hits), ...shownTagWhere(reader) },
    select: { id: true },
  });
  return among(shown);
}

async function noteRule(
  prisma: PrismaService,
  projectId: string,
  hits: readonly SearchHit[],
  viewer: WorldViewer | null,
): Promise<Rule> {
  if (!hits.length || !viewer) return none;
  const shown = await prisma.memberNote.findMany({
    where: { projectId, ...idIn(hits), ...readableWhere(viewer) },
    select: { id: true },
  });
  return among(shown);
}

const idIn = (hits: readonly SearchHit[]): { id: Prisma.StringFilter } => ({
  id: { in: [...new Set(hits.map((hit) => hit.recordId))] },
});

function among(records: readonly { id: string }[]): Rule {
  const ids = new Set(records.map((record) => record.id));
  return (hit) => ids.has(hit.recordId);
}
