import { BadRequestException } from "@nestjs/common";
import { Prisma } from "../../generated/prisma/client";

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

/** Makes `ids` the scene's locations: the first is the main one. */
export async function writeSceneLocations(
  tx: Tx,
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
      data: ids
        .slice(1)
        .map((entityId, position) => ({ sceneId, entityId, position })),
    });
  }
}

/** Makes `ids` the scene's plotlines: the first is the main one. */
export async function writeScenePlotlines(
  tx: Tx,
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
      data: ids
        .slice(1)
        .map((plotlineId, position) => ({ sceneId, plotlineId, position })),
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

/** Makes `ids` the scene's POV characters, keeping the rest of the cast. */
export async function writeScenePovs(
  tx: Tx,
  sceneId: string,
  ids: string[],
): Promise<void> {
  await tx.sceneCharacter.deleteMany({ where: { sceneId, isPov: true } });
  for (const entityId of ids) {
    await tx.sceneCharacter.upsert({
      where: { sceneId_entityId: { sceneId, entityId } },
      create: { sceneId, entityId, isPov: true },
      update: { isPov: true },
    });
  }
}
