import type { Prisma } from "../../generated/prisma/client";
import type { Tx } from "../audit/record-snapshot";
import { readFieldSchema } from "../entity-field-schemas/field-schema";
import { entitySheetSeenBy } from "../entity-field-schemas/wiki-sheet";
import {
  contentsOf,
  contentsShownTo,
  mapsShownTo,
  type ShownContents,
} from "../maps/map-contents";
import { readableWhere } from "../notes/notes.service";
import { markerIds } from "../sections/section-text";
import { shownTagWhere } from "../tags/tags.service";
import type { Visibility } from "../world-access/visibility";
import type { WorldViewer } from "../world-access/world-viewer";
import type { MapRoute, SearchKind } from "@loreum/types";
import { STORYBOARD, type SearchHit } from "./search-hits";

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
/**
 * The kinds whose parts players can read. A quest's and a conversation's are
 * the authors' alone.
 */
const PARENTS = new Set<SearchKind>(["entity", "lore", "timeline", "map"]);
const ON_A_MAP = new Set(["map_layers", "map_regions", "map_routes"]);

/** The hits the reader may see; see the top of this file. */
export async function readableHits(
  db: Tx,
  projectId: string,
  hits: readonly SearchHit[],
  { visibility, viewer }: SearchReader,
): Promise<SearchHit[]> {
  const inOpenRecord = await parentRule(db, projectId, hits, visibility);
  const open = hits.filter(
    (hit) => isOpen(hit, visibility) && inOpenRecord(hit),
  );
  const from = (source: string) => open.filter((hit) => hit.source === source);
  const [customFields, sections, onMaps, tags, notes, prose] =
    await Promise.all([
      customFieldRule(
        db,
        projectId,
        open.filter((hit) => hit.field.startsWith(CUSTOM_FIELD)),
        visibility,
      ),
      sectionRule(db, from("text_sections"), visibility),
      mapRule(
        db,
        projectId,
        open.filter((hit) => ON_A_MAP.has(hit.source)),
        visibility,
      ),
      tagRule(db, projectId, from("tags"), visibility),
      noteRule(db, projectId, from("member_notes"), viewer),
      proseRule(db, projectId, open.filter(isSceneProse), visibility),
    ]);
  return open.filter((hit) => {
    if (hit.field.startsWith(CUSTOM_FIELD)) return customFields(hit);
    if (hit.source === "text_sections") return sections(hit);
    if (ON_A_MAP.has(hit.source)) return onMaps(hit);
    if (hit.source === "tags") return tags(hit);
    if (hit.source === "member_notes") return notes(hit);
    if (isSceneProse(hit)) return prose(hit);
    return true;
  });
}

