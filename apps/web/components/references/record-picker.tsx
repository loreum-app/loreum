"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  Building2,
  Clock,
  MapPin,
  PackageOpen,
  ScrollText,
  Users,
  type LucideIcon,
} from "lucide-react";
import { Input } from "@loreum/ui/input";
import { cn } from "@/lib/utils";
import { markdownPlainText } from "@/lib/article-outline";
import { useOptionalCustomTypes } from "@/lib/custom-types-context";
import { useOptionalBuiltInTypeColors } from "@/lib/built-in-type-colors-context";
import type { BuiltInEntityType } from "@loreum/types";
import { EntityTypeIcon } from "@/components/entity-type-icon";
import {
  recordTypeOf,
  recordTypes,
  referenceTargetFor,
  useRecordSearch,
  type RecordType,
  type SearchHit,
} from "./record-search";

/**
 * Icons and default colors of the built-in kinds. A color the owner chose for
 * a built-in entity type replaces its default, as in the project sidebar.
 */
const BUILT_IN_LOOKS: Record<string, { icon: LucideIcon; color: string }> = {
  character: { icon: Users, color: "var(--chart-1)" },
  location: { icon: MapPin, color: "var(--chart-2)" },
  organization: { icon: Building2, color: "var(--chart-3)" },
  item: { icon: PackageOpen, color: "var(--muted-foreground)" },
  event: { icon: Clock, color: "var(--chart-4)" },
  lore: { icon: ScrollText, color: "var(--chart-5)" },
};

const CHOOSABLE_COLOR_KEYS: Record<string, BuiltInEntityType> = {
  character: "CHARACTER",
  location: "LOCATION",
  organization: "ORGANIZATION",
};

function TypeIcon({ type }: { type: RecordType }) {
  const builtInColors = useOptionalBuiltInTypeColors()?.colors;
  const look = BUILT_IN_LOOKS[type.key];
  if (look) {
    const Icon = look.icon;
    const entityType = CHOOSABLE_COLOR_KEYS[type.key];
    const chosen = entityType ? builtInColors?.[entityType] : null;
    return (
      <Icon
        aria-hidden
        className="size-3.5 shrink-0"
        style={{ color: chosen ?? look.color }}
      />
    );
  }
  return (
    <EntityTypeIcon icon={type.icon} color={type.color} className="size-3.5" />
  );
}

export interface RecordGroup {
  type: RecordType;
  hits: SearchHit[];
}

/**
 * Hits grouped by kind, in the order of `types`. A custom type missing from
 * `types` (the list may still be loading) is placed with the custom types.
 */
export function groupHits(
  hits: SearchHit[],
  types: RecordType[],
): RecordGroup[] {
  const rank = new Map(types.map((t, i) => [t.key, i]));
  const customRank = (rank.get("event") ?? types.length) - 0.5;
  const groups = new Map<string, RecordGroup>();
  for (const hit of hits) {
    const type = recordTypeOf(hit);
    const group = groups.get(type.key);
    if (group) group.hits.push(hit);
    else groups.set(type.key, { type, hits: [hit] });
  }
  const rankOf = (type: RecordType) =>
    rank.get(type.key) ??
    (type.key.startsWith("type:") ? customRank : Number.MAX_SAFE_INTEGER);
  return [...groups.values()].sort((a, b) => rankOf(a.type) - rankOf(b.type));
}

/** One line of plain text that tells a hit apart from others of its name. */
function secondaryLine(hit: SearchHit): string | null {
  const text = hit.excerpt ? markdownPlainText(hit.excerpt) : "";
  if (text) return text;
  // Events and lore have a date or category when their text is empty.
  return hit.kind === "entity" ? null : (hit.detail ?? null);
}

export interface RecordPickerOptions {
  projectSlug: string;
  /** What was typed: a reference target, so "Location:Sal" searches "Sal". */
  query: string;
  /** False stops searching, as while another part of a dialog is shown. */
  enabled?: boolean;
  /**
   * Tab and Shift+Tab switch the type filter. For pickers whose focus stays
   * in a text editor, where Tab would otherwise leave the editor mid-link.
   */
  tabSwitchesType?: boolean;
  /** Receives the reference target for the chosen record. */
  onChoose: (target: string) => void;
  /** Escape calls this when set; otherwise Escape is left to the caller. */
  onClose?: () => void;
}

export interface RecordPickerState {
  query: string;
  /** Every kind the filter offers, in display order. */
  types: RecordType[];
  /** The kind results are limited to, or null for all kinds. */
  type: RecordType | null;
  setType: (key: string | null) => void;
  groups: RecordGroup[];
  /** The options in display order; `active` indexes this list. */
  options: SearchHit[];
  active: number;
  setActive: (index: number) => void;
  settled: boolean;
  tabSwitchesType: boolean;
  listId: string;
  optionId: (index: number) => string;
  choose: (hit: SearchHit) => void;
  /** Applies a navigation key. True when the key was used. */
  handleKey: (event: { key: string; shiftKey: boolean }) => boolean;
}

