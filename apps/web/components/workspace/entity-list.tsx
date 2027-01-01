"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { Search } from "lucide-react";
import type { ImageCrop } from "@loreum/types";
import { Input } from "@loreum/ui/input";
import { SignalDot } from "@/components/signal-panel";
import { EntityNameLine, SecretNameMark } from "@/components/other-names";
import { entityTypeIcon } from "@/lib/entity-type-icons";
import { nameEntries, type ListedName } from "@/lib/entity-names";
import { EntityPortrait } from "./entity-portrait";
import { SecretBadge } from "@/components/secret-controls";

export interface EntityRowData {
  id: string;
  href: string;
  name: string;
  /** Other names in the author's order, secret ones included. */
  names: ListedName[];
  summary: string | null;
  imageUrl: string | null;
  imageCrop: ImageCrop | null;
  /** The record's own icon, shown when it has no image. */
  icon: string | null;
  /** Short facts shown as chips, e.g. role and species. */
  facts: string[];
  /** Hidden from players and the public wiki. */
  secret: boolean;
  /** Assigned to the player viewing the list. */
  yours?: boolean;
}

/** Marks a character assigned to the player who is looking at it. */
export function YourCharacterBadge() {
  return (
    <span className="shrink-0 rounded-md border border-primary px-2 py-0.5 text-xs font-medium">
      Your character
    </span>
  );
}

/** Page header for a workspace list: eyebrow, title, count, and actions. */
export function ListHeader({
  eyebrow,
  title,
  description,
  count,
  actions,
  icon,
}: {
  eyebrow: string;
  title: string;
  description: string;
  count?: number;
  actions?: React.ReactNode;
  /** Shown before the title, e.g. a custom type's icon. */
  icon?: React.ReactNode;
}) {
  return (
    <header className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <p className="eyebrow flex items-center gap-2.5 text-muted-foreground">
          <SignalDot />
          {eyebrow}
        </p>
        <h1 className="mt-3 flex items-baseline gap-3 text-[clamp(1.9rem,3.4vw,2.6rem)] leading-[1.08] tracking-[-0.035em]">
          {icon && <span className="self-center">{icon}</span>}
          {title}
          {count !== undefined && (
            <span className="font-mono text-base font-normal tracking-normal text-muted-foreground">
              {count}
            </span>
          )}
        </h1>
        <p className="mt-1.5 text-muted-foreground">{description}</p>
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </header>
  );
}

/**
 * Rows of entities in name order with an instant filter. Each row shows the
 * entity's other names after its main name, and each other name also gets a
 * row of its own that leads to the entity. Rows keep a fixed thumbnail slot
 * so lists line up whether or not entries have images.
 */
export function EntityList({
  rows,
  icon,
  iconColor,
  noun,
}: {
  rows: EntityRowData[];
  icon: LucideIcon;
  /** The entity type's chosen color for the rows' fallback icon. */
  iconColor?: string | null;
  /** Plural noun for the filter placeholder and empty result, e.g. "characters". */
  noun: string;
}) {
  const [query, setQuery] = useState("");
  const entries = useMemo(() => nameEntries(rows), [rows]);
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return entries;
    const has = (text: string | null) => (text ?? "").toLowerCase().includes(q);
    return entries.filter(({ kind, name, entity: row }) =>
      kind === "other"
        ? has(name) || has(row.name)
        : has(row.name) ||
          row.names.some((other) => has(other.name)) ||
          has(row.summary) ||
          row.facts.some(has),
    );
  }, [entries, query]);

  return (
    <div>
      <div className="relative max-w-sm">
        <Search
          aria-hidden
          className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          type="search"
          aria-label={`Filter ${noun}`}
          placeholder={`Filter ${noun}`}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="pl-9"
        />
      </div>

      {visible.length === 0 ? (
        <p className="mt-8 text-sm text-muted-foreground">
          No {noun} match &ldquo;{query}&rdquo;.
        </p>
      ) : (
        <ul className="mt-6 divide-y rounded-xl border">
          {visible.map((entry) => {
            const row = entry.entity;
            return (
              <li key={entry.key}>
                <Link
                  href={row.href}
                  className="group flex items-center gap-4 px-4 py-3 transition-colors hover:bg-muted/50"
                >
                  <EntityPortrait
                    imageUrl={row.imageUrl}
                    imageCrop={row.imageCrop}
                    name={row.name}
                    icon={row.icon ? entityTypeIcon(row.icon) : icon}
                    iconColor={iconColor}
                  />
                  {entry.kind === "other" ? (
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">
                        {entry.name}
                        {entry.secret && <SecretNameMark />}
                      </p>
                      <p className="truncate text-sm text-muted-foreground">
                        See {row.name}
                      </p>
                    </div>
                  ) : (
                    <div className="min-w-0 flex-1">
                      <EntityNameLine
                        name={row.name}
                        names={row.names}
                        nameClassName="font-medium"
                      />
                      {row.summary && (
                        <p className="truncate text-sm text-muted-foreground">
                          {row.summary}
                        </p>
                      )}
                    </div>
                  )}
                  {entry.kind === "main" && row.yours && <YourCharacterBadge />}
                  {entry.kind === "main" && row.secret && <SecretBadge />}
                  {entry.kind === "main" && row.facts.length > 0 && (
                    <ul className="hidden shrink-0 gap-1.5 md:flex">
                      {row.facts.map((fact) => (
                        <li
                          key={fact}
                          className="rounded-md border px-2 py-0.5 text-xs text-muted-foreground"
                        >
                          {fact}
                        </li>
                      ))}
                    </ul>
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
