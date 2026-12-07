import { otherEnd, type GalaxyModel } from "./model";

/** Steps out from the focused entity to show; "all" is its whole connected component. */
export type GalaxyDepth = 1 | 2 | 3 | "all";

/** Largest world the scene draws in full; Task 20 tunes it. */
export const GALAXY_SCENE_LIMIT = 500;
export const GALAXY_DEFAULT_DEPTH: GalaxyDepth = 2;

/**
 * The entity ids the scene draws, or null to draw everything. Above the limit
 * a focused entity shows everything within `depth` steps, and with nothing
 * focused the most connected entities fill the limit. The walk follows every
 * relationship whatever the slider year, so scrubbing does not reshuffle the scene.
 */
export function visibleEntityIds(
  model: GalaxyModel,
  options: { focusId: string | null; depth: GalaxyDepth; limit: number },
): Set<string> | null {
  const { focusId, depth, limit } = options;
  const entities = model.payload.entities;
  if (entities.length <= limit) return null;

  if (focusId === null || !model.byId.has(focusId)) {
    return new Set(
      [...entities]
        .sort(
          (a, b) =>
            model.degree.get(b.id)! - model.degree.get(a.id)! ||
            a.name.localeCompare(b.name) ||
            a.id.localeCompare(b.id),
        )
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
