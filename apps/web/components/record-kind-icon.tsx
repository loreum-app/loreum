"use client";

import {
  BookOpen,
  BookText,
  Building2,
  Clapperboard,
  Clock,
  Hourglass,
  LayoutTemplate,
  MapPin,
  MapPinned,
  MessageSquare,
  Milestone,
  Network,
  NotebookPen,
  PackageOpen,
  PenLine,
  ScrollText,
  Spline,
  Tag,
  Users,
  type LucideIcon,
} from "lucide-react";
import type { BuiltInEntityType, SearchCountKey } from "@loreum/types";
import { useOptionalBuiltInTypeColors } from "@/lib/built-in-type-colors-context";
import { EntityTypeIcon } from "@/components/entity-type-icon";
import { QuestIcon } from "@/components/quests/icons";
import { cn } from "@/lib/utils";

/**
 * Icons and default colors of the kinds of record. A color the owner chose
 * for a built-in entity type replaces its default, as in the project sidebar.
 */
const LOOKS: Record<SearchCountKey, { icon: LucideIcon; color?: string }> = {
  character: { icon: Users, color: "var(--chart-1)" },
  location: { icon: MapPin, color: "var(--chart-2)" },
  organization: { icon: Building2, color: "var(--chart-3)" },
  item: { icon: PackageOpen },
  timeline: { icon: Clock, color: "var(--chart-4)" },
  era: { icon: Hourglass, color: "var(--chart-4)" },
  lore: { icon: ScrollText, color: "var(--chart-5)" },
  quest: { icon: QuestIcon },
  conversation: { icon: MessageSquare },
  scene: { icon: Clapperboard },
  chapter: { icon: BookText },
  work: { icon: BookOpen },
  plotline: { icon: Spline },
  plot_point: { icon: Milestone },
  plot_structure: { icon: LayoutTemplate },
  map: { icon: MapPinned },
  relationship: { icon: Network },
  note: { icon: NotebookPen },
  tag: { icon: Tag },
  style_guide: { icon: PenLine },
};

const CHOOSABLE_COLORS: Partial<Record<SearchCountKey, BuiltInEntityType>> = {
  character: "CHARACTER",
  location: "LOCATION",
  organization: "ORGANIZATION",
};

/** The icon of a kind of record, beside text that names the kind. */
export function RecordKindIcon({
  kind,
  itemType,
  className,
}: {
  kind: SearchCountKey;
  /** An item's custom type, whose own icon is shown. */
  itemType?: { icon: string | null; color: string | null } | null;
  className?: string;
}) {
  const builtInColors = useOptionalBuiltInTypeColors()?.colors;
  if (itemType) {
    return (
      <EntityTypeIcon
        icon={itemType.icon}
        color={itemType.color}
        className={cn("size-3.5", className)}
      />
    );
  }
  const { icon: Icon, color } = LOOKS[kind];
  const entityType = CHOOSABLE_COLORS[kind];
  const chosen = entityType ? builtInColors?.[entityType] : null;
  return (
    <Icon
      aria-hidden
      className={cn("size-3.5 shrink-0", className)}
      style={{ color: chosen ?? color ?? "var(--muted-foreground)" }}
    />
  );
}
