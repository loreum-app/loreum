"use client";

import { MapPin } from "lucide-react";
import { BuiltInEntityList } from "../_components/built-in-entity-list";
import { BUILT_IN_TYPE_DESCRIPTIONS } from "@/lib/entity-label";
import { LOCATION_CONDITION_OPTIONS, optionLabel } from "@/lib/entity-options";

export default function LocationsPage() {
  return (
    <BuiltInEntityList
      type="LOCATION"
      title="Locations"
      singular="location"
      description={`${BUILT_IN_TYPE_DESCRIPTIONS.LOCATION} in your world.`}
      emptyHint="Create your first location to start mapping your world."
      icon={MapPin}
      facts={(entity) => [
        entity.location?.waypoint ? "Waypoint" : null,
        entity.location?.region,
        optionLabel(LOCATION_CONDITION_OPTIONS, entity.location?.condition),
      ]}
      // Waypoints are minor places on maps, such as a camp on a journey.
      hiddenByDefault={{
        matches: (entity) => entity.location?.waypoint === true,
        toggleLabel: "Show waypoints",
      }}
    />
  );
}
