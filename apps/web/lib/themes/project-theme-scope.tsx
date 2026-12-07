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

/**
 * Applies a world's theme while the server-rendered HTML is parsed, before the
 * first paint. The boot script in <head> has already installed the runtime.
 */
export function ProjectThemeScript({
  slug,
  theme,
}: {
  slug: string;
  theme: ProjectTheme;
}) {
  const call = `window.__loreumTheme.applyProjectTheme(${JSON.stringify(theme)},${JSON.stringify(slug)})`;
  return (
    <script
      dangerouslySetInnerHTML={{ __html: call.replace(/</g, "\\u003c") }}
    />
  );
}
