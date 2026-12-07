"use client";

import { useLayoutEffect } from "react";
import type { ProjectTheme } from "@loreum/types";
import {
  applyProjectTheme,
  clearProjectTheme,
  markProjectThemePending,
  rememberedProjectTheme,
} from "./runtime";

/**
 * Applies a world's theme to the page while it is mounted, and restores
 * Loreum in the person's own mode when it unmounts. Before `theme` is known it
 * uses the theme remembered for `slug`, or hides the page until it arrives.
 */
export function ProjectThemeScope({
  slug,
  theme,
}: {
  slug: string;
  theme: ProjectTheme | null;
}): null {
  useLayoutEffect(() => {
    const known = theme ?? rememberedProjectTheme(slug);
    if (known) applyProjectTheme(known, theme ? slug : null);
    else markProjectThemePending();
    return clearProjectTheme;
  }, [slug, theme]);
  return null;
}