/** The rules that need only the row and the reader. */
function isOpen(hit: SearchHit, reader: Visibility): boolean {
  if (!reader.restricted) return true;
  if (
    reader.hides(hit.recordId) ||
    hit.gates.some((id) => reader.hides(id)) ||
    (STORYBOARD.has(hit.kind) && !reader.readsStoryboard) ||
    !(isNameAtCutoff(hit, reader)
      ? !hit.secret
      : reader.shows({ id: hit.partId, secret: hit.secret }))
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

/**
 * Whether it is the name that the reader sees its entity by at the story
 * cutoff. Its row can be hidden because of when the name ends, and the name
 * still finds the entity (see Visibility.where.knownName).
 */
const isNameAtCutoff = (hit: SearchHit, reader: Visibility) =>
  hit.source === "entity_names" && reader.hidden!.asOfNames.has(hit.partId);

/**
 * Whether the reader may open the record that a hit is a part of, by the
 * record as it is now. A part has no marker of its own for this: a map's
 * region doesn't say that the map's place is secret.
 */
async function parentRule(
  db: Tx,
  projectId: string,
  hits: readonly SearchHit[],
  reader: Visibility,
): Promise<Rule> {
  if (!reader.restricted) return all;
  const idsOf = (kind: SearchKind) => [
    ...new Set(
      hits.filter((hit) => hit.kind === kind).map((hit) => hit.recordId),
    ),
  ];
  const entities = idsOf("entity");
  const lore = idsOf("lore");
  const events = idsOf("timeline");
  const maps = idsOf("map");
  const marked = (ids: string[]) => ({
    where: { projectId, id: { in: ids } },
    select: { id: true, secret: true },
  });
  const [markedRecords, openMaps] = await Promise.all([
    Promise.all([
      entities.length ? db.entity.findMany(marked(entities)) : [],
      lore.length ? db.loreArticle.findMany(marked(lore)) : [],
      events.length ? db.timelineEvent.findMany(marked(events)) : [],
    ]),
    maps.length
      ? db.map.findMany({
          where: { projectId, id: { in: maps }, ...mapsShownTo(reader) },
          select: { id: true },
        })
      : [],
  ]);
  const open = new Set([
    ...markedRecords
      .flat()
      .filter((record) => reader.shows(record))
      .map(({ id }) => id),
    ...openMaps.map(({ id }) => id),
  ]);
  return (hit) => !PARENTS.has(hit.kind) || open.has(hit.recordId);
}

const all: Rule = () => true;
const none: Rule = () => false;

/** Values the record's page shows this reader (see entitySheetSeenBy). */
async function customFieldRule(
  db: Tx,
  projectId: string,
  hits: readonly SearchHit[],
  reader: Visibility,
): Promise<Rule> {
  if (!hits.length) return none;
  const [builtInTypes, itemTypes] = await Promise.all([
    db.entityFieldSchema.findMany({
      where: { projectId },
      select: { entityType: true, fieldSchema: true, showSheetOnWiki: true },
    }),
    db.itemType.findMany({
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
    const { values } = entitySheetSeenBy(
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
  db: Tx,
  hits: readonly SearchHit[],
  reader: Visibility,
): Promise<Rule> {
  if (!hits.length) return none;
  if (!reader.restricted) return all;
  const sections = await reader.sectionsNow(
    hits.map((hit) => hit.partId),
    { db },
  );
  if (!sections.length) return none;
  const where = { id: { in: sections.map((section) => section.recordId) } };
  const records = (
    await Promise.all([
      db.entity.findMany({
        where,
        select: { id: true, description: true, backstory: true, notes: true },
      }),
      db.loreArticle.findMany({
        where,
        select: { id: true, content: true },
      }),
      db.timelineEvent.findMany({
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
  db: Tx,
  projectId: string,
  hits: readonly SearchHit[],
  reader: Visibility,
): Promise<Rule> {
  if (!reader.restricted) return all;
  const names = new Map<string, string | null>();
  for (const mapId of new Set(hits.map((hit) => hit.recordId))) {
    const stored = await contentsOf(db, { projectId, id: mapId });
    const shown = contentsShownTo(reader, stored);
    const routes = await routesShownTo(db, reader, shown);
    // A region of a renamed record is shown by the record's earlier name.
    const written = new Map(stored.regions.map(({ id, name }) => [id, name]));
    for (const { id, name } of shown.regions) {
      if (written.get(id) === name) names.set(id, name);
    }
    for (const { id, name } of [...shown.layersHolding(routes), ...routes]) {
      names.set(id, name);
    }
  }
  return (hit) => names.has(hit.partId);
}

/** The routes a reader's map draws: a journey's only with its journey. */
async function routesShownTo(
  db: Tx,
  reader: Visibility,
  { routes, hidesJourney }: ShownContents,
): Promise<MapRoute[]> {
  const eventIds = routes.flatMap((route) => route.eventId ?? []);
  if (!eventIds.length) return routes;
  const events = await db.timelineEvent.findMany({
    where: { id: { in: eventIds } },
    select: { id: true, locationId: true, travelledFromId: true },
  });
  const shown = new Set(
    events
      .filter(
        ({ id, locationId, travelledFromId }) =>
          locationId !== null &&
          travelledFromId !== null &&
          ![id, locationId, travelledFromId].some((it) => reader.hides(it)) &&
          !hidesJourney({ id, locationId, travelledFromId }),
      )
      .map((event) => event.id),
  );
  return routes.filter(
    (route) => route.eventId === null || shown.has(route.eventId),
  );
}

async function tagRule(
  db: Tx,
  projectId: string,
  hits: readonly SearchHit[],
  reader: Visibility,
): Promise<Rule> {
  if (!hits.length || !reader.restricted) return all;
  const shown = await db.tag.findMany({
    where: { projectId, ...idIn(hits), ...shownTagWhere(reader) },
    select: { id: true },
  });
  return among(shown);
}

async function noteRule(
  db: Tx,
  projectId: string,
  hits: readonly SearchHit[],
  viewer: WorldViewer | null,
): Promise<Rule> {
  if (!hits.length || !viewer) return none;
  const shown = await db.memberNote.findMany({
    where: { projectId, ...idIn(hits), ...readableWhere(viewer) },
    select: { id: true },
  });
  return among(shown);
}

/** Whether a row of the index holds the written text of a scene. */
export const isSceneProse = (row: { source: string; field: string }) =>
  row.source === "scenes" && row.field === "content";

/** Which of these scenes belong to a work that publishes its manuscript. */
export async function publishedScenes(
  db: Tx,
  projectId: string,
  sceneIds: readonly string[],
): Promise<ReadonlySet<string>> {
  if (!sceneIds.length) return new Set();
  const scenes = await db.scene.findMany({
    where: {
      projectId,
      id: { in: [...new Set(sceneIds)] },
      chapter: { work: { publishManuscript: true } },
    },
    select: { id: true },
  });
  return new Set(scenes.map((scene) => scene.id));
}

/** Scenes' texts: everyone but the authors reads only published ones. */
async function proseRule(
  db: Tx,
  projectId: string,
  hits: readonly SearchHit[],
  reader: Visibility,
): Promise<Rule> {
  if (!reader.restricted) return all;
  const published = await publishedScenes(
    db,
    projectId,
    hits.map((hit) => hit.recordId),
  );
  return (hit) => published.has(hit.recordId);
}

const idIn = (hits: readonly SearchHit[]): { id: Prisma.StringFilter } => ({
  id: { in: [...new Set(hits.map((hit) => hit.recordId))] },
});

function among(records: readonly { id: string }[]): Rule {
  const ids = new Set(records.map((record) => record.id));
  return (hit) => ids.has(hit.recordId);
}
