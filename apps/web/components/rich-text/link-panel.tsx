"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@loreum/ui/button";
import { Input } from "@loreum/ui/input";
import { cn } from "@/lib/utils";
import { RecordPicker, useRecordPicker } from "../references/record-picker";
import type { PanelPlacement } from "./rich-text-editor";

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
  placement: PanelPlacement;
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
  placement,
  onLinkRecord,
  onLinkUrl,
  onRemove,
  onClose,
}: Props) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [kind, setKind] = useState<LinkKind>(start.kind);
  const [query, setQuery] = useState(start.query);
  const [url, setUrl] = useState(start.url);
  const [shownText, setShownText] = useState(start.shownText);
  // Escape is left to the panel, which closes on it from any field.
  const picker = useRecordPicker({
    projectSlug,
    query,
    enabled: kind === "record",
    onChoose: (target) => onLinkRecord(target, shownText),
  });

  // A press outside the panel dismisses it, as Escape does.
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (!panelRef.current?.contains(event.target as Node)) onClose();
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [onClose]);

  const submitUrl = () => {
    const href = normalizeUrl(url);
    if (href) onLinkUrl(href, shownText);
  };

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-label="Link"
      className={cn(
        "absolute z-50 flex flex-col overflow-hidden rounded-lg border bg-popover text-sm text-popover-foreground shadow-lg",
        placement.above && "-translate-y-full",
      )}
      style={{
        top: placement.top,
        left: placement.left,
        width: placement.width,
        maxHeight: placement.maxHeight ?? undefined,
      }}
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
        className="m-2 mb-0 flex gap-1 rounded-md bg-muted p-0.5"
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
        <RecordPicker picker={picker} onQueryChange={setQuery} autoFocus />
      ) : (
        <form
          className="flex gap-2 p-2"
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

      <label className="block space-y-1 border-t p-2">
        <span className="text-xs text-muted-foreground">Shown text</span>
        <Input
          value={shownText}
          placeholder={kind === "record" ? "The record's name" : "The URL"}
          onChange={(e) => setShownText(e.target.value)}
        />
      </label>

      {start.existing && (
        <div className="flex justify-end px-2 pb-2">
          <Button type="button" size="sm" variant="ghost" onClick={onRemove}>
            Remove link
          </Button>
        </div>
      )}
    </div>
  );
}
