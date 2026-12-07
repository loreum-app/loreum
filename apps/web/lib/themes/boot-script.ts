import type { ProjectTheme } from "@loreum/types";
import { MODE_LOCK, PROJECT_THEMES, type ColorMode } from "./project-themes";
import type { LoreumThemeRuntime } from "./runtime";

export const THEME_STORAGE_KEY = "loreum-theme";
export const PROJECT_THEME_CACHE_KEY = "loreum-project-themes";
export const PROJECT_THEME_COOKIE = "loreum-project-theme";

interface ThemeRuntimeConfig {
  themes: readonly ProjectTheme[];
  locks: Record<ProjectTheme, ColorMode | null>;
  storageKey: string;
  cacheKey: string;
  cookieName: string;
  cacheLimit: number;
  /** How long an unremembered world stays hidden when no theme arrives. */
  pendingTimeoutMs: number;
}

const CONFIG: ThemeRuntimeConfig = {
  themes: PROJECT_THEMES,
  locks: MODE_LOCK,
  storageKey: THEME_STORAGE_KEY,
  cacheKey: PROJECT_THEME_CACHE_KEY,
  cookieName: PROJECT_THEME_COOKIE,
  cacheLimit: 100,
  pendingTimeoutMs: 3000,
};

/*
 * The theme runtime. The root layout inlines it in <head> as
 * THEME_BOOT_SCRIPT, so it runs before the first paint and owns everything on
 * <html> that decides the look:
 *
 * - the `dark` class and style.colorScheme, the source of truth for mode;
 * - data-project-theme, present only inside a world (workspace or wiki);
 * - data-mode-lock, present while a theme that renders in one mode applies;
 * - data-project-theme-pending, present while a world's theme is unknown
 *   (themes.css hides the body meanwhile, so Loreum never flashes).
 *
 * The person's own light/dark choice is stored under THEME_STORAGE_KEY and is
 * only ever changed by setUserMode. A lock overrides it for display while it
 * lasts, and clearProjectTheme restores it.
 *
 * On a world's address the script applies the theme remembered from an earlier
 * visit. Without one it marks the page pending until the layout supplies the
 * theme. The wiki's server render always supplies it, so a wiki page stops
 * waiting once the document is parsed (an unknown world has no theme to wait
 * for). The workspace loads its project on the client after parsing, so it
 * waits for the project; the timeout covers both cases so no page stays blank.
 *
 * The cache is one JSON object of slug to theme, ordered oldest first. Integer
 * slugs ("1984") sort ahead of other keys in a JS object, so they are dropped
 * first when the cache is full; that only costs a remembered theme.
 *
 * The function is serialized with toString() in the server bundle, so the
 * inline script carries the server compiler's output, which targets Node and
 * is not transpiled for browsers. It must therefore use only syntax every
 * supported browser runs (ES2019 at most) and reference nothing outside its
 * parameter and browser globals; a compiler helper or an import would throw a
 * ReferenceError that the outer try/catch hides. boot-script.test.ts checks
 * the script for undeclared names. Everything is guarded so a failure can't
 * break the page.
 */
