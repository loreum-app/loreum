import { BadRequestException } from "@nestjs/common";
import { Prisma } from "../../generated/prisma/client";
import type { LedgerWriter } from "../audit/audit-ledger.service";

type Tx = Prisma.TransactionClient;

/*
 * A scene's locations and plotlines. The main one of each stays in
 * scenes.locationId and scenes.plotlineId, which every older reader uses;
 * scene_settings and scene_arcs hold the others in order. Clients read the
 * whole list as `locations` and `plotlines`, main first.
 */

/** Most locations, plotlines, or POV characters one scene lists. */
export const MAX_SCENE_LIST = 50;

const ref = { select: { id: true, name: true, slug: true } };

/** Include for the other locations and plotlines of a scene, in order. */
export const sceneListsInclude = {
  settings: {
    orderBy: { position: "asc" as const },
    select: { entity: ref },
  },
  arcs: {
    orderBy: { position: "asc" as const },
    select: { plotline: ref },
  },
};

export interface Named {
  id: string;
  name: string;
  slug: string;
}

/**
 * A scene read with sceneListsInclude, with `locations` and `plotlines` in
 * place of the join rows: the main one first, then the others in order.
 */
export function withSceneLists<
  T extends {
    location?: Named | null;
    plotline?: Named | null;
    settings: { entity: Named }[];
    arcs: { plotline: Named }[];
  },
>(scene: T) {
  const { settings, arcs, ...rest } = scene;
  return {
    ...rest,
    locations: [
      ...(scene.location ? [scene.location] : []),
      ...settings.map((s) => s.entity),
    ],
    plotlines: [
      ...(scene.plotline ? [scene.plotline] : []),
      ...arcs.map((a) => a.plotline),
    ],
  };
}

/** Refuses a list that names the same record twice or is too long. */
export function assertDistinct(field: string, slugs: string[]): void {
  if (slugs.length > MAX_SCENE_LIST) {
    throw new BadRequestException(
      `${field} can list at most ${MAX_SCENE_LIST} entries.`,
    );
  }
  const seen = new Set<string>();
  for (const slug of slugs) {
    if (seen.has(slug)) {
      throw new BadRequestException(`${field} lists "${slug}" twice.`);
    }
    seen.add(slug);
  }
}

/** The fields that change some of a scene's entries, and those that set them. */
const CHANGES_AND_SETS = [
  {
    add: "addCharacterSlugs",
    remove: "removeCharacterSlugs",
    sets: [["characterSlugs", "replaces the cast"]],
  },
  {
    add: "addLocationSlugs",
    remove: "removeLocationSlugs",
    sets: [
      ["locationSlugs", "replaces the list"],
      ["locationSlug", "sets the main one"],
    ],
  },
  {
    add: "addPlotlineSlugs",
    remove: "removePlotlineSlugs",
    sets: [
      ["plotlineSlugs", "replaces the list"],
      ["plotlineSlug", "sets the main one"],
    ],
  },
] as const;

type Row = (typeof CHANGES_AND_SETS)[number];
type SceneEntries = { [Field in Row["add" | "remove"]]?: string[] } & {
  [Field in Row["sets"][number][0]]?: string[] | string | null;
};

/** Whether an update does nothing but add and remove entries. */
export function onlyChangesEntries(dto: object): boolean {
  const changes = CHANGES_AND_SETS.flatMap(({ add, remove }) => [add, remove]);
  return Object.entries(dto).every(
    ([field, value]) =>
      value === undefined ||
      // The values the client was shown: a condition, not a change.
      field === "expected" ||
      changes.some((change) => change === field),
  );
}

/**
 * Refuses an update that sets a list and also changes some of it, or that
 * adds and removes the same entry. An empty list of changes counts as left
 * out, as MCP clients send one for each field they don't use.
 */
export function assertSetsOrChanges(dto: SceneEntries): void {
  for (const { add, remove, sets } of CHANGES_AND_SETS) {
    for (const [change, effect] of [
      [add, "adds to it"],
      [remove, "removes from it"],
    ] as const) {
      const set = sets.find(([field]) => dto[field] !== undefined);
      if (dto[change]?.length && set) {
        throw new BadRequestException(
          `Send either ${set[0]} (${set[1]}) or ${change} (${effect}), not both.`,
        );
      }
    }
    const both = dto[add]?.find((slug) => dto[remove]?.includes(slug));
    if (both !== undefined) {
      throw new BadRequestException(
        `${add} and ${remove} both name "${both}".`,
      );
    }
  }
}

/**
 * A scene's entries after a change, in order: added ones go last. Null when
 * nothing changes.
 */
export function changedList(
  field: string,
  current: readonly string[],
  { added, removed }: { added: string[]; removed: string[] },
): string[] | null {
  const kept = current.filter((id) => !removed.includes(id));
  const next = [...new Set([...kept, ...added])];
  if (next.length === current.length && kept.length === current.length) {
    return null;
  }
  if (next.length > MAX_SCENE_LIST && next.length > current.length) {
    throw new BadRequestException(
      `${field} would give the scene more than ${MAX_SCENE_LIST} entries.`,
    );
  }
  return next;
}

