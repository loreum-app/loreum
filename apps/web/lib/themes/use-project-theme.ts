"use client";

import { useSyncExternalStore } from "react";
import type { ProjectTheme } from "@loreum/types";
import { PROJECT_THEMES, type ColorMode } from "./project-themes";

/**
 * The theme and mode the page renders in, for code that can't read CSS
 * tokens (canvas scenes). Outside a world the theme is "loreum".
 */
export interface RenderedTheme {
  theme: ProjectTheme;
  mode: ColorMode;
}

function subscribe(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class", "data-project-theme"],
  });
  return () => observer.disconnect();
}

// useSyncExternalStore compares snapshots by identity, so each combination is
// one shared object.
const SNAPSHOTS = new Map<string, RenderedTheme>(
  PROJECT_THEMES.flatMap((theme) =>
    (["light", "dark"] as const).map(
      (mode) => [`${theme}:${mode}`, { theme, mode }] as const,
    ),
  ),
);

function getSnapshot(): RenderedTheme {
  const root = document.documentElement;
  const attribute = root.dataset.projectTheme;
  const theme = PROJECT_THEMES.find((known) => known === attribute) ?? "loreum";
  const mode = root.classList.contains("dark") ? "dark" : "light";
  return SNAPSHOTS.get(`${theme}:${mode}`)!;
}

const SERVER_SNAPSHOT: RenderedTheme = { theme: "loreum", mode: "dark" };

function getServerSnapshot(): RenderedTheme {
  return SERVER_SNAPSHOT;
}

export function useProjectTheme(): RenderedTheme {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
