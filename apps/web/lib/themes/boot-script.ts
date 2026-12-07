import { MODE_LOCK, PROJECT_THEMES } from "./project-themes";

export const THEME_STORAGE_KEY = "loreum-theme";
export const PROJECT_THEME_CACHE_KEY = "loreum-project-themes";
export const PROJECT_THEME_COOKIE = "loreum-project-theme";
export const PROJECT_THEME_CACHE_LIMIT = 100;
/** How long an unremembered world stays hidden when no theme arrives. */
export const PENDING_TIMEOUT_MS = 3000;

/*
 * The theme runtime. The root layout inlines this script in <head>, so it runs
 * before the first paint and owns everything on <html> that decides the look:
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
 * waiting once the document is parsed (an unknown world or an error page has
 * no theme to wait for). The workspace loads its project on the client after
 * parsing, so it waits for the project; the timeout covers both cases so no
 * page stays blank.
 *
 * The cache is one JSON object of slug to theme, ordered oldest first. Integer
 * slugs ("1984") sort ahead of other keys in a JS object, so they are dropped
 * first when the cache is full; that only costs a remembered theme.
 *
 * ES5 only: it runs before any polyfill. Everything is guarded so a failure
 * can't break the page.
 */
const runtimeSource = `
var THEMES = ${JSON.stringify(PROJECT_THEMES)};
var LOCKS = ${JSON.stringify(MODE_LOCK)};
var STORE = ${JSON.stringify(THEME_STORAGE_KEY)};
var CACHE = ${JSON.stringify(PROJECT_THEME_CACHE_KEY)};
var COOKIE = ${JSON.stringify(PROJECT_THEME_COOKIE)};
var LIMIT = ${PROJECT_THEME_CACHE_LIMIT};
var root = document.documentElement;
var media = window.matchMedia("(prefers-color-scheme: dark)");

function isTheme(value) {
  return typeof value === "string" && THEMES.indexOf(value) !== -1;
}
function storedMode() {
  try {
    var mode = localStorage.getItem(STORE);
    return mode === "light" || mode === "dark" ? mode : null;
  } catch (e) {
    return null;
  }
}
function showMode() {
  var mode = root.getAttribute("data-mode-lock") || storedMode() ||
    (media.matches ? "dark" : "light");
  root.classList.toggle("dark", mode === "dark");
  root.style.colorScheme = mode;
}
function readCache() {
  try {
    var cache = JSON.parse(localStorage.getItem(CACHE) || "{}");
    return cache && typeof cache === "object" && !Array.isArray(cache) ? cache : {};
  } catch (e) {
    return {};
  }
}
function rememberProjectThemes(entries) {
  try {
    var cache = readCache();
    for (var i = 0; i < entries.length; i++) {
      delete cache[entries[i].slug];
      cache[entries[i].slug] = entries[i].theme;
    }
    var slugs = Object.keys(cache);
    for (var j = 0; j < slugs.length - LIMIT; j++) delete cache[slugs[j]];
    localStorage.setItem(CACHE, JSON.stringify(cache));
  } catch (e) {}
}
function rememberedProjectTheme(slug) {
  var cache = readCache();
  var theme = Object.prototype.hasOwnProperty.call(cache, slug) ? cache[slug] : null;
  return isTheme(theme) ? theme : null;
}
function applyProjectTheme(theme, slug) {
  if (!isTheme(theme)) theme = "loreum";
  root.setAttribute("data-project-theme", theme);
  if (LOCKS[theme]) root.setAttribute("data-mode-lock", LOCKS[theme]);
  else root.removeAttribute("data-mode-lock");
  root.removeAttribute("data-project-theme-pending");
  showMode();
  if (slug === null) return;
  rememberProjectThemes([{ slug: slug, theme: theme }]);
  if (location.pathname.indexOf("/projects/") !== 0) return;
  try {
    document.cookie = COOKIE + "=" + theme + "; Path=/projects/" +
      encodeURIComponent(slug) + "; Max-Age=31536000; SameSite=Lax";
  } catch (e) {}
}
function clearProjectTheme() {
  root.removeAttribute("data-project-theme");
  root.removeAttribute("data-mode-lock");
  root.removeAttribute("data-project-theme-pending");
  showMode();
}
function markProjectThemePending() {
  root.removeAttribute("data-project-theme");
  root.removeAttribute("data-mode-lock");
  root.setAttribute("data-project-theme-pending", "");
  showMode();
}
function setUserMode(mode) {
  try {
    localStorage.setItem(STORE, mode);
  } catch (e) {}
  showMode();
}

window.__loreumTheme = {
  applyProjectTheme: applyProjectTheme,
  clearProjectTheme: clearProjectTheme,
  setUserMode: setUserMode,
  rememberedProjectTheme: rememberedProjectTheme,
  rememberProjectThemes: rememberProjectThemes,
  markProjectThemePending: markProjectThemePending
};

media.addEventListener("change", function () {
  if (!storedMode() && !root.hasAttribute("data-mode-lock")) showMode();
});

var scope = /^\\/(projects|worlds)\\/([^\\/]+)/.exec(location.pathname);
var slug = null;
if (scope) {
  try {
    slug = decodeURIComponent(scope[2]);
  } catch (e) {}
}
var remembered = slug === null ? null : rememberedProjectTheme(slug);
if (slug === null) {
  showMode();
} else if (remembered) {
  applyProjectTheme(remembered, null);
} else {
  markProjectThemePending();
  var stopWaiting = function () {
    root.removeAttribute("data-project-theme-pending");
  };
  if (scope[1] === "worlds") {
    document.addEventListener("DOMContentLoaded", stopWaiting);
  }
  setTimeout(stopWaiting, ${PENDING_TIMEOUT_MS});
}
`;

/** The inline <head> script that installs window.__loreumTheme and paints the first frame. */
export const THEME_BOOT_SCRIPT = `(function(){try{${runtimeSource}}catch(e){}})();`;
