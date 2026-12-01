"use client";

import { Users } from "lucide-react";
import { BuiltInEntityList } from "../_components/built-in-entity-list";

export default function CharactersPage() {
  return (
    <BuiltInEntityList
      type="CHARACTER"
      title="Characters"
      singular="character"
      description="The people, AIs, and beings in your world."
      emptyHint="Create your first character to start populating your world."
      icon={Users}
      facts={(entity) => [entity.character?.role, entity.character?.species]}
    />
  );
}
