/**
 * A comparable picture of the world's content. The runner snapshots the world
 * after seeding and again after the agent finishes; every difference must be
 * one the task asked for, so a check also catches changes nobody requested.
 */
import { PrismaClient } from "../../generated/prisma/client";

export type Row = Record<string, unknown>;

export const SNAPSHOT_TABLES = [
  "entity",
  "entityName",
  "entityStatus",
  "entityTag",
  "tag",
  "orgMember",
  "relationship",
  "era",
  "timelineEvent",
  "timelineEventEntity",
  "loreArticle",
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

/** Table → row key → the row's compared fields. */
export type Snapshot = Record<SnapshotTable, Map<string, Row>>;

export interface Change {
  table: SnapshotTable;
  key: string;
  kind: "added" | "removed" | "changed";
  before?: Row;
  after?: Row;
}

function keyed<T>(rows: T[], key: (row: T) => string, pick: (row: T) => Row) {
  return new Map(rows.map((row) => [key(row), pick(row)]));
}

export async function takeSnapshot(
  prisma: PrismaClient,
  projectId: string,
): Promise<Snapshot> {
  const inProject = { projectId };
  const [
    entities,
    entityNames,
    entityStatuses,
    entityTags,
    tags,
    orgMembers,
    relationships,
    eras,
    events,
    eventEntities,
    lore,
    loreCategories,
    works,
    chapters,
    scenes,
    sceneCharacters,
    plotlines,
    plotPoints,
    plotPointEntities,
  ] = await Promise.all([
    prisma.entity.findMany({
      where: inProject,
      include: { character: true, location: true, organization: true },
    }),
    prisma.entityName.findMany({ where: { entity: inProject } }),
    prisma.entityStatus.findMany({ where: { entity: inProject } }),
    prisma.entityTag.findMany({ where: { entity: inProject } }),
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
    entity: keyed(
      entities,
      (e) => e.id,
      (e) => ({
        type: e.type,
        name: e.name,
        slug: e.slug,
        summary: e.summary,
        description: e.description,
        backstory: e.backstory,
        secrets: e.secrets,
        notes: e.notes,
        species: e.character?.species ?? null,
        role: e.character?.role ?? null,
        characterStatus: e.character?.status ?? null,
        region: e.location?.region ?? null,
        condition: e.location?.condition ?? null,
        ideology: e.organization?.ideology ?? null,
        territory: e.organization?.territory ?? null,
      }),
    ),
    entityName: keyed(
      entityNames,
      (n) => n.id,
      (n) => ({
        entityId: n.entityId,
        name: n.name,
        position: n.position,
        secret: n.secret,
        startEventId: n.startEventId,
        endEventId: n.endEventId,
        startDateValue: n.startDateValue,
        endDateValue: n.endDateValue,
      }),
    ),
    entityStatus: keyed(
      entityStatuses,
      (s) => s.id,
      (s) => ({
        entityId: s.entityId,
        status: s.status,
        position: s.position,
        secret: s.secret,
        eventId: s.eventId,
      }),
    ),
    entityTag: keyed(
      entityTags,
      (t) => `${t.entityId}:${t.tagId}`,
      (t) => ({ entityId: t.entityId, tagId: t.tagId }),
    ),
    tag: keyed(
      tags,
      (t) => t.id,
      (t) => ({ name: t.name, color: t.color }),
    ),
    orgMember: keyed(
      orgMembers,
      (m) => `${m.organizationId}:${m.characterId}`,
      (m) => ({
        organizationId: m.organizationId,
        characterId: m.characterId,
        role: m.role,
      }),
    ),
    relationship: keyed(
      relationships,
      (r) => r.id,
      (r) => ({
        sourceEntityId: r.sourceEntityId,
        targetEntityId: r.targetEntityId,
        label: r.label,
        description: r.description,
        bidirectional: r.bidirectional,
      }),
    ),
    era: keyed(
      eras,
      (e) => e.id,
      (e) => ({
        name: e.name,
        startDate: e.startDate,
        endDate: e.endDate,
        description: e.description,
      }),
    ),
    timelineEvent: keyed(
      events,
      (e) => e.id,
      (e) => ({
        name: e.name,
        description: e.description,
        date: e.date,
        dateValue: e.dateValue,
        endDateValue: e.endDateValue,
        significance: e.significance,
        eraId: e.eraId,
      }),
    ),
    timelineEventEntity: keyed(
      eventEntities,
      (l) => `${l.timelineEventId}:${l.entityId}`,
      (l) => ({ eventId: l.timelineEventId, entityId: l.entityId }),
    ),
    loreArticle: keyed(
      lore,
      (a) => a.id,
      (a) => ({
        title: a.title,
        content: a.content,
        categoryId: a.categoryId,
        parentArticleId: a.parentArticleId,
      }),
    ),
    loreCategory: keyed(
      loreCategories,
      (c) => c.id,
      (c) => ({ name: c.name }),
    ),
    work: keyed(
      works,
      (w) => w.id,
      (w) => ({ title: w.title, synopsis: w.synopsis, status: w.status }),
    ),
    chapter: keyed(
      chapters,
      (c) => c.id,
      (c) => ({
        workId: c.workId,
        title: c.title,
        sequenceNumber: c.sequenceNumber,
      }),
    ),
    scene: keyed(
      scenes,
      (s) => s.id,
      (s) => ({
        chapterId: s.chapterId,
        title: s.title,
        sequenceNumber: s.sequenceNumber,
        description: s.description,
        content: s.content,
        locationId: s.locationId,
        timelineEventId: s.timelineEventId,
        plotlineId: s.plotlineId,
      }),
    ),
    sceneCharacter: keyed(
      sceneCharacters,
      (c) => `${c.sceneId}:${c.entityId}`,
      (c) => ({ sceneId: c.sceneId, entityId: c.entityId, isPov: c.isPov }),
    ),
    plotline: keyed(
      plotlines,
      (p) => p.id,
      (p) => ({ name: p.name, description: p.description }),
    ),
    plotPoint: keyed(
      plotPoints,
      (p) => p.id,
      (p) => ({
        plotlineId: p.plotlineId,
        title: p.title,
        sequenceNumber: p.sequenceNumber,
        description: p.description,
        locationId: p.locationId,
        sceneId: p.sceneId,
        timelineEventId: p.timelineEventId,
      }),
    ),
    plotPointEntity: keyed(
      plotPointEntities,
      (e) => `${e.plotPointId}:${e.entityId}`,
      (e) => ({ plotPointId: e.plotPointId, entityId: e.entityId }),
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
