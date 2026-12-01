"use client";

import { useMemo, useState } from "react";
import { Search } from "lucide-react";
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
 * Chooses a custom type's icon from the curated set: a button showing the
 * current icon, opening a searchable grid grouped by theme. The value is the
 * icon's name; an empty string means the default box.
 */
export function EntityTypeIconPicker({
  id,
  value,
  color,
  onChange,
}: {
  id?: string;
  value: string;
  /** The type's color, so the preview matches the sidebar. */
  color?: string | null;
  onChange: (name: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const known = isEntityTypeIconName(value);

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

  const choose = (name: string) => {
    onChange(name);
    setOpen(false);
    setQuery("");
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery("");
      }}
    >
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
        <EntityTypeIcon icon={value} color={color} />
        <span className="truncate">
          {known ? readableName(value) : "Box (default)"}
        </span>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 gap-2 p-2">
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
                    onClick={() => choose(name)}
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
            onClick={() => choose("")}
          >
            Use the default box
          </Button>
        )}
      </PopoverContent>
    </Popover>
  );
}
