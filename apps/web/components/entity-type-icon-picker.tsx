"use client";

import { useMemo, useState } from "react";
import { Search, type LucideIcon } from "lucide-react";
import { Button } from "@loreum/ui/button";
import { Input } from "@loreum/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@loreum/ui/popover";
import { cn } from "@/lib/utils";
import {
  ENTITY_TYPE_ICON_GROUPS,
  isEntityTypeIconName,
} from "@/lib/entity-type-icons";
import { EntityTypeIcon } from "./entity-type-icon";

function readableName(name: string): string {
  return name.replace(/-/g, " ");
}

/**
 * The curated icons in a searchable grid, grouped by theme. The value is an
 * icon's name; an empty string means none is chosen.
 */
export function IconGrid({
  value,
  clearLabel,
  onChoose,
}: {
  value: string;
  /** The button that goes back to no icon. */
  clearLabel: string;
  onChoose: (name: string) => void;
}) {
  const [query, setQuery] = useState("");
  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return ENTITY_TYPE_ICON_GROUPS;
    return ENTITY_TYPE_ICON_GROUPS.map((group) => ({
      ...group,
      icons: group.label.toLowerCase().includes(q)
        ? group.icons
        : group.icons.filter(([name]) => readableName(name).includes(q)),
    })).filter((group) => group.icons.length > 0);
  }, [query]);

  return (
    <>
      <div className="relative">
        <Search
          aria-hidden
          className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          type="search"
          aria-label="Search icons"
          placeholder="Search icons, e.g. ship or sword"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="pl-8"
          autoFocus
        />
      </div>
      <div className="max-h-72 space-y-3 overflow-y-auto pr-1">
        {groups.length === 0 && (
          <p className="py-6 text-center text-sm text-muted-foreground">
            No icons match &ldquo;{query}&rdquo;.
          </p>
        )}
        {groups.map((group) => (
          <div key={group.label} role="group" aria-label={group.label}>
            <p className="eyebrow mb-1 px-1 text-muted-foreground">
              {group.label}
            </p>
            <div className="grid grid-cols-8 gap-0.5">
              {group.icons.map(([name, Icon]) => (
                <button
                  key={name}
                  type="button"
                  title={readableName(name)}
                  aria-label={readableName(name)}
                  aria-pressed={name === value}
                  onClick={() => onChoose(name)}
                  className={cn(
                    "flex aspect-square items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
                    name === value &&
                      "bg-muted text-foreground ring-1 ring-signal",
                  )}
                >
                  <Icon className="size-4" aria-hidden />
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
      {value && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="justify-start"
          onClick={() => onChoose("")}
        >
          {clearLabel}
        </Button>
      )}
    </>
  );
}

/**
 * Chooses a custom type's or a record's icon: a button showing the current
 * icon, opening the grid. An empty value means the default: the box for a
 * type, or for a record its type's icon.
 */
export function EntityTypeIconPicker({
  id,
  value,
  color,
  typeIcon: TypeIcon,
  onChange,
}: {
  id?: string;
  value: string;
  /** The type's color, so the preview matches the sidebar. */
  color?: string | null;
  /** For a record: its type's icon, which it shows until one is chosen. */
  typeIcon?: LucideIcon;
  onChange: (name: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const known = isEntityTypeIconName(value);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            id={id}
            type="button"
            variant="outline"
            className="w-full justify-start gap-2 font-normal"
          />
        }
      >
        {TypeIcon && !value ? (
          <TypeIcon
            aria-hidden
            className="size-4 shrink-0"
            style={color ? { color } : undefined}
          />
        ) : (
          <EntityTypeIcon icon={value} color={color} />
        )}
        <span className="truncate">
          {known
            ? readableName(value)
            : TypeIcon && !value
              ? "Type's icon"
              : "Box (default)"}
        </span>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 gap-2 p-2">
        <IconGrid
          value={value}
          clearLabel={TypeIcon ? "Use the type's icon" : "Use the default box"}
          onChoose={(name) => {
            onChange(name);
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
