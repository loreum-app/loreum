import {
  markerIds,
  sectionFieldsOf,
  type SectionModel,
} from "../sections/section-text";

type View = Record<string, unknown>;

/** The digests of a version's section words, as its view keeps them. */
export function sectionDigests(view: unknown): string[] {
  const digests = (view as View | null)?.sectionTexts;
  return Array.isArray(digests) ? digests.map(String) : [];
}

/**
 * Each section's digest by its id. A view lists digests in the order of the
 * sections' ids (see sectionsView) without naming them, and the texts' markers
 * name the ids. Null when a section has no marker or a marker no section.
 */
export function digestsById(
  model: SectionModel,
  view: unknown,
): Map<string, string> | null {
  const ids = [
    ...new Set(
      sectionFieldsOf(model).flatMap((field) =>
        markerIds((view as View | null)?.[field] as string | null),
      ),
    ),
  ].sort((a, b) => a.localeCompare(b));
  const digests = sectionDigests(view);
  if (ids.length !== digests.length) return null;
  return new Map(ids.map((id, index) => [id, digests[index]!]));
}
