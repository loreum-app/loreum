"use client";

import { useCallback, useSyncExternalStore } from "react";
import {
  installThemeRuntimeIfMissing,
  setUserMode,
} from "@/lib/themes/runtime";
import type { ColorMode } from "@/lib/themes/project-themes";

export type Theme = ColorMode;

/*
 * The theme runtime in lib/themes/boot-script.ts owns the mode: it sets the
 * `dark` class on <html> before first paint, follows the OS setting until the
 * person picks a mode, and holds the mode fixed while a world's theme locks
 * it (data-mode-lock). This hook only observes those attributes and passes a
 * toggle to the runtime.
 */
function subscribe(onChange: () => void) {
  // The app bar renders on every page, so this restores the mode on pages
  // Next rendered in the browser, where the inline script never ran.
  installThemeRuntimeIfMissing();
  const observer = new MutationObserver(onChange);
  // data-mode-lock is watched too: a light-mode person entering Fantasy
  // changes no class, but the toggle still has to disappear.
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class", "data-mode-lock"],
  });
  return () => observer.disconnect();
}

function getSnapshot(): Theme {
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

function getModeLockedSnapshot(): boolean {
  return document.documentElement.hasAttribute("data-mode-lock");
}

// The server can't know the visitor's theme; React re-renders with the real
// value right after hydration.
function getServerSnapshot(): Theme {
  return "dark";
}

function getServerModeLockedSnapshot(): boolean {
  return false;
}

export function useTheme() {
  const theme = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const modeLocked = useSyncExternalStore(
    subscribe,
    getModeLockedSnapshot,
    getServerModeLockedSnapshot,
  );

  const toggleTheme = useCallback(() => {
    setUserMode(getSnapshot() === "dark" ? "light" : "dark");
  }, []);

  return { theme, toggleTheme, modeLocked };
}
