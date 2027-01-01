"use client";

import { useEffect, useState } from "react";
import type { EntityListItem } from "@loreum/types";
import { Combobox } from "@loreum/ui/combobox";
import { Label } from "@loreum/ui/label";
import { api } from "@/lib/api";

/**
 * Where a timeline event is set: one of the world's locations, or none.
 * Maps place the event there, with the entities that take part in it.
 */
export function EventLocationField({
  id,
  projectSlug,
  value,
  onChange,
  label = "Location",
  placeholder = "Where it happens...",
}: {
  id: string;
  projectSlug: string;
  label?: string;
  placeholder?: string;
  /** The location's slug, or "" for none. */
  value: string;
  onChange: (slug: string) => void;
}) {
  const [locations, setLocations] = useState<EntityListItem[] | null>(null);

  useEffect(() => {
    let current = true;
    api<EntityListItem[]>(
      `/projects/${projectSlug}/entities?type=LOCATION`,
    ).then(
      (found) => current && setLocations(found),
      () => current && setLocations([]),
    );
    return () => {
      current = false;
    };
  }, [projectSlug]);

  return (
    <div className="space-y-2">
      <Label htmlFor={id}>
        {label}{" "}
        <span className="font-normal text-muted-foreground">(optional)</span>
      </Label>
      <Combobox
        id={id}
        options={(locations ?? []).map((place) => ({
          value: place.slug,
          label: place.name,
        }))}
        value={value}
        onValueChange={onChange}
        placeholder={locations === null ? "Loading..." : placeholder}
        searchPlaceholder="Search locations..."
        clearLabel="No location"
      />
    </div>
  );
}
