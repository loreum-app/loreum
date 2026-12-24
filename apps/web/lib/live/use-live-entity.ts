import { api } from "@/lib/api";
import { useLivePage, type LivePage } from "./live-page";

/** What the fields of an entity's update are called in the entity. */
const NAMES: Record<string, string | null> = {
  tags: "entityTags",
  // Grants merge by recipient on the server.
  knowledge: null,
  // The save checks these itself, against what the author was shown.
  relabels: null,
  relabelsFromGender: null,
  shownTexts: null,
};

/** Keeps an entity's page up to date while it is open (see useLivePage). */
export function useLiveEntity<E extends { id: string; slug: string }>(
  projectSlug: string,
  entity: E | null,
  show: (entity: E) => void,
): LivePage {
  return useLivePage<E>({
    ...(entity && {
      page: { kind: "Entity", id: entity.id },
      record: { model: "Entity", id: entity.id },
    }),
    shown: entity,
    load: () => api<E>(`/projects/${projectSlug}/entities/${entity!.slug}`),
    show,
    saved: entity,
    names: NAMES,
  });
}
