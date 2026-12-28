import type { Tx } from "../audit/record-snapshot";
import type { StoryCutoff } from "../projects/story-cutoff";
import {
  loadHiddenForReader,
  loadPlayerReadings,
  PUBLIC_READER,
} from "./visibility";

/** Something that a reader can read after a change and couldn't before it. */
export interface GainedReading {
  id: string;
  /** What to call it, such as a character's name. */
  name: string;
}

const PUBLIC_KINDS = [
  "events",
  "eras",
  "lore",
  "scenes",
  "plotPoints",
  "names",
  "statuses",
  "relationships",
  "entities",
] as const satisfies readonly (keyof StoryCutoff)[];

/**
 * What the public or a player could not read before a transaction and can read
 * after it, of what was there before. `committed` reads the state before it.
 * What a transaction adds isn't listed: `exists` says which ids there were
 * before and still are.
 */
export async function gainedReadings(
  tx: Tx,
  committed: Tx,
  projectId: string,
  exists: (id: string) => boolean,
): Promise<GainedReading[]> {
  const gained = new Set<string>();
  const visibilityOf = (db: Tx) =>
    db.project.findUniqueOrThrow({
      where: { id: projectId },
      select: { visibility: true },
    });
  const [was, is] = [await visibilityOf(committed), await visibilityOf(tx)];
  if (was.visibility !== "PRIVATE" && is.visibility !== "PRIVATE") {
    const uncached = { uncached: true };
    const before = await loadHiddenForReader(
      committed,
      projectId,
      PUBLIC_READER,
      uncached,
    );
    const after = await loadHiddenForReader(
      tx,
      projectId,
      PUBLIC_READER,
      uncached,
    );
    for (const kind of PUBLIC_KINDS) {
      for (const id of before[kind]) if (!after[kind].has(id)) gained.add(id);
    }
  }

  const players = await tx.worldMember.findMany({
    where: { projectId, role: "PLAYER", status: { not: "REMOVED" } },
    select: { id: true },
  });
  if (players.length) {
    const charactersOf = async (db: Tx) => {
      const found = await db.characterAssignment.findMany({
        where: { projectId },
        select: { memberId: true, entityId: true },
      });
      return (memberId: string) =>
        found.flatMap((each) =>
          each.memberId === memberId ? [each.entityId] : [],
        );
    };
    const readBefore = await loadPlayerReadings(committed, projectId);
    const readAfter = await loadPlayerReadings(tx, projectId);
    const [playedBefore, playedAfter] = [
      await charactersOf(committed),
      await charactersOf(tx),
    ];
    for (const { id: memberId } of players) {
      const before = readBefore({
        memberId,
        characterIds: playedBefore(memberId),
      });
      const after = readAfter({
        memberId,
        characterIds: playedAfter(memberId),
      });
      for (const id of before.withheld) if (!after.hides(id)) gained.add(id);
      for (const id of after.granted) {
        if (!before.granted.has(id)) gained.add(id);
      }
    }
  }
  return named(tx, [...gained].filter(exists).sort());
}

async function named(tx: Tx, ids: string[]): Promise<GainedReading[]> {
  if (!ids.length) return [];
  const where = { id: { in: ids } };
  const name = { id: true, name: true } as const;
  const found = new Map<string, string>();
  const add = (rows: { id: string; name: string | null }[]) => {
    for (const row of rows) if (row.name) found.set(row.id, row.name);
  };
  add(await tx.entity.findMany({ where, select: name }));
  add(await tx.timelineEvent.findMany({ where, select: name }));
  add(await tx.era.findMany({ where, select: name }));
  add(await tx.quest.findMany({ where, select: name }));
  add(await tx.entityName.findMany({ where, select: name }));
  const titled = { id: true, title: true } as const;
  const asNamed = (rows: { id: string; title: string | null }[]) =>
    rows.map(({ id, title }) => ({ id, name: title }));
  add(asNamed(await tx.loreArticle.findMany({ where, select: titled })));
  add(asNamed(await tx.scene.findMany({ where, select: titled })));
  add(asNamed(await tx.plotPoint.findMany({ where, select: titled })));
  for (const { id, status, entity } of await tx.entityStatus.findMany({
    where,
    select: { id: true, status: true, entity: { select: { name: true } } },
  })) {
    found.set(id, `${entity.name}: ${status}`);
  }
  for (const each of await tx.relationship.findMany({
    where,
    select: {
      id: true,
      sourceEntity: { select: { name: true } },
      targetEntity: { select: { name: true } },
    },
  })) {
    found.set(
      each.id,
      `The relationship of ${each.sourceEntity.name} and ${each.targetEntity.name}`,
    );
  }
  for (const {
    id,
    entity,
    loreArticle,
    timelineEvent,
  } of await tx.textSection.findMany({
    where,
    select: {
      id: true,
      entity: { select: { name: true } },
      loreArticle: { select: { title: true } },
      timelineEvent: { select: { name: true } },
    },
  })) {
    const of = entity?.name ?? loreArticle?.title ?? timelineEvent?.name;
    found.set(id, `A secret section of ${of ?? "a text"}`);
  }
  return ids.map((id) => ({ id, name: found.get(id) ?? "An untitled record" }));
}
