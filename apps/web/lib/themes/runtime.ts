import type { ProjectTheme } from "@loreum/types";
import type { ColorMode } from "./project-themes";

import {
  installThemeRuntimeIfMissing,
  PROJECT_THEME_CACHE_KEY,
  PROJECT_THEME_COOKIE,
} from "./boot-script";

export {
  THEME_STORAGE_KEY,
  PROJECT_THEME_CACHE_KEY,
  installThemeRuntimeIfMissing,
} from "./boot-script";

/** The API the boot script (boot-script.ts) installs as window.__loreumTheme. */
export interface LoreumThemeRuntime {
  /**
   * Applies `theme` to <html> (an unknown value applies "loreum"), sets or
   * removes its mode lock, and clears pending. When slug is non-null, also
   * remembers the theme for slug in localStorage, and on a workspace page
   * (pathname under /projects/) in the project's theme cookie.
   */
  applyProjectTheme(theme: string, slug: string | null): void;
  /** Removes theme, lock, and pending; applies the person's own mode. */
  clearProjectTheme(): void;
  /** Stores the person's choice; applies it unless a lock is active. */
  setUserMode(mode: ColorMode): void;
  /** The person's own mode: their stored choice, else the system setting. A lock does not change it. */
  userMode(): ColorMode;
  rememberedProjectTheme(slug: string): ProjectTheme | null;
  rememberProjectThemes(entries: { slug: string; theme: ProjectTheme }[]): void;
  /** Hides the page in the person's own mode until a theme is applied. */
  markProjectThemePending(): void;
}

declare global {
  interface Window {
    __loreumTheme: LoreumThemeRuntime;
  }
}

function runtime(): LoreumThemeRuntime {
  installThemeRuntimeIfMissing();
  const installed = window.__loreumTheme;
  if (!installed) {
    throw new Error("The theme runtime could not be installed.");
  }
  return installed;
}

export function applyProjectTheme(theme: ProjectTheme, slug: string | null) {
  runtime().applyProjectTheme(theme, slug);
}

export function clearProjectTheme() {
  runtime().clearProjectTheme();
}

export function setUserMode(mode: ColorMode) {
  runtime().setUserMode(mode);
}

export function rememberedProjectTheme(slug: string): ProjectTheme | null {
  return runtime().rememberedProjectTheme(slug);
}

/**
 * Best effort, like the runtime's own storage writes: a remembered theme only
 * lets a world's first paint skip waiting for its project. When the runtime
 * can't be installed, nothing is remembered and the world waits for its theme.
 */
export function rememberProjectThemes(
  entries: { slug: string; theme: ProjectTheme }[],
) {
  installThemeRuntimeIfMissing();
  window.__loreumTheme?.rememberProjectThemes(entries);
}

export function markProjectThemePending() {
  runtime().markProjectThemePending();
}

/**
 * Forgets which worlds this browser visited, for sign-out on a shared device:
 * removes the remembered themes and each remembered workspace's theme cookie.
 * The runtime scopes each cookie to its workspace path, so each is expired at
 * that path. A cookie whose world the cache already dropped as oldest stays
 * until it expires. Best effort, like the runtime's own storage writes.
 */
export function forgetProjectThemes() {
  let slugs: string[] = [];
  try {
    const cache: unknown = JSON.parse(
      localStorage.getItem(PROJECT_THEME_CACHE_KEY) || "{}",
    );
    if (cache && typeof cache === "object" && !Array.isArray(cache)) {
      slugs = Object.keys(cache);
    }
  } catch {
    // An unreadable cache has no slugs to expire; it is still removed below.
  }
  try {
    for (const slug of slugs) {
      document.cookie = `${PROJECT_THEME_COOKIE}=; Path=/projects/${encodeURIComponent(slug)}; Max-Age=0; SameSite=Lax`;
    }
    localStorage.removeItem(PROJECT_THEME_CACHE_KEY);
  } catch {
    // Storage or cookies can be unavailable; signing out still completes.
  }
}
