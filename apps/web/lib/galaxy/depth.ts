import { byConnections } from "./browse";
import { otherEnd, type GalaxyModel } from "./model";

/** Steps out from the focused entity to show; "all" is its whole connected component. */
export type GalaxyDepth = 1 | 2 | 3 | "all";

/*
 * Tuned on the enlarged Star Wars test world (789 entities, 1,591
 * relationships; apps/api/scripts/galaxy-stress-world.ts, seed 7) in the
 * production build on Chromium 158, desktop window 1440 x 900 at DPR 1,
 * WebGL renderer "ANGLE (NVIDIA, NVIDIA GeForce RTX 3070 Direct3D11)". The
 * GPU is far above a mid-range laptop's, so the CPU was throttled 2x to
 * stand in for a mid-range laptop and 4x for a phone. Frames per second
 * with nothing focused, the camera turning (sphere / disc):
 *
 *   drawn   workspace 2x   wiki 2x    workspace 4x   wiki 4x
 *   300     79 / 76        51 / 48    35 / 34        24 / 23
 *   500     61 / 61        43 / 45    26 / 25        17 / 18
 *   600     57 / 56        42 / 34
 *   700     38 / 44        37 / 38    19 / 20        15 / 16
 *   789     41 / 38        36 / 37    19 / 19        16 / 15
 *
 * The wiki rows above 300 were taken while the wiki skipped drawing its
 * relationship list out of view. The list now uses content-visibility: auto
 * so it stays readable to assistive technology, and at 300 that measured
 * within 2 fps of the earlier version. With the map and the list both on
 * screen, the wiki at 300 runs at 69 / 65 unthrottled, 27 / 28 at 2x, and
 * 13 / 13 at 4x.
 *
 * Unthrottled, every case held 77 fps or more. Focused on the largest hub
 * (58 relationships), its two-step neighborhood draws 354 entities and holds
 * 86 to 98 fps at 2x (71 on the wiki) and 46 at 4x (28 to 31 on the wiki);
 * three steps reach about 700. Labels stay readable at 300, with about 40
 * placed in the overview; at 789 the middle of the overview is a mass of
 * icons.
 *
 * The laptop target of 50 fps holds to 500 in the workspace, and the scene
 * limit is 60% of that for phones. The phone figures are estimates from the
 * 4x throttle; measurements on real phones are still to be taken. The wiki
 * runs slower than the workspace at every size because its page holds the
 * full relationship list after the map, and at 300 it stays below the
 * phone target of 30 fps at 4x (24 / 23).
 */

/** Largest world the scene draws in full. */
export const GALAXY_SCENE_LIMIT = 300;
/** Two steps keep the largest hub's neighborhood near the limit, where a focused scene still holds the target. */
export const GALAXY_DEFAULT_DEPTH: GalaxyDepth = 2;

/**
 * The entity ids the scene draws, or null to draw everything. Above the limit
 * a focused entity shows everything within `depth` steps, and with nothing
 * focused the most connected entities fill the limit, those in `matchIds`
 * (the reader's search and filters) first. The walk follows every relationship
 * whatever the slider year, so scrubbing does not reshuffle the scene.
 */
export function visibleEntityIds(
  model: GalaxyModel,
  options: {
    focusId: string | null;
    depth: GalaxyDepth;
    limit: number;
    matchIds?: ReadonlySet<string> | null;
  },
): Set<string> | null {
  const { focusId, depth, limit, matchIds = null } = options;
  const entities = model.payload.entities;
  if (entities.length <= limit) return null;

  if (focusId === null || !model.byId.has(focusId)) {
    const order = byConnections(model);
    const matches = (id: string) => Number(matchIds?.has(id) ?? false);
    return new Set(
      [...entities]
        .sort((a, b) => matches(b.id) - matches(a.id) || order(a, b))
        .slice(0, limit)
        .map((e) => e.id),
    );
  }

  const maxSteps = depth === "all" ? Infinity : depth;
  const seen = new Set([focusId]);
  let frontier = [focusId];
  for (let step = 0; step < maxSteps && frontier.length > 0; step += 1) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const rel of model.relationshipsOf.get(id) ?? []) {
        const other = otherEnd(rel, id);
        if (seen.has(other)) continue;
        seen.add(other);
        next.push(other);
      }
    }
    frontier = next;
  }
  return seen;
}

/**
 * `visibleIds` with the entities the reader asks for in a panel, by locating
 * or pointing at them, even where the limit leaves them out. The same set
 * when it already has them.
 */
export function withAskedFor(
  model: GalaxyModel,
  visibleIds: Set<string> | null,
  askedFor: readonly (string | null)[],
): Set<string> | null {
  if (visibleIds === null) return null;
  const missing = askedFor.filter(
    (id): id is string =>
      id !== null && model.byId.has(id) && !visibleIds.has(id),
  );
  return missing.length === 0
    ? visibleIds
    : new Set([...visibleIds, ...missing]);
}
