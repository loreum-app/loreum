"use client";

import { useSyncExternalStore } from "react";
import type { ColorMode } from "./project-themes";
import { installThemeRuntimeIfMissing } from "./runtime";

/*
 * The runtime changes the `dark` class on <html> when the person picks a
 * mode. Under a world's lock the class stays fixed and the mode switch is
 * hidden, so only the system setting can change the person's mode; both are
 * watched.
 */
function subscribe(onChange: () => void) {
  installThemeRuntimeIfMissing();
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class"],
  });
  const media = window.matchMedia?.("(prefers-color-scheme: dark)");
  media?.addEventListener("change", onChange);
  return () => {
    observer.disconnect();
    media?.removeEventListener("change", onChange);
  };
}

function getSnapshot(): ColorMode | null {
  installThemeRuntimeIfMissing();
  return window.__loreumTheme?.userMode() ?? null;
}

// The server can't know the visitor's mode.
function getServerSnapshot(): ColorMode | null {
  return null;
}

/**
 * The person's own light/dark mode, which a world's mode lock does not
 * change. Null on the server and when the theme runtime can't be installed;
 * the page has no managed mode then either.
 */
export function useUserMode(): ColorMode | null {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
