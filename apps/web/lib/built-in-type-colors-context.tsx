"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import type {
  BuiltInEntityType,
  BuiltInTypeAppearance,
  BuiltInTypeColors,
} from "@loreum/types";
import { api, ApiError } from "@/lib/api";

/**
 * The colors a project's owner chose for the built-in Characters, Locations,
 * and Organizations icons, loaded once by the project layout. The sidebar,
 * list and record pages, and the record picker read it; the built-in type
 * dialog updates it after a save, so a new color shows everywhere at once.
 */
export interface BuiltInTypeColorsValue {
  /** Null until the first load finishes, or when it failed. */
  colors: BuiltInTypeColors | null;
  error: string | null;
  /** Records a color the API has saved; null is the default look. */
  setColor: (entityType: BuiltInEntityType, color: string | null) => void;
}

const BuiltInTypeColorsContext = createContext<BuiltInTypeColorsValue | null>(
  null,
);

/** Supplies a fixed value, for tests and previews. */
export const BuiltInTypeColorsValueProvider = BuiltInTypeColorsContext.Provider;

export function builtInTypeColorsFrom(
  appearances: BuiltInTypeAppearance[],
): BuiltInTypeColors {
  const colors: BuiltInTypeColors = {
    CHARACTER: null,
    LOCATION: null,
    ORGANIZATION: null,
  };
  for (const { entityType, color } of appearances) colors[entityType] = color;
  return colors;
}

export function BuiltInTypeColorsProvider({
  projectSlug,
  children,
}: {
  projectSlug: string;
  children: React.ReactNode;
}) {
  const [colors, setColors] = useState<BuiltInTypeColors | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stale = false;
    api<BuiltInTypeAppearance[]>(`/projects/${projectSlug}/built-in-types`)
      .then((appearances) => {
        if (stale) return;
        setColors(builtInTypeColorsFrom(appearances));
        setError(null);
      })
      .catch((err: unknown) => {
        if (stale) return;
        setError(
          err instanceof ApiError
            ? err.message
            : "Couldn't load the colors of the built-in types",
        );
      });
    return () => {
      stale = true;
    };
  }, [projectSlug]);

  const setColor = useCallback(
    (entityType: BuiltInEntityType, color: string | null) =>
      setColors((prev) => ({
        ...(prev ?? builtInTypeColorsFrom([])),
        [entityType]: color,
      })),
    [],
  );

  const value = useMemo(
    () => ({ colors, error, setColor }),
    [colors, error, setColor],
  );
  return (
    <BuiltInTypeColorsContext.Provider value={value}>
      {children}
    </BuiltInTypeColorsContext.Provider>
  );
}

/**
 * The project's built-in type colors, or null outside a project layout, for
 * shared components such as the record picker.
 */
export function useOptionalBuiltInTypeColors(): BuiltInTypeColorsValue | null {
  return useContext(BuiltInTypeColorsContext);
}

export function useBuiltInTypeColors(): BuiltInTypeColorsValue {
  const ctx = useContext(BuiltInTypeColorsContext);
  if (!ctx) {
    throw new Error(
      "useBuiltInTypeColors must be used within a project layout",
    );
  }
  return ctx;
}

/** A built-in type's chosen color, or null for the default look. */
export function useBuiltInTypeColor(
  entityType: BuiltInEntityType,
): string | null {
  return useBuiltInTypeColors().colors?.[entityType] ?? null;
}
