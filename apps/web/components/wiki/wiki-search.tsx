"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  BookOpen,
  Clapperboard,
  Clock,
  ScrollText,
  Search,
  Spline,
} from "lucide-react";
import type { WikiSearchEntry } from "@loreum/types";
import { Dialog, DialogContent, DialogTitle } from "@loreum/ui/dialog";
import { cn } from "@/lib/utils";
import { EntityThumb } from "./entity-image";
import { entryHref, rankEntries, useSearchIndex } from "./search-index";

const KIND_LABEL: Record<WikiSearchEntry["kind"], string> = {
  entity: "Entry",
  lore: "Lore",
  event: "Event",
  plotline: "Plotline",
  work: "Work",
  scene: "Scene",
};

const TYPE_LABEL = {
  CHARACTER: "Character",
  LOCATION: "Location",
  ORGANIZATION: "Organization",
  ITEM: "Item",
} as const;

function ResultIcon({ entry }: { entry: WikiSearchEntry }) {
  if (entry.kind === "entity") {
    return (
      <EntityThumb
        imageUrl={entry.imageUrl}
        imageCrop={entry.imageCrop}
        type={entry.entityType}
        size="xs"
      />
    );
  }
  const Icon =
    entry.kind === "lore"
      ? ScrollText
      : entry.kind === "event"
        ? Clock
        : entry.kind === "plotline"
          ? Spline
          : entry.kind === "scene"
            ? Clapperboard
            : BookOpen;
  return (
    <span className="flex size-7 shrink-0 items-center justify-center rounded-md border bg-muted text-muted-foreground">
      <Icon aria-hidden className="size-3.5" />
    </span>
  );
}

function detail(entry: WikiSearchEntry) {
  if (entry.kind === "entity")
    return entry.label ?? TYPE_LABEL[entry.entityType];
  if (
    (entry.kind === "lore" ||
      entry.kind === "event" ||
      entry.kind === "scene") &&
    entry.label
  ) {
    return `${KIND_LABEL[entry.kind]} · ${entry.label}`;
  }
  return KIND_LABEL[entry.kind];
}

/**
 * Typeahead over the whole world. Moves with the arrow keys and opens a
 * result with Enter. The shell opens it ("/" or Ctrl/Cmd+K) and loads this
 * module on first use.
 */
export function WikiSearch({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const { worldSlug, load } = useSearchIndex();
  const [entries, setEntries] = useState<WikiSearchEntry[] | null>(null);
  const [error, setError] = useState(false);
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    if (!open || entries) return;
    let stale = false;
    load()
      .then((loaded) => {
        if (!stale) {
          setEntries(loaded);
          setError(false);
        }
      })
      .catch(() => {
        if (!stale) setError(true);
      });
    return () => {
      stale = true;
    };
  }, [open, entries, load]);

  const results = useMemo(
    () => (entries ? rankEntries(entries, query).slice(0, 40) : []),
    [entries, query],
  );

  const go = (entry: WikiSearchEntry) => {
    onOpenChange(false);
    setQuery("");
    router.push(entryHref(worldSlug, entry));
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setCursor((c) => Math.min(c + 1, Math.max(results.length - 1, 0)));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setCursor((c) => Math.max(c - 1, 0));
    } else if (event.key === "Enter" && results[cursor]) {
      event.preventDefault();
      go(results[cursor]);
    }
  };

  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-index="${cursor}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [cursor]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="top-[12vh] translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-xl"
      >
        <DialogTitle className="sr-only">Search this world</DialogTitle>
        <div className="flex items-center gap-2 border-b px-4">
          <Search aria-hidden className="size-4 text-muted-foreground" />
          <input
            autoFocus
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setCursor(0);
            }}
            onKeyDown={onKeyDown}
            placeholder="Search characters, places, lore, events..."
            aria-label="Search this world"
            aria-controls="wiki-search-results"
            aria-activedescendant={
              results[cursor] ? `wiki-result-${cursor}` : undefined
            }
            className="h-12 w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
          <kbd className="rounded border px-1.5 font-mono text-[10px] text-muted-foreground">
            Esc
          </kbd>
        </div>

        <div className="max-h-[60vh] overflow-y-auto">
          {error ? (
            <p role="alert" className="p-6 text-sm text-muted-foreground">
              Search couldn&apos;t load. Close and try again.
            </p>
          ) : !entries ? (
            <p className="p-6 text-sm text-muted-foreground">Loading...</p>
          ) : query.trim() === "" ? (
            <p className="p-6 text-sm text-muted-foreground">
              Type to search {entries.length} entries in this world.
            </p>
          ) : results.length === 0 ? (
            <p className="p-6 text-sm text-muted-foreground">
              Nothing matches &ldquo;{query}&rdquo;.
            </p>
          ) : (
            <ul
              id="wiki-search-results"
              role="listbox"
              ref={listRef}
              className="p-2"
            >
              {results.map((entry, index) => (
                <li
                  key={`${entry.kind}-${entry.id}`}
                  id={`wiki-result-${index}`}
                  data-index={index}
                  role="option"
                  aria-selected={index === cursor}
                  onMouseMove={() => setCursor(index)}
                  onClick={() => go(entry)}
                  className={cn(
                    "flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5",
                    index === cursor && "bg-muted",
                  )}
                >
                  <ResultIcon entry={entry} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">
                      {entry.title}
                    </p>
                    {entry.summary && (
                      <p className="truncate text-xs text-muted-foreground">
                        {entry.summary}
                      </p>
                    )}
                  </div>
                  <span className="shrink-0 text-[11px] text-muted-foreground">
                    {detail(entry)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
