import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { ProjectThemeScope } from "./project-theme-scope";
import { CspNonceProvider } from "@/lib/csp-nonce";
import { ProjectThemeScript } from "./project-theme-script";
import {
  installMatchMedia,
  installThemeRuntime,
  resetThemeDom,
  themeSnapshot,
} from "./test-support";

function rememberedThemes() {
  return JSON.parse(localStorage.getItem("loreum-project-themes")!);
}

/** Records writes to document.cookie until the returned function is called. */
function recordCookieWrites() {
  const writes: string[] = [];
  Object.defineProperty(document, "cookie", {
    configurable: true,
    get: () => "",
    set: (value: string) => writes.push(value),
  });
  return {
    writes,
    restore: () => {
      delete (document as { cookie?: string }).cookie;
    },
  };
}

beforeEach(() => {
  resetThemeDom();
  installMatchMedia(false);
  installThemeRuntime("/");
});

describe("ProjectThemeScope", () => {
  it("applies the world's theme and remembers it for the next visit", () => {
    render(<ProjectThemeScope slug="ashen" theme="console" />);
    expect(themeSnapshot()).toEqual({
      theme: "console",
      lock: "dark",
      pending: false,
      dark: true,
    });
    expect(rememberedThemes()).toEqual({ ashen: "console" });
  });

  it("returns to Loreum in the person's own mode when the workspace is left", () => {
    localStorage.setItem("loreum-theme", "light");
    const { unmount } = render(
      <ProjectThemeScope slug="ashen" theme="console" />,
    );
    unmount();
    expect(themeSnapshot()).toEqual({
      theme: null,
      lock: null,
      pending: false,
      dark: false,
    });
  });

  it("switches straight from one world's theme to another's", () => {
    const { rerender } = render(
      <ProjectThemeScope slug="ashen" theme="console" />,
    );
    rerender(<ProjectThemeScope slug="brine" theme="flat" />);
    expect(themeSnapshot()).toEqual({
      theme: "flat",
      lock: null,
      pending: false,
      dark: false,
    });
  });

  it("uses the remembered theme while the project is still loading", () => {
    localStorage.setItem("loreum-project-themes", '{"ashen":"fantasy"}');
    render(<ProjectThemeScope slug="ashen" theme={null} />);
    expect(themeSnapshot()).toEqual({
      theme: "fantasy",
      lock: "light",
      pending: false,
      dark: false,
    });
  });

  it("hides the page while an unremembered project loads", () => {
    render(<ProjectThemeScope slug="new" theme={null} />);
    expect(themeSnapshot()).toEqual({
      theme: null,
      lock: null,
      pending: true,
      dark: false,
    });
  });

  it("remembers the theme in a cookie scoped to the project's workspace", () => {
    window.history.replaceState(
      null,
      "",
      "/projects/%D1%84%D0%BE%D1%80%D1%82%D1%83%D0%BD%D0%B0",
    );
    const cookies = recordCookieWrites();
    try {
      render(<ProjectThemeScope slug="фортуна" theme="fantasy" />);
    } finally {
      cookies.restore();
    }
    expect(cookies.writes).toEqual([
      "loreum-project-theme=fantasy; Path=/projects/%D1%84%D0%BE%D1%80%D1%82%D1%83%D0%BD%D0%B0; Max-Age=31536000; SameSite=Lax",
    ]);
  });

  it("remembers a wiki visit's theme without writing a workspace cookie", () => {
    window.history.replaceState(null, "", "/worlds/ashen");
    const cookies = recordCookieWrites();
    try {
      render(<ProjectThemeScope slug="ashen" theme="console" />);
    } finally {
      cookies.restore();
    }
    expect(cookies.writes).toEqual([]);
    expect(rememberedThemes()).toEqual({ ashen: "console" });
  });
});

describe("ProjectThemeScript", () => {
  it("escapes markup in the server-rendered script", () => {
    const markup = renderToStaticMarkup(
      <ProjectThemeScript slug="a</script><b>" theme="flat" />,
    );
    expect(markup).not.toContain("</script><b>");
    expect(markup).toContain("\\u003c/script>");
  });

  it("carries the page's nonce, without which the browser would not run it", () => {
    const markup = renderToStaticMarkup(
      <CspNonceProvider value="abc">
        <ProjectThemeScript slug="ashen" theme="console" />
      </CspNonceProvider>,
    );

    expect(markup).toContain('<script nonce="abc">');
  });

  it("applies the theme when the browser runs the server-rendered script", () => {
    const markup = renderToStaticMarkup(
      <ProjectThemeScript slug="ashen" theme="console" />,
    );
    const body = new DOMParser()
      .parseFromString(markup, "text/html")
      .querySelector("script")!.textContent!;
    window.history.replaceState(null, "", "/worlds/ashen");
    new Function(body)();
    expect(themeSnapshot()).toEqual({
      theme: "console",
      lock: "dark",
      pending: false,
      dark: true,
    });
  });

  it("marks the script as inert data, without a React warning, when the browser creates it", () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    try {
      const { container } = render(
        <ProjectThemeScript slug="ashen" theme="console" />,
      );
      expect(container.querySelector("script")?.type).toBe("application/json");
      expect(consoleError).not.toHaveBeenCalled();
    } finally {
      consoleError.mockRestore();
    }
  });

  it("leaves the page alone without an error when the theme runtime failed to install", () => {
    const markup = renderToStaticMarkup(
      <ProjectThemeScript slug="ashen" theme="console" />,
    );
    const body = new DOMParser()
      .parseFromString(markup, "text/html")
      .querySelector("script")!.textContent!;
    const installed = window.__loreumTheme;
    delete (window as { __loreumTheme?: unknown }).__loreumTheme;
    try {
      expect(() => new Function(body)()).not.toThrow();
    } finally {
      window.__loreumTheme = installed;
    }
    expect(themeSnapshot()).toEqual({
      theme: null,
      lock: null,
      pending: false,
      dark: false,
    });
  });
});

afterEach(() => {
  window.history.replaceState(null, "", "/");
});