/**
 * State and keyboard handling for picking a record to link. The `[[` menu,
 * the Markdown view's menu, and the link dialog share it, so each searches,
 * filters, and inserts the same way.
 *
 * Keys: Up and Down move through the options, Enter chooses one, Tab and
 * Shift+Tab switch the type filter when `tabSwitchesType` is set, and Escape
 * calls `onClose`.
 */
export function useRecordPicker({
  projectSlug,
  query,
  enabled = true,
  tabSwitchesType = false,
  onChoose,
  onClose,
}: RecordPickerOptions): RecordPickerState {
  const listId = useId();
  const customTypes = useOptionalCustomTypes()?.types;
  const types = useMemo(() => recordTypes(customTypes ?? []), [customTypes]);
  const [typeKey, setTypeKey] = useState<string | null>(null);
  const type = types.find((t) => t.key === typeKey) ?? null;

  const { hits, settled } = useRecordSearch(projectSlug, query, {
    type,
    enabled,
  });
  const groups = useMemo(() => groupHits(hits, types), [hits, types]);
  const options = useMemo(() => groups.flatMap((g) => g.hits), [groups]);

  // The highlighted option, reset whenever a new set of options arrives.
  const [highlight, setHighlight] = useState<{
    options: SearchHit[];
    index: number;
  }>({ options, index: 0 });
  const active = highlight.options === options ? highlight.index : 0;
  const setActive = (index: number) => setHighlight({ options, index });

  const choose = (hit: SearchHit) =>
    onChoose(referenceTargetFor(hit, query, options, type !== null));

  const cycleType = (step: 1 | -1) => {
    const keys = [null, ...types.map((t) => t.key)];
    const at = keys.indexOf(type?.key ?? null);
    setTypeKey(keys[(at + step + keys.length) % keys.length] ?? null);
  };

  const handleKey = ({ key, shiftKey }: { key: string; shiftKey: boolean }) => {
    if (key === "ArrowDown" || key === "ArrowUp") {
      if (!options.length) return false;
      const step = key === "ArrowDown" ? 1 : -1;
      setActive((active + step + options.length) % options.length);
      return true;
    }
    if (key === "Enter") {
      const hit = options[active];
      if (!hit) return false;
      choose(hit);
      return true;
    }
    if (key === "Tab" && tabSwitchesType) {
      cycleType(shiftKey ? -1 : 1);
      return true;
    }
    if (key === "Escape" && onClose) {
      onClose();
      return true;
    }
    return false;
  };

  return {
    query,
    types,
    type,
    setType: setTypeKey,
    groups,
    options,
    active,
    setActive,
    settled,
    tabSwitchesType,
    listId,
    optionId: (index) => `${listId}-${index}`,
    choose,
    handleKey,
  };
}

interface RecordPickerProps {
  picker: RecordPickerState;
  onQueryChange: (query: string) => void;
  autoFocus?: boolean;
  /** Shown when nothing matches a query and no type filter is set. */
  emptyHint?: string;
  className?: string;
}

/**
 * The record picker's contents: a search field, type filter chips, and the
 * results grouped by type. Callers supply the surrounding panel or dialog.
 */
