"use client";

import Link from "next/link";
import {
  Building2,
  ChevronRight,
  MapPin,
  Users,
  type LucideIcon,
} from "lucide-react";
import { Skeleton } from "@loreum/ui/skeleton";
import { EntityTypeIcon } from "@/components/entity-type-icon";
import { LoadFailure } from "@/components/load-failure";
import { useBuiltInTypeColors } from "@/lib/built-in-type-colors-context";
import { useCustomTypes } from "@/lib/custom-types-context";
import { useMembership } from "@/lib/members";
import { useProject } from "@/lib/project-context";
import { designerPath } from "@/lib/sheet-designer";

const BUILT_IN: {
  type: "CHARACTER" | "LOCATION" | "ORGANIZATION";
  name: string;
  segment: string;
  icon: LucideIcon;
}[] = [
  {
    type: "CHARACTER",
    name: "Characters",
    segment: "characters",
    icon: Users,
  },
  { type: "LOCATION", name: "Locations", segment: "locations", icon: MapPin },
  {
    type: "ORGANIZATION",
    name: "Organizations",
    segment: "organizations",
    icon: Building2,
  },
];

function TypeRow({
  icon,
  name,
  segment,
}: {
  icon: React.ReactNode;
  name: string;
  segment: string;
}) {
  const { project } = useProject();
  return (
    <li>
      <Link
        href={designerPath(project.slug, segment)}
        className="flex items-center gap-3 px-4 py-3 text-sm font-medium transition-colors hover:bg-muted/50"
      >
        {icon}
        <span className="min-w-0 flex-1 truncate">{name}</span>
        <ChevronRight
          aria-hidden
          className="size-4 shrink-0 text-muted-foreground"
        />
      </Link>
    </li>
  );
}

/** Every type of the world, each leading to the designer of its fields. */
export default function CustomFieldsPage() {
  const isPlayer = useMembership()?.role === "PLAYER";
  const { types, error, reload } = useCustomTypes();
  const { colors } = useBuiltInTypeColors();

  if (isPlayer) {
    return (
      <p className="text-sm text-muted-foreground">
        Only authors can design fields and sheets.
      </p>
    );
  }
  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold">Custom fields</h2>
        <p className="text-sm text-muted-foreground">
          Choose a type to design the fields and the sheet of its records.
        </p>
      </div>
      <ul className="divide-y overflow-hidden rounded-lg border bg-card">
        {BUILT_IN.map(({ type, name, segment, icon: Icon }) => (
          <TypeRow
            key={type}
            icon={
              <Icon
                aria-hidden
                className="size-4 shrink-0"
                style={{ color: colors?.[type] ?? undefined }}
              />
            }
            name={name}
            segment={segment}
          />
        ))}
        {types?.map(({ id, name, slug, icon, color }) => (
          <TypeRow
            key={id}
            icon={<EntityTypeIcon icon={icon} color={color} />}
            name={name}
            segment={slug}
          />
        ))}
      </ul>
      {!types && !error && <Skeleton className="h-11" />}
      {error && <LoadFailure message={error} onRetry={reload} />}
    </section>
  );
}
