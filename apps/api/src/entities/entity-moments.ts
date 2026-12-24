import type { EntityAge } from "@loreum/types";
import type { EntityType } from "../../generated/prisma/client";
import type { Tx } from "../audit/record-snapshot";
import {
  eventExtent,
  timelineMode,
  type EventDates,
} from "../timeline/era-calendar";
import { ageAt, loadEntityLives } from "./entity-life";
import {
  entityNamesInclude,
  nameAt,
  periodOf,
  type EntityNameRow,
} from "./entity-names";
import { secretRowsWhere, type SecretsShown } from "./shown-secrets";
import type { Period } from "@loreum/references";
import type { StoryCutoff } from "../projects/story-cutoff";

/*
 * What an entity is at a moment of the timeline: the name it goes by then and
 * its age. Timeline events report these for their linked entities, and scenes
 * for their cast, at the start of the event (a scene's own timeline event).
 *
 * The name is the first of the entity's other names, in the author's order,
 * whose period contains the moment (see nameAt): a name with a period is the
 * entity's headline name during it. The age comes from its birth and death
 * status changes (see ageAt).
 */

/** An entity's name and age at a moment. */
export interface MomentFacts {
  /** The name that applies then, or null when the main name applies. */
  displayName: string | null;
  /** The age then, or null when no age applies (see ageAt). */
  age: EntityAge | null;
}

export interface MomentOptions {
  includeSecret: SecretsShown;
  /** The public wiki's cutoff; names and statuses it hides don't count. */
  cutoff?: StoryCutoff | null;
}

interface MomentEntity {
  id: string;
  name: string;
  type: EntityType | string;
}

/**
 * Looks up each entity's name and age at each moment, as one read of the
 * names and one of the status changes. Public callers leave secret names and
 * statuses out, so neither shapes what the public wiki shows.
 */
async function factsAt(
  db: Tx,
  projectId: string,
  wanted: { entity: MomentEntity; at: number | null }[],
  { includeSecret, cutoff }: MomentOptions,
): Promise<MomentFacts[]> {
  const entityIds = [...new Set(wanted.map((w) => w.entity.id))];
  if (entityIds.length === 0) return [];
  const [project, rows, lives] = await Promise.all([
    db.project.findUniqueOrThrow({
      where: { id: projectId },
      select: { timelineMode: true },
    }),
    db.entityName.findMany({
      where: {
        entityId: { in: entityIds },
        ...secretRowsWhere(includeSecret),
      },
      ...entityNamesInclude,
    }) as Promise<EntityNameRow[]>,
    loadEntityLives(db, projectId, entityIds, {
      includeSecret,
      hiddenStatuses: cutoff?.statuses,
    }),
  ]);
  const mode = timelineMode(project.timelineMode);
  const namesByEntity = new Map<
    string,
    { name: string; period: Period | null }[]
  >();
  for (const row of rows) {
    if (cutoff?.names.has(row.id)) continue;
    const list = namesByEntity.get(row.entityId) ?? [];
    list.push({ name: row.name, period: periodOf(row, mode) });
    namesByEntity.set(row.entityId, list);
  }
  return wanted.map(({ entity, at }) => {
    const names = namesByEntity.get(entity.id);
    const applied = at !== null && names ? nameAt(names, at) : null;
    return {
      displayName: applied !== null && applied !== entity.name ? applied : null,
      age: ageAt(lives.get(entity.id), entity.type as EntityType, at, mode),
    };
  });
}

/** A timeline event whose linked entities carry their name and age then. */
export type WithMomentFacts<
  E extends EventDates & { entities: { entity: MomentEntity }[] },
> = Omit<E, "entities"> & {
  entities: (E["entities"][number] & {
    entity: E["entities"][number]["entity"] & MomentFacts;
  })[];
};

/**
 * Adds to each entity linked to each event its name and age at the event's
 * start, as `displayName` and `age`. Returns new objects.
 */
export async function withNamesAndAges<
  E extends EventDates & { entities: { entity: MomentEntity }[] },
>(
  db: Tx,
  projectId: string,
  events: E[],
  options: MomentOptions,
): Promise<WithMomentFacts<E>[]> {
  if (events.length === 0) return [];
  const project = await db.project.findUniqueOrThrow({
    where: { id: projectId },
    select: { timelineMode: true },
  });
  const mode = timelineMode(project.timelineMode);
  const starts = events.map((e) => eventExtent(e, mode)?.start ?? null);
  const wanted = events.flatMap((event, i) =>
    event.entities.map((link) => ({ entity: link.entity, at: starts[i]! })),
  );
  const facts = await factsAt(db, projectId, wanted, options);
  let next = 0;
  return events.map((event) => ({
    ...event,
    entities: event.entities.map((link) => ({
      ...link,
      entity: { ...link.entity, ...facts[next++]! },
    })),
  }));
}

/** A scene whose cast carries their name and age at the scene's event. */
export type WithCastFacts<
  S extends {
    timelineEvent: (EventDates & object) | null;
    characters: { entity: MomentEntity }[];
  },
> = Omit<S, "characters"> & {
  characters: (S["characters"][number] & {
    entity: S["characters"][number]["entity"] & MomentFacts;
  })[];
};

/**
 * Adds to each cast member of each scene their name and age at the start of
 * the scene's timeline event, as `displayName` and `age` (null for both when
 * the scene has no event). Returns new objects.
 */
export async function withCastNamesAndAges<
  S extends {
    timelineEvent: (EventDates & object) | null;
    characters: { entity: MomentEntity }[];
  },
>(
  db: Tx,
  projectId: string,
  scenes: S[],
  options: MomentOptions,
): Promise<WithCastFacts<S>[]> {
  if (scenes.length === 0) return [];
  const project = await db.project.findUniqueOrThrow({
    where: { id: projectId },
    select: { timelineMode: true },
  });
  const mode = timelineMode(project.timelineMode);
  const wanted = scenes.flatMap((scene) => {
    const at = scene.timelineEvent
      ? (eventExtent(scene.timelineEvent, mode)?.start ?? null)
      : null;
    return scene.characters.map((c) => ({ entity: c.entity, at }));
  });
  const facts = await factsAt(db, projectId, wanted, options);
  let next = 0;
  return scenes.map((scene) => ({
    ...scene,
    characters: scene.characters.map((c) => ({
      ...c,
      entity: { ...c.entity, ...facts[next++]! },
    })),
  }));
}
