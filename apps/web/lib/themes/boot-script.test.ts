import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Linter } from "eslint";
import { THEME_BOOT_SCRIPT } from "./boot-script";
import {
  installMatchMedia,
  installThemeRuntime,
  resetThemeDom,
  themeSnapshot,
  type FakeColorScheme,
} from "./test-support";

let colorScheme: FakeColorScheme;

beforeEach(() => {
  resetThemeDom();
  colorScheme = installMatchMedia(false);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("the theme boot script", () => {
  it("paints a remembered Fantasy world light even when the person prefers dark", () => {
    localStorage.setItem("loreum-project-themes", '{"ashen":"fantasy"}');
    localStorage.setItem("loreum-theme", "dark");
    installThemeRuntime("/worlds/ashen");
    expect(themeSnapshot()).toEqual({
      theme: "fantasy",
      lock: "light",
      pending: false,
      dark: false,
    });
  });

  it("paints a remembered Console workspace dark for a person who prefers light", () => {
    localStorage.setItem("loreum-project-themes", '{"ashen":"console"}');
    localStorage.setItem("loreum-theme", "light");
    installThemeRuntime("/projects/ashen/timeline");
    expect(themeSnapshot()).toEqual({
      theme: "console",
      lock: "dark",
      pending: false,
      dark: true,
    });
  });

  it("keeps the person's mode in a Flat world", () => {
    localStorage.setItem("loreum-project-themes", '{"ashen":"flat"}');
    localStorage.setItem("loreum-theme", "dark");
    installThemeRuntime("/worlds/ashen");
    expect(themeSnapshot()).toEqual({
      theme: "flat",
      lock: null,
      pending: false,
      dark: true,
    });
  });

  it("hides an unremembered world until its theme is known", () => {
    installThemeRuntime("/worlds/ashen");
    expect(themeSnapshot()).toEqual({
      theme: null,
      lock: null,
      pending: true,
      dark: false,
    });
  });

  it("shows the page once the document is parsed even if no theme arrived", () => {
    installThemeRuntime("/worlds/ashen");
    document.dispatchEvent(new Event("DOMContentLoaded"));
    expect(themeSnapshot()).toEqual({
      theme: null,
      lock: null,
      pending: false,
      dark: false,
    });
  });

  it("shows an unremembered workspace after three seconds even if no theme arrived", () => {
    vi.useFakeTimers();
    installThemeRuntime("/projects/ashen");
    vi.advanceTimersByTime(2999);
    expect(themeSnapshot().pending).toBe(true);
    vi.advanceTimersByTime(1);
    expect(themeSnapshot()).toEqual({
      theme: null,
      lock: null,
      pending: false,
      dark: false,
    });
  });

  it("keeps an unremembered workspace hidden after the document is parsed, while the project loads", () => {
    installThemeRuntime("/projects/ashen");
    document.dispatchEvent(new Event("DOMContentLoaded"));
    expect(themeSnapshot()).toEqual({
      theme: null,
      lock: null,
      pending: true,
      dark: false,
    });
  });

  it("leaves the projects list on Loreum", () => {
    colorScheme = installMatchMedia(true);
    localStorage.setItem("loreum-project-themes", '{"projects":"console"}');
    installThemeRuntime("/projects");
    expect(themeSnapshot()).toEqual({
      theme: null,
      lock: null,
      pending: false,
      dark: true,
    });
  });

  it("leaves pages outside a world on Loreum", () => {
    localStorage.setItem("loreum-project-themes", '{"ashen":"console"}');
    installThemeRuntime("/settings/ashen");
    expect(themeSnapshot()).toEqual({
      theme: null,
      lock: null,
      pending: false,
      dark: false,
    });
  });

  it("finds the remembered theme of a world whose address is in another script", () => {
    localStorage.setItem("loreum-project-themes", '{"фортуна":"console"}');
    installThemeRuntime("/worlds/%D1%84%D0%BE%D1%80%D1%82%D1%83%D0%BD%D0%B0");
    expect(themeSnapshot()).toEqual({
      theme: "console",
      lock: "dark",
      pending: false,
      dark: true,
    });
  });

  it("treats an unknown remembered value as not remembered", () => {
    localStorage.setItem("loreum-project-themes", '{"ashen":"neon"}');
    installThemeRuntime("/worlds/ashen");
    expect(themeSnapshot()).toEqual({
      theme: null,
      lock: null,
      pending: true,
      dark: false,
    });
  });

  it("survives storage that throws", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("storage disabled");
    });
    expect(() => installThemeRuntime("/worlds/ashen")).not.toThrow();
    expect(themeSnapshot()).toEqual({
      theme: null,
      lock: null,
      pending: true,
      dark: false,
    });
  });

  it("follows an OS switch to dark when the person has no stored choice", () => {
    installThemeRuntime("/");
    colorScheme.setDark(true);
    expect(themeSnapshot()).toEqual({
      theme: null,
      lock: null,
      pending: false,
      dark: true,
    });
  });

  it("ignores an OS switch to dark inside a Fantasy world, and keeps the stored choice", () => {
    localStorage.setItem("loreum-project-themes", '{"ashen":"fantasy"}');
    installThemeRuntime("/worlds/ashen");
    colorScheme.setDark(true);
    expect(themeSnapshot()).toEqual({
      theme: "fantasy",
      lock: "light",
      pending: false,
      dark: false,
    });
    expect(localStorage.getItem("loreum-theme")).toBeNull();
  });

  it("keeps a person's stored choice when they toggle inside Console", () => {
    localStorage.setItem("loreum-project-themes", '{"ashen":"console"}');
    localStorage.setItem("loreum-theme", "light");
    installThemeRuntime("/projects/ashen");
    window.__loreumTheme.setUserMode("dark");
    window.__loreumTheme.clearProjectTheme();
    expect(themeSnapshot()).toEqual({
      theme: null,
      lock: null,
      pending: false,
      dark: true,
    });
    expect(localStorage.getItem("loreum-theme")).toBe("dark");
  });

  it("restores the person's light mode when they leave a Console world", () => {
    localStorage.setItem("loreum-project-themes", '{"ashen":"console"}');
    localStorage.setItem("loreum-theme", "light");
    installThemeRuntime("/projects/ashen");
    window.__loreumTheme.clearProjectTheme();
    expect(themeSnapshot()).toEqual({
      theme: null,
      lock: null,
      pending: false,
      dark: false,
    });
    expect(document.documentElement.style.colorScheme).toBe("light");
  });

  it("forgets the oldest remembered worlds beyond one hundred", () => {
    installThemeRuntime("/");
    const entries = Array.from({ length: 101 }, (_, index) => ({
      slug: `world-${index}`,
      theme: "flat" as const,
    }));
    window.__loreumTheme.rememberProjectThemes(entries);
    window.__loreumTheme.rememberProjectThemes([
      { slug: "world-1", theme: "console" },
    ]);
    const cache = JSON.parse(localStorage.getItem("loreum-project-themes")!);
    expect(Object.keys(cache)).toHaveLength(100);
    expect(cache["world-0"]).toBeUndefined();
    expect(cache["world-1"]).toBe("console");
    expect(cache["world-100"]).toBe("flat");
    expect(Object.keys(cache).at(-1)).toBe("world-1");
  });

  it("shows a workspace opened in the app after three seconds if its project hasn't loaded", () => {
    vi.useFakeTimers();
    installThemeRuntime("/projects");
    window.history.replaceState(null, "", "/projects/ashen");
    window.__loreumTheme.markProjectThemePending();
    vi.advanceTimersByTime(2999);
    expect(themeSnapshot().pending).toBe(true);
    vi.advanceTimersByTime(1);
    expect(themeSnapshot()).toEqual({
      theme: null,
      lock: null,
      pending: false,
      dark: false,
    });
  });

  it("a second world's wait is not cut short by the first one's timer", () => {
    vi.useFakeTimers();
    installThemeRuntime("/projects/ashen");
    vi.advanceTimersByTime(2000);
    window.__loreumTheme.applyProjectTheme("flat", "ashen");
    window.__loreumTheme.clearProjectTheme();
    window.history.replaceState(null, "", "/projects/brine");
    window.__loreumTheme.markProjectThemePending();
    vi.advanceTimersByTime(1000);
    expect(themeSnapshot().pending).toBe(true);
    vi.advanceTimersByTime(2000);
    expect(themeSnapshot().pending).toBe(false);
  });

  it("refers to no names in the inlined script beyond the browser globals it needs", () => {
    // The outer try/catch would hide a ReferenceError from a compiler helper
    // or an outside import, so the script must be self-contained.
    const messages = new Linter().verify(THEME_BOOT_SCRIPT, [
      {
        languageOptions: {
          ecmaVersion: 2019,
          sourceType: "script",
          globals: {
            window: "readonly",
            document: "readonly",
            location: "readonly",
            localStorage: "readonly",
            setTimeout: "readonly",
            clearTimeout: "readonly",
            encodeURIComponent: "readonly",
            decodeURIComponent: "readonly",
            JSON: "readonly",
            Object: "readonly",
            Array: "readonly",
            Math: "readonly",
          },
        },
        rules: { "no-undef": "error" },
      },
    ]);
    expect(messages.map(({ message }) => message)).toEqual([]);
  });
});
