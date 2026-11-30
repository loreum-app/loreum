"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Textarea } from "@loreum/ui/textarea";
import { referenceKey, splitTarget } from "@loreum/references";
import { api } from "@/lib/api";

interface SearchHit {
  kind: "entity" | "lore" | "timeline" | "scene";
  id: string;
  name: string;
  detail?: string | null;
}

/** The type prefix a reference to this hit would use when its name is shared. */
const PREFIX: Record<string, string> = {
  CHARACTER: "Character",
  LOCATION: "Location",
  ORGANIZATION: "Organization",
  ITEM: "Item",
  lore: "Lore",
  timeline: "Event",
};

function prefixOf(hit: SearchHit): string {
  return (
    (hit.kind === "entity" ? PREFIX[hit.detail ?? ""] : PREFIX[hit.kind]) ?? ""
  );
}

function kindLabel(hit: SearchHit): string {
  return prefixOf(hit) || hit.kind;
}

/**
 * An unfinished "[[..." just before the caret: where it starts and what has
 * been typed after the brackets. Null when the caret is not inside one.
 */
export function openReferenceAt(
  text: string,
  caret: number,
): { start: number; typed: string } | null {
  const before = text.slice(0, caret);
  const start = before.lastIndexOf("[[");
  if (start === -1 || before[start - 1] === "\\") return null;
  const typed = before.slice(start + 2);
  if (/[\n\]|]/.test(typed) || typed.length > 80) return null;
  return { start, typed };
}

/** What to insert for a chosen hit, given what was typed and the other hits. */
export function referenceFor(
  hit: SearchHit,
  typed: string,
  hits: SearchHit[],
): string {
  const typedPrefix = splitTarget(typed).prefix;
  const shared =
    hits.filter((h) => referenceKey(h.name) === referenceKey(hit.name)).length >
    1;
  const prefix = typedPrefix ?? (shared ? prefixOf(hit) : "");
  return prefix ? `[[${prefix}:${hit.name}]]` : `[[${hit.name}]]`;
}

type Props = React.ComponentProps<typeof Textarea> & {
  projectSlug: string;
  value: string;
  onValueChange: (value: string) => void;
};

/**
 * A textarea that suggests records to link when you type "[[". Arrow keys
 * move through suggestions, Enter or Tab inserts one, Escape dismisses.
 */
export function ReferenceTextarea({
  projectSlug,
  value,
  onValueChange,
  onKeyDown,
  ...props
}: Props) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const listId = useId();
  const [open, setOpen] = useState<{ start: number; typed: string } | null>(
    null,
  );
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [active, setActive] = useState(0);

  const query = open ? splitTarget(open.typed).name.trim() : "";

  useEffect(() => {
    if (!query) return;
    let stale = false;
    const timer = setTimeout(() => {
      const qs = new URLSearchParams({
        q: query,
        types: "entity,lore,timeline",
        limit: "8",
      });
      api<{ results: SearchHit[] }>(`/projects/${projectSlug}/search?${qs}`)
        .then((res) => {
          if (stale) return;
          setHits(res.results);
          setActive(0);
        })
        .catch(() => {
          if (!stale) setHits([]);
        });
    }, 120);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [projectSlug, query]);

  const visible = open && query ? hits : [];

  const track = (el: HTMLTextAreaElement) => {
    setOpen(openReferenceAt(el.value, el.selectionStart ?? el.value.length));
  };

  const choose = (hit: SearchHit) => {
    const el = ref.current;
    if (!el || !open) return;
    const caret = el.selectionStart ?? value.length;
    const insert = referenceFor(hit, open.typed, hits);
    const next = value.slice(0, open.start) + insert + value.slice(caret);
    onValueChange(next);
    setOpen(null);
    const at = open.start + insert.length;
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(at, at);
    });
  };

  return (
    <div className="relative">
      <Textarea
        {...props}
        ref={ref}
        value={value}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={visible.length > 0}
        aria-controls={listId}
        aria-activedescendant={
          visible.length ? `${listId}-${active}` : undefined
        }
        onChange={(e) => {
          onValueChange(e.target.value);
          track(e.target);
        }}
        onSelect={(e) => track(e.currentTarget)}
        onBlur={() => setTimeout(() => setOpen(null), 120)}
        onKeyDown={(e) => {
          if (visible.length) {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              const step = e.key === "ArrowDown" ? 1 : -1;
              setActive((i) => (i + step + visible.length) % visible.length);
              return;
            }
            if (e.key === "Enter" || e.key === "Tab") {
              e.preventDefault();
              const hit = visible[active];
              if (hit) choose(hit);
              return;
            }
            if (e.key === "Escape") {
              e.preventDefault();
              setOpen(null);
              return;
            }
          }
          onKeyDown?.(e);
        }}
      />
      {visible.length > 0 && (
        <ul
          id={listId}
          role="listbox"
          aria-label="Link to"
          className="absolute inset-x-0 top-full z-50 mt-1 max-h-64 overflow-auto rounded-lg border bg-popover p-1 text-sm shadow-lg"
        >
          {visible.map((hit, i) => (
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
                choose(hit);
              }}
              onMouseEnter={() => setActive(i)}
            >
              <span className="truncate">{hit.name}</span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {kindLabel(hit)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
