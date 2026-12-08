import type { EntityType, GalaxyEntity } from "@loreum/types";
import type { SceneTheme } from "@/lib/themes/scene";

export type NodeShape =
  "circle" | "hex" | "square" | "diamond" | "seal" | "star" | "shield";

// The prototype gives Loreum, Flat, and Console the same shapes per type.
const GEOMETRIC: Record<EntityType, NodeShape> = {
  CHARACTER: "circle",
  LOCATION: "hex",
  ORGANIZATION: "square",
  ITEM: "diamond",
};

const SHAPES: Record<
  SceneTheme["nodeArtwork"],
  Record<EntityType, NodeShape>
> = {
  standard: GEOMETRIC,
  flat: GEOMETRIC,
  console: GEOMETRIC,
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

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

/**
 * A custom type keeps its owner-chosen color in every theme, since the theme
 * has no color for it. Built-in types, and custom types without a valid
 * #rrggbb color, use the theme's color so the map matches the theme; a
 * built-in type's workspace appearance color does not apply here.
 */
export function nodeColor(
  scene: SceneTheme,
  entity: Pick<GalaxyEntity, "type" | "itemType">,
): string {
  const custom = entity.itemType?.color;
  return custom && HEX_COLOR.test(custom)
    ? custom
    : scene.typeColors[entity.type];
}

// Created on first use: Firefox before 125 has no Intl.Segmenter, and building
// it at module scope would make this module throw on load there.
let graphemes: Intl.Segmenter | null | undefined;

function firstGrapheme(text: string): string | undefined {
  if (graphemes === undefined) {
    graphemes =
      typeof Intl.Segmenter === "function"
        ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
        : null;
  }
  if (!graphemes) return Array.from(text)[0];
  const first = graphemes.segment(text)[Symbol.iterator]().next();
  return first.done ? undefined : first.value.segment;
}

/**
 * The upper-cased first grapheme of a name, skipping a leading "The " so
 * "The Force" reads as F. Graphemes keep accented letters, combined emoji, and
 * flags whole; without Intl.Segmenter it takes the first code point instead.
 * A name that starts with punctuation uses that punctuation, as the prototype
 * did. Returns "" for a blank name.
 */
export function initialOf(name: string): string {
  const trimmed = name.trim().replace(/^The\s+(?=\S)/, "");
  return firstGrapheme(trimmed)?.toUpperCase() ?? "";
}
