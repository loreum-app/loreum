import type { ProjectTheme } from "@loreum/types";
import type { ColorMode } from "./project-themes";

export type SceneExtraKind =
  "stars" | "dust" | "grid" | "flatgrid" | "rhumb" | "polar" | "sweep";

export interface SceneExtra {
  readonly kind: SceneExtraKind;
  readonly color: string;
  readonly minorColor?: string;
  readonly opacity: number;
}

export interface SceneTheme {
  /** Canvas clear color; null leaves the canvas transparent over the page background (Fantasy's parchment). */
  readonly background: string | null;
  readonly fog: { readonly color: string; readonly density: number };
  readonly node: { readonly card: string; readonly ink: string };
  /**
   * Colors for the four built-in entity kinds. Custom entity types keep the
   * color their owner chose; the scene does not recolor them.
   */
  readonly typeColors: {
    readonly CHARACTER: string;
    readonly LOCATION: string;
    readonly ORGANIZATION: string;
    readonly ITEM: string;
  };
  /** mixTypeColors: background edges blend their two ends' type colors into the edge color (Flat). */
  readonly edge: {
    readonly color: string;
    readonly width: number;
    readonly focusWidth: number;
    readonly baseOpacity: number;
    readonly blending: "additive" | "normal";
    readonly mixTypeColors: boolean;
  };
  readonly signal: string;
  /** CSS color with alpha behind or around DOM labels over the canvas. */
  readonly labelHalo: string;
  /** UnrealBloom strength; 0 means no bloom pass. */
  readonly bloom: number;
  readonly extras: readonly SceneExtra[];
  /** Node and edge label weight; the family is the theme's display font (readThemeFont("display")). */
  readonly labelWeight: 600 | 700;
  /**
   * Which node artwork to draw: "standard" is a card ringed in the type color,
   * "flat" a solid shape in the type color, "console" a dark plate with
   * corner ticks and a turning reticle, and "heraldic" uses
   * seal/star/shield/diamond.
   */
  readonly nodeArtwork: "standard" | "flat" | "console" | "heraldic";
}

/*
 * Values come from the approved galaxy prototype. For Flat, Fantasy, and
 * Console, background, signal (the theme's --primary), node ink, and the type
 * colors (--chart-1 to --chart-4) equal the tokens in app/themes.css; a test
 * in app/themes.test.ts enforces that. Loreum's tokens are oklch, so its
 * values here are hex approximations.
 */
const SCENE_VALUES: Record<
  ProjectTheme,
  { light?: SceneTheme; dark?: SceneTheme }
