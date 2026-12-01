"use client";

import { useCallback, useSyncExternalStore } from "react";

export type Theme = "light" | "dark";

/*
 * The `dark` class on <html> is the single source of truth. The inline script
 * in app/layout.tsx sets it before first paint (stored choice, else the OS
 * setting), and components read it through useTheme. The OS setting is
 * followed live until the visitor picks a theme; the pick is then persisted.
 * The storage key must match the one in that script.
 */
const STORAGE_KEY = "loreum-theme";
const DARK_QUERY = "(prefers-color-scheme: dark)";

function readStoredTheme(): Theme | null {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored === "light" || stored === "dark" ? stored : null;
  } catch {
    return null;
  }
}

function applyTheme(theme: Theme) {
  const root = document.documentElement;
  root.classList.toggle("dark", theme === "dark");
  root.style.colorScheme = theme;
}

function subscribe(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class"],
  });

  const media = window.matchMedia(DARK_QUERY);
  const followSystem = () => {
    if (!readStoredTheme()) applyTheme(media.matches ? "dark" : "light");
  };
  media.addEventListener("change", followSystem);

  return () => {
    observer.disconnect();
    media.removeEventListener("change", followSystem);
  };
}

function getSnapshot(): Theme {
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

// The server can't know the visitor's theme; React re-renders with the real
// value right after hydration.
function getServerSnapshot(): Theme {
  return "dark";
}

export function useTheme() {
  const theme = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  const toggleTheme = useCallback(() => {
    const next: Theme = getSnapshot() === "dark" ? "light" : "dark";
    applyTheme(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Storage can be unavailable (private mode); the switch still applies
      // to this page view.
    }
  }, []);

  return { theme, toggleTheme };
}
