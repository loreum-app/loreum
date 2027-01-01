"use client";

import { Building2 } from "lucide-react";
import { BuiltInEntityList } from "../_components/built-in-entity-list";
import { BUILT_IN_TYPE_DESCRIPTIONS } from "@/lib/entity-label";

export default function OrganizationsPage() {
  return (
    <BuiltInEntityList
      type="ORGANIZATION"
      title="Organizations"
      singular="organization"
      description={`${BUILT_IN_TYPE_DESCRIPTIONS.ORGANIZATION} in your world.`}
      emptyHint="Create your first organization to start building your world's power structures."
      icon={Building2}
      facts={(entity) => [entity.organization?.territory]}
    />
  );
}
