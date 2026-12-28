import type { Prisma } from "../../generated/prisma/client";
import type { ScenePlace } from "@loreum/types";
import type { Tx } from "../audit/record-snapshot";
import { eventReference } from "../timeline/era-calendar";

/** The order a work's scenes are read in. */
export const SCENE_READING_ORDER = [
  { chapter: { sequenceNumber: "asc" } },
  { chapterId: "asc" },
  { sequenceNumber: "asc" },
  { id: "asc" },
] satisfies Prisma.SceneOrderByWithRelationInput[];

/**
 * Where each scene of one work falls, given its scenes in reading order: the
 * middle of the scene as a share of the work's words, or of its scenes while
 * none of them has words.
 */
export function placesInWork(
  scenes: readonly { id: string; wordCount: number }[],
): Map<string, Pick<ScenePlace, "position" | "countedIn">> {
  const words = scenes.reduce((sum, scene) => sum + scene.wordCount, 0);
  const countedIn = words > 0 ? "words" : "scenes";
  const total = words > 0 ? words : scenes.length;
  const places = new Map<string, Pick<ScenePlace, "position" | "countedIn">>();
  let before = 0;
  for (const scene of scenes) {
    const size = words > 0 ? scene.wordCount : 1;
    places.set(scene.id, { position: (before + size / 2) / total, countedIn });
    before += size;
  }
  return places;
}

export interface PlotPointEvent {
  id: string;
  name: string;
  date: string;
  dateWritten: string | null;
}

/**
 * Plot points as the API returns them, each with its event's date as text and
 * its scenePlace: null for a point without a scene.
 */
export async function withScenePlaces<
  P extends { sceneId: string | null; timelineEvent: PlotPointEvent | null },
>(
  db: Tx,
  projectId: string,
  points: P[],
): Promise<
  (Omit<P, "timelineEvent"> & {
    timelineEvent: Omit<PlotPointEvent, "dateWritten"> | null;
    scenePlace: ScenePlace | null;
  })[]
> {
  const sceneIds = points.flatMap(({ sceneId }) => (sceneId ? [sceneId] : []));
  const places = new Map<string, ScenePlace>();
  if (sceneIds.length) {
    const works = await db.work.findMany({
      where: {
        projectId,
        chapters: { some: { scenes: { some: { id: { in: sceneIds } } } } },
      },
      select: { id: true, title: true, slug: true },
    });
    for (const work of works) {
      const scenes = await db.scene.findMany({
        where: { projectId, chapter: { workId: work.id } },
        orderBy: SCENE_READING_ORDER,
        select: { id: true, wordCount: true },
      });
      for (const [id, place] of placesInWork(scenes)) {
        places.set(id, { ...place, work });
      }
    }
  }
  return points.map((point) => ({
    ...point,
    timelineEvent: point.timelineEvent && eventReference(point.timelineEvent),
    scenePlace: (point.sceneId && places.get(point.sceneId)) || null,
  }));
}
