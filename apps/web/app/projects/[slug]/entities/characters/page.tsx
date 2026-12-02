"use client";

import { Users } from "lucide-react";
import { BuiltInEntityList } from "../_components/built-in-entity-list";
import {
  CHARACTER_ROLE_OPTIONS,
  CHARACTER_SPECIES_OPTIONS,
  optionLabel,
} from "@/lib/entity-options";

export default function CharactersPage() {
  return (
    <BuiltInEntityList
      type="CHARACTER"
      title="Characters"
      singular="character"
      description="The people, AIs, and beings in your world."
      emptyHint="Create your first character to start populating your world."
      icon={Users}
      facts={(entity) => [
        optionLabel(CHARACTER_ROLE_OPTIONS, entity.character?.role),
        optionLabel(CHARACTER_SPECIES_OPTIONS, entity.character?.species),
      ]}
    />
  );
}
