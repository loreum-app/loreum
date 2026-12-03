import type { Significance } from "@loreum/types";

export const SIGNIFICANCE_LABELS: Record<Significance, string> = {
  minor: "Minor",
  moderate: "Moderate",
  major: "Major",
  critical: "Critical",
};

/**
 * Significance colors from the theme tokens, so they follow light and dark
 * mode. Usable anywhere a CSS color is, including inline styles.
 */
export const SIGNIFICANCE_COLORS: Record<Significance, string> = {
  minor: "var(--muted-foreground)",
  moderate: "var(--chart-2)",
  major: "var(--signal)",
  critical: "var(--destructive)",
};

/** Color for eras saved without one. */
export const DEFAULT_ERA_COLOR = "var(--muted-foreground)";
