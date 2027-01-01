"use client";

import Link from "next/link";
import {
  Building2,
  Clock,
  MapPin,
  MapPinned,
  Network,
  PackageOpen,
  ScrollText,
  Users,
  type LucideIcon,
} from "lucide-react";
import type { ProjectSummaryCounts } from "@loreum/types";
import { Skeleton } from "@loreum/ui/skeleton";
import { EntityTypeIcon } from "@/components/entity-type-icon";
import { QuestIcon } from "@/components/quests/icons";
import { useBuiltInTypeColors } from "@/lib/built-in-type-colors-context";

/** Two tiles in a row on a phone, and five in the page's usual width. */
const gridClass =
  "grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-3 sm:grid-cols-[repeat(auto-fit,minmax(12.5rem,1fr))]";

function Tile({
  icon,
  label,
  count,
  href,
}: {
  icon: React.ReactNode;
  label: string;
  count: number;
  href: string;
}) {
  return (
    <li>
      <Link
        href={href}
        className="block h-full rounded-lg border bg-card px-4 py-3.5 transition-colors hover:border-foreground/20"
      >
        <span className="flex items-center gap-2 text-sm text-muted-foreground">
          {icon}
          <span className="truncate">{label}</span>
        </span>
        <span className="mt-1.5 block font-display text-2xl font-semibold tracking-[-0.02em] tabular-nums">
          {count.toLocaleString("en-US")}
        </span>
      </Link>
    </li>
  );
}

/** How many records of each kind the world has, each leading to its list. */
export function CountTiles({
  projectSlug,
  counts,
  hasQuests,
}: {
  projectSlug: string;
  counts: ProjectSummaryCounts;
  hasQuests: boolean;
}) {
  const { colors } = useBuiltInTypeColors();
  const base = `/projects/${projectSlug}`;
  const icon = (Icon: LucideIcon, color?: string | null) => (
    <Icon
      aria-hidden
      className="size-4 shrink-0"
      style={color ? { color } : undefined}
    />
  );

  return (
    <ul aria-label="Records in this world" className={gridClass}>
      <Tile
        icon={icon(Users, colors?.CHARACTER)}
        label="Characters"
        count={counts.entities.CHARACTER ?? 0}
        href={`${base}/entities/characters`}
      />
      <Tile
        icon={icon(MapPin, colors?.LOCATION)}
        label="Locations"
        count={counts.entities.LOCATION ?? 0}
        href={`${base}/entities/locations`}
      />
      <Tile
        icon={icon(Building2, colors?.ORGANIZATION)}
        label="Organizations"
        count={counts.entities.ORGANIZATION ?? 0}
        href={`${base}/entities/organizations`}
      />
      {counts.entityTypes.map((type) => (
        <Tile
          key={type.id}
          icon={<EntityTypeIcon icon={type.icon} color={type.color} />}
          label={type.name}
          count={type.count}
          href={`${base}/entities/${type.slug}`}
        />
      ))}
      {counts.untypedItems > 0 && (
        <Tile
          icon={icon(PackageOpen)}
          label="Untyped items"
          count={counts.untypedItems}
          href={`${base}/entities/items`}
        />
      )}
      <Tile
        icon={icon(Network)}
        label="Relationships"
        count={counts.relationships}
        href={`${base}/relationships`}
      />
      <Tile
        icon={icon(Clock)}
        label="Timeline events"
        count={counts.timelineEvents}
        href={`${base}/timeline`}
      />
      <Tile
        icon={icon(MapPinned)}
        label="Maps"
        count={counts.maps}
        href={`${base}/maps`}
      />
      <Tile
        icon={icon(ScrollText)}
        label="Lore articles"
        count={counts.loreArticles}
        href={`${base}/lore`}
      />
      {hasQuests && (
        <Tile
          icon={icon(QuestIcon)}
          label="Quests"
          count={counts.quests}
          href={`${base}/quests`}
        />
      )}
    </ul>
  );
}

export function CountTileSkeletons() {
  return (
    <div aria-hidden className={gridClass}>
      {Array.from({ length: 10 }, (_, tile) => (
        <Skeleton key={tile} className="h-[5.25rem]" />
      ))}
    </div>
  );
}