export function RecordPicker({
  picker,
  onQueryChange,
  autoFocus,
  emptyHint = "No records match that name.",
  className,
}: RecordPickerProps) {
  const {
    query,
    types,
    type,
    setType,
    groups,
    options,
    active,
    setActive,
    settled,
    tabSwitchesType,
    listId,
    optionId,
    choose,
    handleKey,
  } = picker;
  const chipsRef = useRef<HTMLDivElement>(null);
  const hintId = useId();
  const hasQuery = query.trim() !== "";
  // Parsed once per set of results, not on every highlight change.
  const lines = useMemo(
    () => new Map(options.map((hit) => [hit, secondaryLine(hit)])),
    [options],
  );

  // Keeps the highlighted option and the chosen chip in view.
  useEffect(() => {
    const option = document.getElementById(optionId(active));
    option?.scrollIntoView?.({ block: "nearest" });
  }, [active, options, optionId]);
  useEffect(() => {
    chipsRef.current
      ?.querySelector<HTMLElement>('[aria-pressed="true"]')
      ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [type]);

  const chips: { key: string | null; label: string; type?: RecordType }[] = [
    { key: null, label: "All" },
    ...types.map((t) => ({ key: t.key, label: t.label, type: t })),
  ];

  // Without Tab switching, the chips form one Tab stop whose Left and Right
  // arrows move between them, as in a toolbar.
  const onChipKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (tabSwitchesType) return;
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const at = chips.findIndex((c) => c.key === (type?.key ?? null));
    const step = event.key === "ArrowRight" ? 1 : -1;
    const next = chips[(at + step + chips.length) % chips.length]!;
    setType(next.key);
    requestAnimationFrame(() =>
      chipsRef.current
        ?.querySelector<HTMLElement>('[aria-pressed="true"]')
        ?.focus(),
    );
  };

  let status: string | null = null;
  if (!options.length) {
    if (!settled) status = "Searching...";
    else if (type) {
      status = hasQuery
        ? `No ${type.label} records match that name.`
        : `This world has no ${type.label} records yet.`;
    } else {
      status = hasQuery ? emptyHint : "This world has no records to link yet.";
    }
  }

  return (
    <div className={cn("flex min-h-0 flex-col", className)}>
      <div className="shrink-0 p-2 pb-1.5">
        <Input
          autoFocus={autoFocus}
          aria-label="Search records"
          placeholder="Search characters, places, lore..."
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={options.length > 0}
          aria-controls={listId}
          aria-activedescendant={options.length ? optionId(active) : undefined}
          aria-describedby={hintId}
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          onKeyDown={(e) => {
            if (handleKey(e)) e.preventDefault();
          }}
        />
      </div>

      <div
        ref={chipsRef}
        role="toolbar"
        aria-label="Filter by type"
        // The fade at the right edge shows that more chips scroll into view.
        className="flex shrink-0 gap-1 overflow-x-auto pr-6 pb-2 pl-2 [mask-image:linear-gradient(to_right,black_calc(100%-1.5rem),transparent)] [scrollbar-width:none]"
      >
        {chips.map((chip) => {
          const pressed = (type?.key ?? null) === chip.key;
          return (
            <button
              key={chip.key ?? "all"}
              type="button"
              aria-pressed={pressed}
              tabIndex={!tabSwitchesType && pressed ? 0 : -1}
              className={cn(
                "inline-flex h-6 shrink-0 items-center gap-1 rounded-full border px-2 text-xs whitespace-nowrap transition-colors",
                pressed
                  ? "border-foreground/25 bg-foreground text-background"
                  : "border-border text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
              // Keeps focus in the editor or search field while clicking.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setType(chip.key)}
              onKeyDown={onChipKeyDown}
            >
              {chip.type && <TypeIcon type={chip.type} />}
              {chip.label}
            </button>
          );
        })}
      </div>

      {options.length > 0 ? (
        <div
          id={listId}
          role="listbox"
          aria-label="Records"
          // A fixed height (shrinking only for lack of room), so the panel
          // keeps its size and place while filters and the search change.
          className="h-72 min-h-0 overflow-y-auto overscroll-contain border-t p-1"
        >
          {groups.map((group) => {
            const groupId = `${listId}-group-${group.type.key}`;
            return (
              <div key={group.type.key} role="group" aria-labelledby={groupId}>
                <div
                  id={groupId}
                  className="flex items-center gap-1.5 px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground"
                >
                  <TypeIcon type={group.type} />
                  {group.type.label}
                </div>
                {group.hits.map((hit) => {
                  const index = options.indexOf(hit);
                  const line = lines.get(hit);
                  const lineId = `${optionId(index)}-line`;
                  return (
                    <div
                      key={`${hit.kind}:${hit.id}`}
                      id={optionId(index)}
                      role="option"
                      aria-label={`${hit.name}, ${group.type.label}`}
                      aria-describedby={line ? lineId : undefined}
                      aria-selected={index === active}
                      className={cn(
                        "cursor-pointer rounded-md px-2 py-1.5",
                        index === active && "bg-muted",
                      )}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        choose(hit);
                      }}
                      onMouseMove={() => {
                        if (index !== active) setActive(index);
                      }}
                    >
                      <div className="leading-snug break-words">{hit.name}</div>
                      {line && (
                        <div
                          id={lineId}
                          className="truncate text-xs text-muted-foreground"
                        >
                          {line}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      ) : (
        <p className="h-72 min-h-0 border-t px-3 py-2.5 text-xs text-muted-foreground">
          {status}
        </p>
      )}

      <p
        id={hintId}
        className="hidden shrink-0 flex-wrap gap-x-3 gap-y-1 border-t px-3 py-1.5 text-[11px] text-muted-foreground sm:flex"
      >
        <span>
          <Key>↑</Key> <Key>↓</Key> to move
        </span>
        <span>
          <Key>Enter</Key> to link
        </span>
        {tabSwitchesType && (
          <span>
            <Key>Tab</Key> for types
          </span>
        )}
        <span>
          <Key>Esc</Key> to close
        </span>
      </p>
      <p className="sr-only" aria-live="polite">
        {settled
          ? `${options.length} ${options.length === 1 ? "record" : "records"}${
              type ? `, ${type.label} only` : ""
            }`
          : ""}
      </p>
    </div>
  );
}

function Key({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="rounded border bg-muted px-1 font-sans text-[10px] text-foreground">
      {children}
    </kbd>
  );
}
