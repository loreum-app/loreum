/**
 * A comparable picture of the world's content. The runner snapshots the world
 * after seeding and again after the agent finishes; every difference must be
 * one the task asked for, so a check also catches changes nobody requested.
 */
import { PrismaClient } from "../../generated/prisma/client";

export type Row = Record<string, unknown>;

export const SNAPSHOT_TABLES = [
  "project",
  "styleGuide",
  "itemType",
  "entity",
  "entityName",
  "entityStatus",
  "entityTag",
  "entityImage",
  "tag",
  "orgMember",
  "relationship",
  "era",
  "timelineEvent",
  "timelineEventEntity",
  "loreArticle",
  "loreArticleTag",
  "loreCategory",
  "work",
  "chapter",
  "scene",
  "sceneCharacter",
  "plotline",
  "plotPoint",
  "plotPointEntity",
] as const;
export type SnapshotTable = (typeof SNAPSHOT_TABLES)[number];

/** Each table's rows by key. */
export type Snapshot = Record<SnapshotTable, Map<string, Row>>;

export interface Change {
  table: SnapshotTable;
  key: string;
  kind: "added" | "removed" | "changed";
  before?: Row;
  after?: Row;
}

/** Columns that change on every write or aren't world content. */
const IGNORED = new Set([
  "id",
  "projectId",
  "createdAt",
  "updatedAt",
  "searchVector",
]);

/** Every stored column of a row except the ignored ones. */
function columns(row: object | null | undefined): Row {
  if (!row) return {};
  return Object.fromEntries(
    Object.entries(row).filter(([field]) => !IGNORED.has(field)),
  );
}

function keyed<T extends object>(
  rows: T[],
  key: (row: T) => string,
  pick: (row: T) => Row = columns,
) {
  return new Map(rows.map((row) => [key(row), pick(row)]));
}

/**
 * An entity with its type-specific columns (character, location,
 * organization, item) merged in. A column whose name the entity already has
 * is prefixed with the type, such as characterStatus.
 */
function entityRow(e: {
  character: object | null;
  location: object | null;
  organization: object | null;
  item: object | null;
}): Row {
  const { character, location, organization, item, ...entity } = e;
  const row = columns(entity);
  for (const [type, details] of Object.entries({
    character,
    location,
    organization,
    item,
  })) {
    for (const [field, value] of Object.entries(columns(details))) {
      if (field === "entityId") continue;
      const name =
        field in row
          ? `${type}${field[0]!.toUpperCase()}${field.slice(1)}`
          : field;
      row[name] = value;
    }
  }
  return row;
}