/** Makes `ids` the scene's locations: the first is the main one. */
export async function writeSceneLocations(
  tx: Tx,
  projectId: string,
  sceneId: string,
  ids: string[],
): Promise<void> {
  await tx.scene.update({
    where: { id: sceneId },
    data: { locationId: ids[0] ?? null },
  });
  await tx.sceneSetting.deleteMany({ where: { sceneId } });
  if (ids.length > 1) {
    await tx.sceneSetting.createMany({
      data: ids.slice(1).map((entityId, position) => ({
        projectId,
        sceneId,
        entityId,
        position,
      })),
    });
  }
}

/** Makes `ids` the scene's plotlines: the first is the main one. */
export async function writeScenePlotlines(
  tx: Tx,
  projectId: string,
  sceneId: string,
  ids: string[],
): Promise<void> {
  await tx.scene.update({
    where: { id: sceneId },
    data: { plotlineId: ids[0] ?? null },
  });
  await tx.sceneArc.deleteMany({ where: { sceneId } });
  if (ids.length > 1) {
    await tx.sceneArc.createMany({
      data: ids.slice(1).map((plotlineId, position) => ({
        projectId,
        sceneId,
        plotlineId,
        position,
      })),
    });
  }
}

/**
 * After the main location or plotline changes on its own, drops it from the
 * others, so no record is listed twice.
 */
export async function dropFromOthers(
  tx: Tx,
  sceneId: string,
  main: { locationId?: string | null; plotlineId?: string | null },
): Promise<void> {
  if (main.locationId) {
    await tx.sceneSetting.deleteMany({
      where: { sceneId, entityId: main.locationId },
    });
  }
  if (main.plotlineId) {
    await tx.sceneArc.deleteMany({
      where: { sceneId, plotlineId: main.plotlineId },
    });
  }
}

/**
 * Replaces the scene's POV characters, the rest of its cast, or both; the one
 * left out stays. Someone in both is a POV character. Those who stay keep
 * their role in the scene.
 */
export async function writeSceneCast(
  tx: Tx,
  projectId: string,
  sceneId: string,
  { povIds, otherIds }: { povIds?: string[]; otherIds?: string[] },
): Promise<void> {
  const stored = await tx.sceneCharacter.findMany({
    where: { sceneId },
    select: { entityId: true, isPov: true },
  });
  const storedIds = (isPov: boolean) =>
    stored.filter((row) => row.isPov === isPov).map((row) => row.entityId);
  const povs = new Set(povIds ?? storedIds(true));
  const cast = new Set([...povs, ...(otherIds ?? storedIds(false))]);

  await tx.sceneCharacter.deleteMany({
    where: { sceneId, entityId: { notIn: [...cast] } },
  });
  for (const isPov of [true, false]) {
    const changed = storedIds(!isPov).filter(
      (id) => cast.has(id) && povs.has(id) === isPov,
    );
    if (changed.length) {
      await tx.sceneCharacter.updateMany({
        where: { sceneId, entityId: { in: changed } },
        data: { isPov },
      });
    }
  }
  await tx.sceneCharacter.createMany({
    data: [...cast].map((entityId) => ({
      projectId,
      sceneId,
      entityId,
      isPov: povs.has(entityId),
    })),
    skipDuplicates: true,
  });
}

/**
 * Keeps "the first entry is the main one" true for scenes whose main
 * location or plotline was just cleared: the first of the others becomes
 * the main one. Returns the ids of the scenes it changed.
 */
export async function promoteOtherMains(
  tx: Tx,
  sceneIds: readonly string[],
): Promise<string[]> {
  if (sceneIds.length === 0) return [];
  const scenes = await tx.scene.findMany({
    where: { id: { in: [...sceneIds] } },
    select: {
      id: true,
      locationId: true,
      plotlineId: true,
      settings: { orderBy: { position: "asc" }, take: 1 },
      arcs: { orderBy: { position: "asc" }, take: 1 },
    },
  });
  const changed: string[] = [];
  for (const scene of scenes) {
    const setting = scene.locationId === null ? scene.settings[0] : undefined;
    const arc = scene.plotlineId === null ? scene.arcs[0] : undefined;
    if (!setting && !arc) continue;
    await tx.scene.update({
      where: { id: scene.id },
      data: {
        ...(setting && { locationId: setting.entityId }),
        ...(arc && { plotlineId: arc.plotlineId }),
      },
    });
    if (setting) {
      await tx.sceneSetting.delete({
        where: {
          sceneId_entityId: { sceneId: scene.id, entityId: setting.entityId },
        },
      });
    }
    if (arc) {
      await tx.sceneArc.delete({
        where: {
          sceneId_plotlineId: { sceneId: scene.id, plotlineId: arc.plotlineId },
        },
      });
    }
    changed.push(scene.id);
  }
  return changed;
}

/**
 * Promotes the others of the scenes a delete just left without a main
 * location or plotline (see promoteOtherMains), recording each change in the
 * delete's history operation. Each scene is captured after the database
 * cleared its pointer and before the promotion, so undoing the operation,
 * newest change first, reverses the promotion before the deleted record
 * and its pointers come back.
 */
export async function promoteAfterDelete(
  tx: Tx,
  ledger: LedgerWriter,
  projectId: string,
  sceneIds: readonly string[],
  operationId: string | undefined,
): Promise<void> {
  for (const sceneId of sceneIds) {
    const before = await ledger.capture(projectId, "Scene", sceneId, "update");
    const [changed] = await promoteOtherMains(tx, [sceneId]);
    if (!changed) continue;
    await ledger.record({
      projectId,
      operation: "UPDATE",
      model: "Scene",
      targetId: sceneId,
      before,
      operationId,
    });
  }
}
