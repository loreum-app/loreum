"use client";

import { useEffect, useState } from "react";
import type { EntityListItem, TimelineEventEntityLink } from "@loreum/types";
import { api } from "@/lib/api";
import { entityTypeLabel } from "@/lib/entity-label";
import { ChipPicker } from "@/components/chip-picker";

/**
 * The entities that take part in a timeline event. Maps put each one at the
 * event's location (see map-positions in @loreum/references), and the
 * event appears on each one's page.
 *
 * A journey's participants are its travelers. Like the journey form, the
 * picker offers no locations for a journey, since a place doesn't travel.
 */
export function EventParticipantsField({
  id,
  projectSlug,
  value,
  onChange,
  linked,
  journey = false,
}: {
  id: string;
  projectSlug: string;
  /** The slugs of the entities chosen, in order. */
  value: string[];
  onChange: (slugs: string[]) => void;
  /** The entities the event is linked to as saved, named while the list loads. */
  linked: TimelineEventEntityLink["entity"][];
  /** The event has a travelled-from place. */
  journey?: boolean;
}) {
  const [entities, setEntities] = useState<EntityListItem[] | null>(null);

  // The list is a convenience: if it fails to load, the chosen entities
  // still show and can be removed.
  useEffect(() => {
    let current = true;
    api<EntityListItem[]>(`/projects/${projectSlug}/entities`).then(
      (found) => current && setEntities(found),
      () => current && setEntities([]),
    );
    return () => {
      current = false;
    };
  }, [projectSlug]);

  const offered = (entities ?? []).filter(
    (entity) => !journey || entity.type !== "LOCATION",
  );
  const options = [
    ...offered.map((entity) => ({
      slug: entity.slug,
      name: entity.name,
      sublabel: entityTypeLabel(entity),
    })),
    // Names for chosen entities the picker doesn't offer, such as a place
    // linked to a journey before this rule.
    ...linked
      .filter((entity) => !offered.some((o) => o.slug === entity.slug))
      .map((entity) => ({ slug: entity.slug, name: entity.name })),
  ];
  const exclude = linked
    .filter((entity) => !offered.some((o) => o.slug === entity.slug))
    .map((entity) => entity.slug);

  return (
    <ChipPicker
      id={id}
      label={
        <>
          {journey ? "Travelers" : "Involved"}{" "}
          <span className="font-normal text-muted-foreground">(optional)</span>
        </>
      }
      selected={value}
      options={options}
      exclude={exclude}
      onChange={onChange}
      addLabel={
        entities === null
          ? "Loading..."
          : journey
            ? "Add traveler..."
            : "Add character or other entity..."
      }
      searchLabel="Search entities..."
    />
  );
}
