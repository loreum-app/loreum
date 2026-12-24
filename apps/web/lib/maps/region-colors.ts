import type { MapRegionColor } from "@loreum/types";

/**
 * How each region color looks on the map and in its picker. Every one has at
 * least 3:1 contrast against both the light and the dark theme's background,
 * so an outline reads the same in either.
 */
export const REGION_COLOR_VALUES: Record<MapRegionColor, string> = {
  red: "#d14343",
  orange: "#cc6a1a",
  yellow: "#a8850f",
  green: "#3c9650",
  teal: "#1f9088",
  blue: "#3d7fd6",
  purple: "#8f63cf",
  pink: "#cf4f8e",
  brown: "#96694a",
  gray: "#808080",
};

export const REGION_COLOR_LABELS: Record<MapRegionColor, string> = {
  red: "Red",
  orange: "Orange",
  yellow: "Yellow",
  green: "Green",
  teal: "Teal",
  blue: "Blue",
  purple: "Purple",
  pink: "Pink",
  brown: "Brown",
  gray: "Gray",
};
