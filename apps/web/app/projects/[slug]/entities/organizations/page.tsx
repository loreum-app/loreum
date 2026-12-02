"use client";

import { Building2 } from "lucide-react";
import { BuiltInEntityList } from "../_components/built-in-entity-list";
import { ORGANIZATION_STATUS_OPTIONS, optionLabel } from "@/lib/entity-options";

export default function OrganizationsPage() {
  return (
    <BuiltInEntityList
      type="ORGANIZATION"
      title="Organizations"
      singular="organization"
      description="Factions, groups, and institutions in your world."
      emptyHint="Create your first organization to start building your world's power structures."
      icon={Building2}
      facts={(entity) => [
        optionLabel(ORGANIZATION_STATUS_OPTIONS, entity.organization?.status),
        entity.organization?.territory,
      ]}
    />
  );
}
