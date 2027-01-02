import { Matches } from "class-validator";

/**
 * A color an author chooses for an entity type's icon, an era, or a tag: a
 * six-digit hex color such as "#3b82f6", the format the web app's color
 * picker reads and writes. All of them share this rule, in the REST API and
 * in MCP tools. Pages put the color in their styles, so nothing else may be
 * stored as one.
 */
export const TYPE_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

export const TYPE_COLOR_MESSAGE = "color must be a hex color such as #3b82f6";

/**
 * Validates a DTO property as a chosen color (see TYPE_COLOR_PATTERN).
 * Matches also refuses values that are not strings, so one message covers
 * every invalid value.
 */
export function IsTypeColor() {
  return Matches(TYPE_COLOR_PATTERN, { message: TYPE_COLOR_MESSAGE });
}
