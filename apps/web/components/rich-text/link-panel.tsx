"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@loreum/ui/button";
import { Input } from "@loreum/ui/input";
import {
  kindLabel,
  referenceTargetFor,
  useRecordSearch,
  type SearchHit,
} from "../references/record-search";

export type LinkKind = "record" | "url";

/** What the link panel starts with, from the selection it was opened on. */
export interface LinkPanelStart {
  kind: LinkKind;
  /** Search text for a record link. */
  query: string;
  url: string;
  shownText: string;
  /** Set when the selection already is a link or reference. */
  existing: LinkKind | null;
}

interface Props {
  projectSlug: string;
  start: LinkPanelStart;
  position: { top: number; left: number };
  onLinkRecord: (target: string, shownText: string) => void;
  onLinkUrl: (url: string, shownText: string) => void;
  onRemove: () => void;
  onClose: () => void;
}

/** "example.com" means a web address; anything with a scheme is kept as written. */
export function normalizeUrl(input: string): string {
  const url = input.trim();
  if (!url) return "";
  if (
    /^[a-z][a-z0-9+.-]*:/i.test(url) ||
    url.startsWith("/") ||
    url.startsWith("#")
  ) {
    return url;
  }
  return `https://${url}`;
}

/**
 * The link dialog, like Wikipedia's: link the selection to a record in this
 * world (found by search) or to an external URL, optionally with different
 * shown text.
 */
export function LinkPanel({
  projectSlug,
  start,
  position,
  onLinkRecord,
  onLinkUrl,
  onRemove,
  onClose,
}: Props) {
  const panelRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const [kind, setKind] = useState<LinkKind>(start.kind);
  const [query, setQuery] = useState(start.query);
  const [url, setUrl] = useState(start.url);
  const [shownText, setShownText] = useState(start.shownText);
  const { hits, settled } = useRecordSearch(
    projectSlug,
    kind === "record" ? query : "",
  );
  const [highlight, setHighlight] = useState<{
    hits: SearchHit[];
    index: number;
  }>({ hits, index: 0 });
  const active = highlight.hits === hits ? highlight.index : 0;

  // A press outside the panel dismisses it, as Escape does.
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (!panelRef.current?.contains(event.target as Node)) onClose();
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [onClose]);

  const chooseHit = (hit: SearchHit) => {
    onLinkRecord(referenceTargetFor(hit, query, hits), shownText);
  };

  const submitUrl = () => {
    const href = normalizeUrl(url);
    if (href) onLinkUrl(href, shownText);
  };

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-label="Link"
      className="absolute z-50 w-80 max-w-[calc(100vw-2rem)] space-y-3 rounded-lg border bg-popover p-3 text-sm text-popover-foreground shadow-lg"
      style={{ top: position.top, left: position.left }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <div
        role="tablist"
        aria-label="Link to"
        className="flex gap-1 rounded-md bg-muted p-0.5"
      >
        {(
          [
            ["record", "Record in this world"],
            ["url", "External URL"],
          ] as const
        ).map(([value, text]) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={kind === value}
            className={`flex-1 rounded px-2 py-1 text-xs font-medium transition-colors ${
              kind === value
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
            onClick={() => setKind(value)}
          >
            {text}
          </button>
        ))}
      </div>

      {kind === "record" ? (
        <div className="space-y-1">
          <Input
            autoFocus
            aria-label="Search records"
            placeholder="Search characters, places, lore..."
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={hits.length > 0}
            aria-controls={listId}
            aria-activedescendant={
              hits.length ? `${listId}-${active}` : undefined
            }
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (!hits.length) return;
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                const step = e.key === "ArrowDown" ? 1 : -1;
                setHighlight({
                  hits,
                  index: (active + step + hits.length) % hits.length,
                });
              } else if (e.key === "Enter") {
                e.preventDefault();
                const hit = hits[active];
                if (hit) chooseHit(hit);
              }
            }}
          />
          {hits.length > 0 ? (
            <ul
              id={listId}
              role="listbox"
              aria-label="Records"
              className="max-h-56 overflow-auto"
            >
              {hits.map((hit, i) => (
                <li
                  key={`${hit.kind}:${hit.id}`}
                  id={`${listId}-${i}`}
                  role="option"
                  aria-label={`${hit.name}, ${kindLabel(hit)}`}
                  aria-selected={i === active}
                  className={`flex cursor-pointer items-center justify-between gap-3 rounded-md px-2.5 py-1.5 ${
                    i === active ? "bg-muted" : ""
                  }`}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    chooseHit(hit);
                  }}
                  onMouseEnter={() => setHighlight({ hits, index: i })}
                >
                  <span className="truncate">{hit.name}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {kindLabel(hit)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-1 text-xs text-muted-foreground">
              {!query.trim()
                ? "Type a name to find a record."
                : settled
                  ? "No records match that name."
                  : "Searching..."}
            </p>
          )}
        </div>
      ) : (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            submitUrl();
          }}
        >
          <Input
            autoFocus
            aria-label="URL"
            placeholder="https://"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
          <Button type="submit" size="sm" disabled={!url.trim()}>
            Link
          </Button>
        </form>
      )}

      <label className="block space-y-1">
        <span className="text-xs text-muted-foreground">Shown text</span>
        <Input
          value={shownText}
          placeholder={kind === "record" ? "The record's name" : "The URL"}
          onChange={(e) => setShownText(e.target.value)}
        />
      </label>

      {start.existing && (
        <div className="flex justify-end">
          <Button type="button" size="sm" variant="ghost" onClick={onRemove}>
            Remove link
          </Button>
        </div>
      )}
    </div>
  );
}
