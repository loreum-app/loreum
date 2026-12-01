"use client";

import { useEffect, useState } from "react";
import { referenceKey, splitTarget } from "@loreum/references";
import { api } from "@/lib/api";

/** An item's custom type, as the project search describes it. */
export interface SearchItemType {
  slug: string;
  name: string;
  icon: string | null;
  color: string | null;
}

/** A record that [[references]] can link to, as the project search returns it. */
export interface SearchHit {
  kind: "entity" | "lore" | "timeline" | "scene";
  id: string;
  name: string;
  /** The entity type for entities ("CHARACTER"), lore category, or event date. */
  detail?: string | null;
  /** For entities: the item's custom type, or null. */
  itemType?: SearchItemType | null;
  /** Markdown from the record's summary or text, around the match. */
  excerpt?: string | null;
}

/**
 * A kind of record that a reference can name, used to filter and group
 * search results. The built-in kinds match the reference prefixes the API
 * understands; each custom item type is a kind of its own.
 */
export interface RecordType {
  /** "character", "location", ..., or "type:<slug>" for a custom type. */
  key: string;
  label: string;
  /** The reference prefix that names this kind, as in [[Location:Saltmere]]. */
  prefix: string;
  /** Icon name and color, for custom types only. */
  icon?: string | null;
  color?: string | null;
  /** Search parameters that return only records of this kind. */
  params: Record<string, string>;
}

const BUILT_IN: Record<string, Omit<RecordType, "key">> = {
  character: {
    label: "Character",
    prefix: "Character",
    params: { types: "entity", entityType: "CHARACTER" },
  },
  location: {
    label: "Location",
    prefix: "Location",
    params: { types: "entity", entityType: "LOCATION" },
  },
  organization: {
    label: "Organization",
    prefix: "Organization",
    params: { types: "entity", entityType: "ORGANIZATION" },
  },
  item: {
    label: "Item",
    prefix: "Item",
    params: { types: "entity", itemType: "none" },
  },
  event: { label: "Event", prefix: "Event", params: { types: "timeline" } },
  lore: { label: "Lore", prefix: "Lore", params: { types: "lore" } },
};

const ENTITY_KEYS: Record<string, string> = {
  CHARACTER: "character",
  LOCATION: "location",
  ORGANIZATION: "organization",
  ITEM: "item",
};

const builtIn = (key: string): RecordType => ({ key, ...BUILT_IN[key]! });

function customType(type: SearchItemType): RecordType {
  return {
    key: `type:${type.slug}`,
    label: type.name,
    prefix: type.name,
    icon: type.icon,
    color: type.color,
    params: { types: "entity", itemType: type.slug },
  };
}

/** Every kind of record a reference can name, in the order the picker lists them. */
export function recordTypes(
  customTypes: readonly SearchItemType[],
): RecordType[] {
  return [
    builtIn("character"),
    builtIn("location"),
    builtIn("organization"),
    builtIn("item"),
    ...customTypes.map(customType),
    builtIn("event"),
    builtIn("lore"),
  ];
}

/** The kind of record a hit is. */
export function recordTypeOf(hit: SearchHit): RecordType {
  if (hit.kind === "entity") {
    if (hit.itemType) return customType(hit.itemType);
    const key = ENTITY_KEYS[hit.detail ?? ""];
    if (key) return builtIn(key);
  }
  if (hit.kind === "lore") return builtIn("lore");
  if (hit.kind === "timeline") return builtIn("event");
  return {
    key: hit.kind,
    label: hit.kind,
    prefix: "",
    params: { types: hit.kind },
  };
}

/** What a hit is, in words: "Character", or a custom type's name. */
export function kindLabel(hit: SearchHit): string {
  return recordTypeOf(hit).label;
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

/**
 * The target a reference to `hit` should name: its name, with a type prefix
 * when the user typed one, when the hit was picked under a type filter, or
 * when another hit shares the name. A filter hides same-named records of
 * other kinds, so only the prefix keeps such a reference unambiguous.
 */
export function referenceTargetFor(
  hit: SearchHit,
  typed: string,
  hits: SearchHit[],
  filtered = false,
): string {
  const typedPrefix = splitTarget(typed).prefix;
  const shared =
    hits.filter((h) => referenceKey(h.name) === referenceKey(hit.name)).length >
    1;
  const prefix =
    typedPrefix ?? (filtered || shared ? recordTypeOf(hit).prefix : "");
  return prefix ? `${prefix}:${hit.name}` : hit.name;
}

/** What to insert for a chosen hit, given what was typed and the other hits. */
export function referenceFor(
  hit: SearchHit,
  typed: string,
  hits: SearchHit[],
  filtered = false,
): string {
  return `[[${referenceTargetFor(hit, typed, hits, filtered)}]]`;
}

const ALL_KINDS = { types: "entity,lore,timeline" };

/**
 * Records matching `typed` (a reference target as typed, so a type prefix is
 * ignored for matching), optionally only of one kind. An empty query lists
 * records by name. Waits briefly after the last change before searching.
 * Nothing is fetched while `enabled` is false.
 */
export function useRecordSearch(
  projectSlug: string,
  typed: string,
  {
    type = null,
    enabled = true,
    limit = 20,
  }: {
    type?: RecordType | null;
    enabled?: boolean;
    limit?: number;
  } = {},
): { hits: SearchHit[]; settled: boolean } {
  const query = splitTarget(typed).name.trim();
  const scope = new URLSearchParams(type?.params ?? ALL_KINDS).toString();
  const qs = `q=${encodeURIComponent(query)}&${scope}&limit=${limit}`;
  // The latest results and the request they answer. While a new search of
  // the same kinds is pending, the previous results stay visible; results of
  // other kinds would be wrong under the new filter, so they are hidden.
  const [results, setResults] = useState<{
    qs: string;
    scope: string;
    hits: SearchHit[];
  }>({ qs: "", scope: "", hits: [] });

  useEffect(() => {
    if (!enabled) return;
    let stale = false;
    const timer = setTimeout(() => {
      api<{ results: SearchHit[] }>(`/projects/${projectSlug}/search?${qs}`)
        .then((res) => {
          if (!stale) setResults({ qs, scope, hits: res.results });
        })
        .catch(() => {
          // A failed search shows no suggestions; typing again retries.
          if (!stale) setResults({ qs, scope, hits: [] });
        });
    }, 120);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [projectSlug, qs, scope, enabled]);

  return {
    hits: enabled && results.scope === scope ? results.hits : [],
    settled: !enabled || results.qs === qs,
  };
}
