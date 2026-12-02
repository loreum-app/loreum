"use client";

import { MapPin } from "lucide-react";
import { BuiltInEntityList } from "../_components/built-in-entity-list";
import { LOCATION_CONDITION_OPTIONS, optionLabel } from "@/lib/entity-options";

export default function LocationsPage() {
  return (
    <BuiltInEntityList
      type="LOCATION"
      title="Locations"
      singular="location"
      description="Places, regions, and landmarks in your world."
      emptyHint="Create your first location to start mapping your world."
      icon={MapPin}
      facts={(entity) => [
        entity.location?.region,
        optionLabel(LOCATION_CONDITION_OPTIONS, entity.location?.condition),
      ]}
    />
  );
}