> = {
  loreum: {
    dark: {
      background: "#0f0f0f",
      fog: { color: "#0f0f0f", density: 0.0012 },
      node: { card: "#1c1c1c", ink: "#e4e4e4" },
      typeColors: {
        CHARACTER: "#43c2cf",
        LOCATION: "#6fc082",
        ORGANIZATION: "#a486d7",
        ITEM: "#ef656b",
      },
      edge: {
        color: "#8a8a8a",
        width: 1.1,
        focusWidth: 2.2,
        baseOpacity: 0.34,
        blending: "additive",
        mixTypeColors: false,
      },
      signal: "#f79643",
      labelHalo: "rgb(15 15 15 / 90%)",
      bloom: 0.32,
      extras: [
        { kind: "stars", color: "#b0b0b0", opacity: 0.55 },
        { kind: "dust", color: "#8a8a8a", opacity: 0.35 },
      ],
      labelWeight: 600,
      nodeArtwork: "standard",
    },
    light: {
      background: "#f8f8f8",
      fog: { color: "#f8f8f8", density: 0.0012 },
      node: { card: "#ffffff", ink: "#1b1b1b" },
      typeColors: {
        CHARACTER: "#00828d",
        LOCATION: "#33854a",
        ORGANIZATION: "#664893",
        ITEM: "#b6303e",
      },
      edge: {
        color: "#9b9b9b",
        width: 1.1,
        focusWidth: 2.2,
        baseOpacity: 0.34,
        blending: "normal",
        mixTypeColors: false,
      },
      signal: "#db7213",
      labelHalo: "rgb(248 248 248 / 95%)",
      bloom: 0,
      extras: [
        {
          kind: "grid",
          color: "#cfcfcf",
          minorColor: "#e2e2e2",
          opacity: 0.7,
        },
      ],
      labelWeight: 600,
      nodeArtwork: "standard",
    },
  },
  flat: {
    light: {
      background: "#eef0f3",
      fog: { color: "#eef0f3", density: 0.0007 },
      node: { card: "#ffffff", ink: "#14181f" },
      typeColors: {
        CHARACTER: "#2e60ee",
        LOCATION: "#0f9d76",
        ORGANIZATION: "#e67505",
        ITEM: "#d63e6c",
      },
      edge: {
        color: "#a9b1bd",
        width: 1.6,
        focusWidth: 3,
        baseOpacity: 0.55,
        blending: "normal",
        mixTypeColors: true,
      },
      signal: "#14181f",
      labelHalo: "rgb(238 240 243 / 95%)",
      bloom: 0,
      extras: [{ kind: "flatgrid", color: "#14181f", opacity: 0.07 }],
      labelWeight: 700,
      nodeArtwork: "flat",
    },
    dark: {
      background: "#1a1d23",
      fog: { color: "#1a1d23", density: 0.0007 },
      node: { card: "#1a1d23", ink: "#eef0f3" },
      typeColors: {
        CHARACTER: "#6f95ff",
        LOCATION: "#2fc79a",
        ORGANIZATION: "#ff9a40",
        ITEM: "#ff6b95",
      },
      edge: {
        color: "#56606e",
        width: 1.6,
        focusWidth: 3,
        baseOpacity: 0.55,
        blending: "additive",
        mixTypeColors: true,
      },
      signal: "#eef0f3",
      labelHalo: "rgb(26 29 35 / 95%)",
      bloom: 0,
      extras: [{ kind: "flatgrid", color: "#eef0f3", opacity: 0.06 }],
      labelWeight: 700,
      nodeArtwork: "flat",
    },
  },
  fantasy: {
    light: {
      background: null,
      fog: { color: "#e6d6b2", density: 0.0011 },
      node: { card: "#f3e8cc", ink: "#2e2216" },
      typeColors: {
        CHARACTER: "#8e1b1b",
        LOCATION: "#3f6b3a",
        ORGANIZATION: "#2b4a7d",
        ITEM: "#a9781f",
      },
      edge: {
        color: "#5b4631",
        width: 1.3,
        focusWidth: 2.6,
        baseOpacity: 0.5,
        blending: "normal",
        mixTypeColors: false,
      },
      signal: "#8e1b1b",
      labelHalo: "rgb(241 230 203 / 90%)",
      bloom: 0,
      extras: [{ kind: "rhumb", color: "#5b4631", opacity: 0.1 }],
      labelWeight: 700,
      nodeArtwork: "heraldic",
    },
  },
  console: {
    dark: {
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
    },
  },
};

function deepFreeze<T extends object>(value: T): T {
  for (const child of Object.values(value)) {
    if (typeof child === "object" && child !== null) deepFreeze(child);
  }
  return Object.freeze(value);
}

// Frozen because sceneTheme returns these objects to every caller.
const SCENES = deepFreeze(SCENE_VALUES);

/**
 * The 3D scene's values for a theme. Fantasy (light) and Console (dark) lock
 * their mode, so `mode` is ignored for them and a wrong mode still returns the
 * right scene.
 */
export function sceneTheme(theme: ProjectTheme, mode: ColorMode): SceneTheme {
  const { light, dark } = SCENES[theme];
  const scene = mode === "light" ? (light ?? dark) : (dark ?? light);
  if (!scene) throw new Error(`No scene defined for theme ${theme}`);
  return scene;
}

const FONT_VARIABLES = {
  display: "--font-heading",
  body: "--font-sans",
  mono: "--font-mono",
} as const;

/**
 * Resolved font-family list for a role, read from the document root, for
 * canvas text. Client-only: call it from effects or canvas drawing, never
 * while rendering on the server.
 */
export function readThemeFont(role: keyof typeof FONT_VARIABLES): string {
  if (typeof document === "undefined") {
    throw new Error(
      "readThemeFont is client-only: call it from an effect or canvas drawing, not during server rendering",
    );
  }
  return getComputedStyle(document.documentElement)
    .getPropertyValue(FONT_VARIABLES[role])
    .trim();
}
