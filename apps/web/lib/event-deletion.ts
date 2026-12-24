import type { EventDeletionImpact, RevealAudience } from "@loreum/types";
import { api } from "@/lib/api";

/**
 * What is known about the effects of deleting an event: still being loaded,
 * not to be found out, or what players or the public would start to see.
 */
export type EventDeletionCheck = "loading" | "failed" | EventDeletionImpact;

/** Asks the server what deleting an event would show; "failed" when it can't say. */
export async function checkEventDeletion(
  projectSlug: string,
  eventId: string,
): Promise<Exclude<EventDeletionCheck, "loading">> {
  try {
    return await api<EventDeletionImpact>(
      `/projects/${projectSlug}/timeline/${eventId}/deletion-impact`,
    );
  } catch {
    return "failed";
  }
}

export interface RevealedRecord {
  id: string;
  /** The record in the writer's words. */
  text: string;
  seenBy: RevealAudience;
}

/** Each record that players, the public, or both would start to see. */
export function revealedByDeletion(
  impact: EventDeletionImpact,
): RevealedRecord[] {
  return [
    ...impact.mapRegions.map(({ id, name, map, seenBy }) => ({
      id,
      text: `Borders of "${name}" on the map ${map.name}`,
      seenBy,
    })),
    ...impact.relationships.map(({ id, label, source, target, seenBy }) => ({
      id,
      text: `Relationship: ${source.name}, ${label}, ${target.name}`,
      seenBy,
    })),
    ...impact.names.map(({ id, name, entity, seenBy }) => ({
      id,
      text: `Other name of ${entity.name}: ${name}`,
      seenBy,
    })),
    ...impact.statuses.map(({ id, status, entity, seenBy }) => ({
      id,
      text: `Status of ${entity.name}: ${status}`,
      seenBy,
    })),
    ...impact.loreArticles.map(({ id, title, seenBy }) => ({
      id,
      text: `Lore article: ${title}`,
      seenBy,
    })),
    ...impact.scenes.map(({ id, title, work, seenBy }) => ({
      id,
      text: `Scene in ${work.title}: ${title ?? "untitled"}`,
      seenBy,
    })),
    ...impact.plotPoints.map(({ id, title, plotline, seenBy }) => ({
      id,
      text: `Plot point in ${plotline.name}: ${title}`,
      seenBy,
    })),
  ];
}