export async function takeSnapshot(
  prisma: PrismaClient,
  projectId: string,
): Promise<Snapshot> {
  const inProject = { projectId };
  const [
    project,
    styleGuides,
    itemTypes,
    entities,
    entityNames,
    entityStatuses,
    entityTags,
    entityImages,
    tags,
    orgMembers,
    relationships,
    eras,
    events,
    eventEntities,
    lore,
    loreTags,
    loreCategories,
    works,
    chapters,
    scenes,
    sceneCharacters,
    plotlines,
    plotPoints,
    plotPointEntities,
  ] = await Promise.all([
    prisma.project.findMany({ where: { id: projectId } }),
    prisma.styleGuide.findMany({ where: inProject }),
    prisma.itemType.findMany({ where: inProject }),
    prisma.entity.findMany({
      where: inProject,
      include: {
        character: true,
        location: true,
        organization: true,
        item: true,
      },
    }),
    prisma.entityName.findMany({ where: { entity: inProject } }),
    prisma.entityStatus.findMany({ where: { entity: inProject } }),
    prisma.entityTag.findMany({ where: { entity: inProject } }),
    prisma.entityImage.findMany({ where: { entity: inProject } }),
    prisma.tag.findMany({ where: inProject }),
    prisma.orgMember.findMany({
      where: { organization: { entity: inProject } },
    }),
    prisma.relationship.findMany({ where: inProject }),
    prisma.era.findMany({ where: inProject }),
    prisma.timelineEvent.findMany({ where: inProject }),
    prisma.timelineEventEntity.findMany({
      where: { timelineEvent: inProject },
    }),
    prisma.loreArticle.findMany({ where: inProject }),
    prisma.loreArticleTag.findMany({ where: { loreArticle: inProject } }),
    prisma.loreCategory.findMany({ where: inProject }),
    prisma.work.findMany({ where: inProject }),
    prisma.chapter.findMany({ where: { work: inProject } }),
    prisma.scene.findMany({ where: { chapter: { work: inProject } } }),
    prisma.sceneCharacter.findMany({
      where: { scene: { chapter: { work: inProject } } },
    }),
    prisma.plotline.findMany({ where: inProject }),
    prisma.plotPoint.findMany({ where: { plotline: inProject } }),
    prisma.plotPointEntity.findMany({
      where: { plotPoint: { plotline: inProject } },
    }),
  ]);

  return {
    project: keyed(project, (p) => p.id),
    styleGuide: keyed(styleGuides, (g) => g.projectId),
    itemType: keyed(itemTypes, (t) => t.id),
    entity: keyed(entities, (e) => e.id, entityRow),
    entityName: keyed(entityNames, (n) => n.id),
    entityStatus: keyed(entityStatuses, (s) => s.id),
    entityTag: keyed(entityTags, (t) => `${t.entityId}:${t.tagId}`),
    entityImage: keyed(entityImages, (i) => `${i.entityId}:${i.imageId}`),
    tag: keyed(tags, (t) => t.id),
    orgMember: keyed(orgMembers, (m) => `${m.organizationId}:${m.characterId}`),
    relationship: keyed(relationships, (r) => r.id),
    era: keyed(eras, (e) => e.id),
    timelineEvent: keyed(events, (e) => e.id),
    timelineEventEntity: keyed(
      eventEntities,
      (l) => `${l.timelineEventId}:${l.entityId}`,
      (l) => ({ ...columns(l), eventId: l.timelineEventId }),
    ),
    loreArticle: keyed(lore, (a) => a.id),
    loreArticleTag: keyed(loreTags, (t) => `${t.loreArticleId}:${t.tagId}`),
    loreCategory: keyed(loreCategories, (c) => c.id),
    work: keyed(works, (w) => w.id),
    chapter: keyed(chapters, (c) => c.id),
    scene: keyed(scenes, (s) => s.id),
    sceneCharacter: keyed(sceneCharacters, (c) => `${c.sceneId}:${c.entityId}`),
    plotline: keyed(plotlines, (p) => p.id),
    plotPoint: keyed(plotPoints, (p) => p.id),
    plotPointEntity: keyed(
      plotPointEntities,
      (e) => `${e.plotPointId}:${e.entityId}`,
    ),
  };
}

export function diffSnapshots(before: Snapshot, after: Snapshot): Change[] {
  const changes: Change[] = [];
  for (const table of SNAPSHOT_TABLES) {
    const old = before[table];
    const now = after[table];
    for (const [key, row] of old) {
      const next = now.get(key);
      if (!next) changes.push({ table, key, kind: "removed", before: row });
      else if (JSON.stringify(row) !== JSON.stringify(next))
        changes.push({ table, key, kind: "changed", before: row, after: next });
    }
    for (const [key, row] of now) {
      if (!old.has(key))
        changes.push({ table, key, kind: "added", after: row });
    }
  }
  return changes;
}

/** The fields whose values differ between a changed row's two versions. */
export function changedFields(change: Change): string[] {
  if (change.kind !== "changed") return [];
  return Object.keys(change.after!).filter(
    (field) =>
      JSON.stringify(change.before![field]) !==
      JSON.stringify(change.after![field]),
  );
}

export function describeChange(change: Change): string {
  const fields =
    change.kind === "changed" ? ` (${changedFields(change).join(", ")})` : "";
  const row = change.after ?? change.before;
  const label = row?.name ?? row?.title ?? row?.label ?? change.key;
  return `${change.kind} ${change.table} "${String(label)}"${fields}`;
}
