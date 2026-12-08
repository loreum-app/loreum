import { afterEach, describe, expect, it, vi } from "vitest";
import { PROJECT_THEMES, supportedModes } from "./project-themes";
import { readThemeFont, sceneTheme, type SceneTheme } from "./scene";

describe("sceneTheme", () => {
  it("gives Console its dark scene with bloom and the polar sweep", () => {
    const expected: SceneTheme = {
      background: "#060b10",
      fog: { color: "#060b10", density: 0.0013 },
      node: { card: "#071015", ink: "#d8f6ee" },
      typeColors: {
        CHARACTER: "#59f0c8",
        LOCATION: "#7aa7ff",
        ORGANIZATION: "#ffc94a",
        ITEM: "#ff6f86",
      },
      edge: {
        color: "#3f9e88",
        width: 1,
        focusWidth: 2,
        baseOpacity: 0.4,
        blending: "additive",
        mixTypeColors: false,
      },
      signal: "#59f0c8",
      labelHalo: "rgb(6 11 16 / 90%)",
      bloom: 0.55,
      extras: [
        { kind: "polar", color: "#2f8f78", opacity: 0.07 },
        { kind: "sweep", color: "#59f0c8", opacity: 0.012 },
      ],
      labelWeight: 600,
      nodeArtwork: "console",
    };
    expect(sceneTheme("console", "dark")).toEqual(expected);
  });

  it("gives Fantasy a transparent canvas over the parchment whatever mode is asked for", () => {
    expect(sceneTheme("fantasy", "dark")).toEqual(
      sceneTheme("fantasy", "light"),
    );
    expect(sceneTheme("fantasy", "dark").background).toBeNull();
  });

  it("gives Console the same scene whatever mode is asked for", () => {
    expect(sceneTheme("console", "light")).toEqual(
      sceneTheme("console", "dark"),
    );
  });

  it("uses the adjusted Flat light blue and orange for the type colors", () => {
    expect(sceneTheme("flat", "light").typeColors).toEqual({
      CHARACTER: "#2e60ee",
      LOCATION: "#0f9d76",
      ORGANIZATION: "#e67505",
      ITEM: "#d63e6c",
    });
  });

  it("blends type colors into edges only in Flat", () => {
    const mixing = PROJECT_THEMES.flatMap((theme) =>
      supportedModes(theme).map(
        (mode) =>
          [
            `${theme}/${mode}`,
            sceneTheme(theme, mode).edge.mixTypeColors,
          ] as const,
      ),
    );
    expect(Object.fromEntries(mixing)).toEqual({
      "loreum/light": false,
      "loreum/dark": false,
      "flat/light": true,
      "flat/dark": true,
      "fantasy/light": false,
      "console/dark": false,
    });
  });

  it("uses bloom only in Loreum dark and Console", () => {
    const bloom = PROJECT_THEMES.flatMap((theme) =>
      supportedModes(theme).map(
        (mode) =>
          [`${theme}/${mode}`, sceneTheme(theme, mode).bloom > 0] as const,
      ),
    );
    expect(Object.fromEntries(bloom)).toEqual({
      "loreum/light": false,
      "loreum/dark": true,
      "flat/light": false,
      "flat/dark": false,
      "fantasy/light": false,
      "console/dark": true,
    });
  });

  it("draws each theme's own node artwork, the same in both modes", () => {
    const artwork = PROJECT_THEMES.flatMap((theme) =>
      supportedModes(theme).map(
        (mode) =>
          [`${theme}/${mode}`, sceneTheme(theme, mode).nodeArtwork] as const,
      ),
    );
    expect(Object.fromEntries(artwork)).toEqual({
      "loreum/light": "standard",
      "loreum/dark": "standard",
      "flat/light": "flat",
      "flat/dark": "flat",
      "fantasy/light": "heraldic",
      "console/dark": "console",
    });
  });

  it("gives each theme and mode its own background extras", () => {
    const extras = PROJECT_THEMES.flatMap((theme) =>
      supportedModes(theme).map(
        (mode) =>
          [
            `${theme}/${mode}`,
            sceneTheme(theme, mode).extras.map((e) => e.kind),
          ] as const,
      ),
    );
    expect(Object.fromEntries(extras)).toEqual({
      "loreum/light": ["grid"],
      "loreum/dark": ["stars", "dust"],
      "flat/light": ["flatgrid"],
      "flat/dark": ["flatgrid"],
      "fantasy/light": ["rhumb"],
      "console/dark": ["polar", "sweep"],
    });
  });

  it("sets Loreum light's grid minor color and Flat's label weight", () => {
    expect(sceneTheme("loreum", "light").extras).toEqual([
      { kind: "grid", color: "#cfcfcf", minorColor: "#e2e2e2", opacity: 0.7 },
    ]);
    expect(sceneTheme("flat", "dark").labelWeight).toBe(700);
    expect(sceneTheme("loreum", "dark").labelWeight).toBe(600);
  });

  it("matches the fog color to the background wherever the canvas is opaque", () => {
    const mismatches = PROJECT_THEMES.flatMap((theme) =>
      supportedModes(theme).flatMap((mode) => {
        const scene = sceneTheme(theme, mode);
        return scene.background !== null && scene.background !== scene.fog.color
          ? [`${theme}/${mode}`]
          : [];
      }),
    );
    expect(mismatches).toEqual([]);
  });
});

describe("sceneTheme immutability", () => {
  it("rejects changes to a returned scene so later calls are unaffected", () => {
    const scene = sceneTheme("flat", "light");
    expect(() => {
      // @ts-expect-error The scene type is readonly, so this doesn't compile.
      scene.typeColors.CHARACTER = "#000000";
    }).toThrow(TypeError);
    expect(() => {
      // @ts-expect-error The scene type is readonly, so this doesn't compile.
      scene.extras.push({ kind: "stars", color: "#fff", opacity: 1 });
    }).toThrow(TypeError);
    expect(sceneTheme("flat", "light").typeColors.CHARACTER).toBe("#2e60ee");
    expect(sceneTheme("flat", "light").extras).toHaveLength(1);
  });
});

describe("readThemeFont", () => {
  afterEach(() => {
    const style = document.documentElement.style;
    for (const name of ["--font-heading", "--font-sans", "--font-mono"]) {
      style.removeProperty(name);
    }
  });

  it("throws a clear error when called without a document, as in server rendering", () => {
    vi.stubGlobal("document", undefined);
    try {
      expect(() => readThemeFont("display")).toThrow(
        "readThemeFont is client-only: call it from an effect or canvas drawing, not during server rendering",
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("reads the theme's display font for canvas labels", () => {
    document.documentElement.style.setProperty(
      "--font-heading",
      "'Cinzel', Georgia, serif",
    );
    expect(readThemeFont("display")).toBe("'Cinzel', Georgia, serif");
  });

  it("reads the body and mono fonts from their own roles and trims surrounding spaces", () => {
    const style = document.documentElement.style;
    style.setProperty("--font-sans", " 'EB Garamond', serif ");
    style.setProperty("--font-mono", "'IBM Plex Mono', monospace");
    expect(readThemeFont("body")).toBe("'EB Garamond', serif");
    expect(readThemeFont("mono")).toBe("'IBM Plex Mono', monospace");
  });
});
