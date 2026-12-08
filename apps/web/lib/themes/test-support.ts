import { THEME_BOOT_SCRIPT } from "./boot-script";

/** A matchMedia stand-in for "(prefers-color-scheme: dark)" whose OS setting tests can flip. */
export interface FakeColorScheme {
  setDark(dark: boolean): void;
}

export function installMatchMedia(initiallyDark: boolean): FakeColorScheme {
  let dark = initiallyDark;
  const listeners = new Set<(event: MediaQueryListEvent) => void>();
  const query = {
    get matches() {
      return dark;
    },
    media: "(prefers-color-scheme: dark)",
    addEventListener: (_type: string, listener: () => void) =>
      listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) =>
      listeners.delete(listener),
  };
  window.matchMedia = () => query as unknown as MediaQueryList;
  return {
    setDark(next) {
      dark = next;
      for (const listener of listeners) {
        listener({ matches: next } as MediaQueryListEvent);
      }
    },
  };
}

// Listeners and timers the boot script registered, so the next test starts
// without a previous run's DOMContentLoaded handler or pending timeout.
const bootCleanups: (() => void)[] = [];

export function resetThemeDom() {
  for (const cleanup of bootCleanups.splice(0)) cleanup();
  const root = document.documentElement;
  root.removeAttribute("data-project-theme");
  root.removeAttribute("data-mode-lock");
  root.removeAttribute("data-project-theme-pending");
  root.classList.remove("dark");
  root.style.colorScheme = "";
  localStorage.clear();
}

/**
 * Runs the boot script on `path` as the browser runs the inline <head>
 * script, while the document is still loading. It installs
 * window.__loreumTheme.
 */
export function installThemeRuntime(path = "/") {
  window.history.replaceState(null, "", path);
  const addListener = document.addEventListener;
  const startTimer = window.setTimeout;
  document.addEventListener = ((type: string, listener: EventListener) => {
    bootCleanups.push(() => document.removeEventListener(type, listener));
    addListener.call(document, type, listener);
  }) as typeof document.addEventListener;
  window.setTimeout = ((handler: () => void, delay?: number) => {
    const id = startTimer(handler, delay);
    bootCleanups.push(() => window.clearTimeout(id));
    return id;
  }) as typeof window.setTimeout;
  Object.defineProperty(document, "readyState", {
    configurable: true,
    get: () => "loading",
  });
  try {
    new Function(THEME_BOOT_SCRIPT)();
  } finally {
    delete (document as { readyState?: string }).readyState;
    document.addEventListener = addListener;
    window.setTimeout = startTimer;
  }
}

export function themeSnapshot() {
  const root = document.documentElement;
  return {
    theme: root.dataset.projectTheme ?? null,
    lock: root.dataset.modeLock ?? null,
    pending: root.hasAttribute("data-project-theme-pending"),
    dark: root.classList.contains("dark"),
  };
}
