import { beforeEach, describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
import {
  installMatchMedia,
  installThemeRuntime,
  resetThemeDom,
  themeSnapshot,
} from "@/lib/themes/test-support";
import NotFound from "./not-found";
import WorldNotFound from "./worlds/not-found";

const LOREUM_LIGHT = { theme: null, lock: null, pending: false, dark: false };

/** Runs the page's server-rendered inline scripts, as the browser does while parsing. */
function runServerScripts(page: ReactElement) {
  const scripts = new DOMParser()
    .parseFromString(renderToStaticMarkup(page), "text/html")
    .querySelectorAll("script");
  for (const script of scripts) new Function(script.textContent!)();
}

beforeEach(() => {
  resetThemeDom();
  installMatchMedia(false);
  localStorage.setItem("loreum-theme", "light");
});

describe.each([
  ["the not-found page", "/projects/ashen/typo", <NotFound key="page" />],
  ["the world not-found page", "/worlds/ashen", <WorldNotFound key="page" />],
])("%s at a world's address", (_name, path, page) => {
  it("paints its first frame in Loreum, not a remembered world's locked theme", () => {
    localStorage.setItem("loreum-project-themes", '{"ashen":"console"}');
    installThemeRuntime(path);

    runServerScripts(page);

    expect(themeSnapshot()).toEqual(LOREUM_LIGHT);
  });

  it("shows at once when no theme is remembered for the world", () => {
    installThemeRuntime(path);

    runServerScripts(page);

    expect(themeSnapshot()).toEqual(LOREUM_LIGHT);
  });

  it("returns to Loreum in the person's own mode when reached from inside a world", () => {
    installThemeRuntime("/");
    window.__loreumTheme.applyProjectTheme("console", "ashen");
    window.history.replaceState(null, "", path);

    render(page);

    expect(themeSnapshot()).toEqual(LOREUM_LIGHT);
  });
});