function bootThemeRuntime(config: ThemeRuntimeConfig) {
  try {
    const root = document.documentElement;
    const media = window.matchMedia("(prefers-color-scheme: dark)");

    const isTheme = function (value: unknown): value is ProjectTheme {
      return (
        typeof value === "string" &&
        config.themes.indexOf(value as ProjectTheme) !== -1
      );
    };
    const storedMode = function (): ColorMode | null {
      try {
        const mode = localStorage.getItem(config.storageKey);
        return mode === "light" || mode === "dark" ? mode : null;
      } catch {
        return null;
      }
    };
    const userMode = function (): ColorMode {
      return storedMode() || (media.matches ? "dark" : "light");
    };
    const showMode = function () {
      const mode = root.getAttribute("data-mode-lock") || userMode();
      root.classList.toggle("dark", mode === "dark");
      root.style.colorScheme = mode;
    };
    const readCache = function (): Record<string, unknown> {
      try {
        const cache = JSON.parse(localStorage.getItem(config.cacheKey) || "{}");
        return cache && typeof cache === "object" && !Array.isArray(cache)
          ? cache
          : {};
      } catch {
        return {};
      }
    };
    const rememberProjectThemes = function (
      entries: { slug: string; theme: ProjectTheme }[],
    ) {
      try {
        const cache = readCache();
        entries.forEach(function (entry) {
          delete cache[entry.slug];
          cache[entry.slug] = entry.theme;
        });
        const slugs = Object.keys(cache);
        slugs
          .slice(0, Math.max(0, slugs.length - config.cacheLimit))
          .forEach(function (oldest) {
            delete cache[oldest];
          });
        localStorage.setItem(config.cacheKey, JSON.stringify(cache));
      } catch {
        // Storage or cookies can be unavailable; the page still renders.
      }
    };
    const rememberedProjectTheme = function (slug: string) {
      const cache = readCache();
      const theme = Object.prototype.hasOwnProperty.call(cache, slug)
        ? cache[slug]
        : null;
      return isTheme(theme) ? theme : null;
    };
    // Each wait for a theme gets its own timer, and only the latest wait's
    // timer may end it, so an earlier world's timer can't reveal a later one.
    let pendingWait = 0;
    let pendingTimer: ReturnType<typeof setTimeout> | null = null;
    const endWait = function () {
      if (pendingTimer !== null) clearTimeout(pendingTimer);
      pendingTimer = null;
      root.removeAttribute("data-project-theme-pending");
    };
    const applyProjectTheme = function (theme: string, slug: string | null) {
      const known: ProjectTheme = isTheme(theme) ? theme : "loreum";
      const lock = config.locks[known];
      root.setAttribute("data-project-theme", known);
      if (lock) root.setAttribute("data-mode-lock", lock);
      else root.removeAttribute("data-mode-lock");
      endWait();
      showMode();
      if (slug === null) return;
      rememberProjectThemes([{ slug: slug, theme: known }]);
      if (location.pathname.indexOf("/projects/") !== 0) return;
      try {
        document.cookie =
          config.cookieName +
          "=" +
          known +
          "; Path=/projects/" +
          encodeURIComponent(slug) +
          "; Max-Age=31536000; SameSite=Lax";
      } catch {
        // Storage or cookies can be unavailable; the page still renders.
      }
    };
    const clearProjectTheme = function () {
      root.removeAttribute("data-project-theme");
      root.removeAttribute("data-mode-lock");
      endWait();
      showMode();
    };
    const markProjectThemePending = function () {
      root.removeAttribute("data-project-theme");
      root.removeAttribute("data-mode-lock");
      root.setAttribute("data-project-theme-pending", "");
      showMode();
      endWaitLater();
    };
    // Shows the page after the timeout if no theme has arrived by then, so a
    // slow or failed project load never leaves it blank.
    const endWaitLater = function () {
      if (pendingTimer !== null) clearTimeout(pendingTimer);
      const wait = ++pendingWait;
      pendingTimer = setTimeout(function () {
        if (wait === pendingWait) endWait();
      }, config.pendingTimeoutMs);
    };
    const setUserMode = function (mode: ColorMode) {
      try {
        localStorage.setItem(config.storageKey, mode);
      } catch {
        // Storage or cookies can be unavailable; the page still renders.
      }
      showMode();
    };

    const runtime: LoreumThemeRuntime = {
      applyProjectTheme: applyProjectTheme,
      clearProjectTheme: clearProjectTheme,
      setUserMode: setUserMode,
      userMode: userMode,
      rememberedProjectTheme: rememberedProjectTheme,
      rememberProjectThemes: rememberProjectThemes,
      markProjectThemePending: markProjectThemePending,
    };
    window.__loreumTheme = runtime;

    media.addEventListener("change", function () {
      if (!storedMode() && !root.hasAttribute("data-mode-lock")) showMode();
    });

    const scope = /^\/(projects|worlds)\/([^/]+)/.exec(location.pathname);
    const segment = scope ? scope[2] : undefined;
    let slug: string | null = null;
    if (segment) {
      try {
        slug = decodeURIComponent(segment);
      } catch {
        // A malformed address is treated as outside any world.
      }
    }
    const remembered = slug === null ? null : rememberedProjectTheme(slug);
    if (slug === null || !scope) {
      showMode();
    } else if (remembered) {
      applyProjectTheme(remembered, null);
    } else if (scope[1] === "worlds" && document.readyState !== "loading") {
      // Installed after parsing (see installThemeRuntimeIfMissing), so no
      // theme script will follow in the server HTML.
      showMode();
    } else {
      markProjectThemePending();
      if (scope[1] === "worlds") {
        const bootWait = pendingWait;
        document.addEventListener("DOMContentLoaded", function () {
          if (bootWait === pendingWait) endWait();
        });
      }
    }
  } catch {
    // The page keeps its server-rendered look rather than failing to load.
  }
}

/** The inline <head> script that installs window.__loreumTheme and paints the first frame. */
export const THEME_BOOT_SCRIPT = `(${bootThemeRuntime.toString()})(${JSON.stringify(CONFIG)});`;

/**
 * Installs the runtime from the client bundle when the inline script never
 * ran. Next renders some pages, such as a world's not-found page, entirely in
 * the browser, and React does not execute a <script> it creates.
 */
export function installThemeRuntimeIfMissing() {
  if (!window.__loreumTheme) bootThemeRuntime(CONFIG);
}
