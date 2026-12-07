import type { ProjectTheme } from "@loreum/types";

export type ColorMode = "light" | "dark";

export const PROJECT_THEMES: readonly ProjectTheme[] = [
  "loreum",
  "flat",
  "fantasy",
  "console",
];

/** The one mode a theme always renders in, or null when it follows light/dark. */
export const MODE_LOCK: Record<ProjectTheme, ColorMode | null> = {
  loreum: null,
  flat: null,
  fantasy: "light",
  console: "dark",
};

export function supportedModes(theme: ProjectTheme): ColorMode[] {
  const locked = MODE_LOCK[theme];
  return locked ? [locked] : ["light", "dark"];
}

export const PROJECT_THEME_OPTIONS: {
  value: ProjectTheme;
  label: string;
  description: string;
}[] = [
  {
    value: "loreum",
    label: "Loreum",
    description: "Neutral surfaces and an amber accent. Light or dark.",
  },
  {
    value: "flat",
    label: "Flat",
    description:
      "A clean diagram look with solid shapes and crisp lines. Light or dark.",
  },
  {
    value: "fantasy",
    label: "Fantasy",
    description: "Parchment and ink with a serif display face. Always light.",
  },
  {
    value: "console",
    label: "Console",
    description: "A sci-fi tactical display, mint on near-black. Always dark.",
  },
];
