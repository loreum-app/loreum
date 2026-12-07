import type { EntityType, GalaxyEntity } from "@loreum/types";
import type { SceneTheme } from "@/lib/themes/scene";

export type NodeShape =
  "circle" | "hex" | "square" | "diamond" | "seal" | "star" | "shield";

const SHAPES: Record<
  SceneTheme["nodeArtwork"],
  Record<EntityType, NodeShape>
> = {
  standard: {
    CHARACTER: "circle",
    LOCATION: "hex",
    ORGANIZATION: "square",
    ITEM: "diamond",
  },
  heraldic: {
    CHARACTER: "seal",
    LOCATION: "star",
    ORGANIZATION: "shield",
    ITEM: "diamond",
  },
};

/** The node outline for a type; every artwork set gives each type its own shape. */
export function nodeShape(
  artwork: SceneTheme["nodeArtwork"],
  type: EntityType,
): NodeShape {
  return SHAPES[artwork][type];
}

/**
 * A custom type keeps its owner-chosen color in every theme, since the theme
 * has no color for it. Built-in types, and custom types without a color, use
 * the theme's color so the map matches the theme; a built-in type's workspace
 * appearance color does not apply here.
 */
export function nodeColor(
  scene: SceneTheme,
  entity: Pick<GalaxyEntity, "type" | "itemType">,
): string {
  return entity.itemType?.color ?? scene.typeColors[entity.type];
}

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/**
 * The upper-cased first grapheme of a name, skipping a leading "The " so
 * "The Force" reads as F. Graphemes keep accented letters, combined emoji, and
 * flags whole. Returns "" for a blank name.
 */
export function initialOf(name: string): string {
  const trimmed = name.trim().replace(/^The\s+(?=\S)/, "");
  const first = graphemes.segment(trimmed)[Symbol.iterator]().next();
  return first.done ? "" : first.value.segment.toUpperCase();
}
