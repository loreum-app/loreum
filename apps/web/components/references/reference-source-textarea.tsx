"use client";

import { useId, useRef, useState } from "react";
import { Textarea } from "@loreum/ui/textarea";
import {
  kindLabel,
  openReferenceAt,
  referenceFor,
  useRecordSearch,
  type SearchHit,
} from "./record-search";

type Props = React.ComponentProps<typeof Textarea> & {
  projectSlug: string;
  value: string;
  onValueChange: (value: string) => void;
};

/**
 * A plain Markdown textarea that suggests records to link when you type "[[".
 * Arrow keys move through suggestions, Enter or Tab inserts one, Escape
 * dismisses. The rich text editor uses it for its Markdown source view.
 */
export function ReferenceSourceTextarea({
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
  const { hits } = useRecordSearch(projectSlug, open?.typed ?? "");
  // The highlighted suggestion, reset whenever a new set of results arrives.
  const [highlight, setHighlight] = useState<{
    hits: SearchHit[];
    index: number;
  }>({ hits, index: 0 });
  const active = highlight.hits === hits ? highlight.index : 0;
  const setActive = (index: number) => setHighlight({ hits, index });

  const visible = open ? hits : [];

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
              setActive((active + step + visible.length) % visible.length);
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
