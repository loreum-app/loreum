"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import type { ItemType, ItemTypeWithCount } from "@loreum/types";
import { api, ApiError } from "@/lib/api";

/**
 * A project's custom entity types, loaded once by the project layout and
 * shared by the sidebar, list and item pages, and dialogs. Writers update it
 * after a create, edit, or delete, so a new icon or color shows everywhere
 * without a reload.
 */
export interface CustomTypesValue {
  /** Sorted by name; null until the first load finishes. */
  types: ItemTypeWithCount[] | null;
  error: string | null;
  /** Fetches the list again, e.g. for fresh entity counts. */
  reload: () => void;
  /**
   * Adds a created type or replaces an edited one. Pass the slug the type had
   * before a rename. A type without counts keeps the counts already known.
   */
  upsert: (type: ItemType | ItemTypeWithCount, previousSlug?: string) => void;
  remove: (slug: string) => void;
}

const CustomTypesContext = createContext<CustomTypesValue | null>(null);

/** Supplies a fixed value, for tests and previews. */
export const CustomTypesValueProvider = CustomTypesContext.Provider;

function byName(a: ItemType, b: ItemType) {
  return a.name.localeCompare(b.name);
}

/** The list with `type` added, or replacing the entry with `previousSlug`. */
export function upsertCustomType(
  types: ItemTypeWithCount[],
  type: ItemType | ItemTypeWithCount,
  previousSlug: string = type.slug,
): ItemTypeWithCount[] {
  const existing = types.find(
    (t) => t.id === type.id || t.slug === previousSlug,
  );
  const next: ItemTypeWithCount = {
    ...type,
    _count: "_count" in type ? type._count : (existing?._count ?? { items: 0 }),
  };
  return [...types.filter((t) => t !== existing), next].sort(byName);
}

export function CustomTypesProvider({
  projectSlug,
  children,
}: {
  projectSlug: string;
  children: React.ReactNode;
}) {
  const [types, setTypes] = useState<ItemTypeWithCount[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let stale = false;
    api<ItemTypeWithCount[]>(`/projects/${projectSlug}/entity-types`)
      .then((data) => {
        if (stale) return;
        setTypes([...data].sort(byName));
        setError(null);
      })
      .catch((err: unknown) => {
        if (stale) return;
        setError(
          err instanceof ApiError
            ? err.message
            : "Couldn't load this world's custom types",
        );
      });
    return () => {
      stale = true;
    };
  }, [projectSlug, attempt]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  const upsert = useCallback(
    (type: ItemType | ItemTypeWithCount, previousSlug?: string) =>
      setTypes((prev) => upsertCustomType(prev ?? [], type, previousSlug)),
    [],
  );
  const remove = useCallback(
    (slug: string) =>
      setTypes((prev) => prev && prev.filter((t) => t.slug !== slug)),
    [],
  );

  const value = useMemo(
    () => ({ types, error, reload, upsert, remove }),
    [types, error, reload, upsert, remove],
  );
  return (
    <CustomTypesContext.Provider value={value}>
      {children}
    </CustomTypesContext.Provider>
  );
}

/**
 * The project's custom types, or null outside a project layout. For shared
 * components, such as the rich text editor, that work without the list.
 */
export function useOptionalCustomTypes(): CustomTypesValue | null {
  return useContext(CustomTypesContext);
}

export function useCustomTypes(): CustomTypesValue {
  const ctx = useContext(CustomTypesContext);
  if (!ctx) {
    throw new Error("useCustomTypes must be used within a project layout");
  }
  return ctx;
}
