import { Matches } from "class-validator";

/**
 * An entity type's icon color: a six-digit hex color such as "#3b82f6", the
 * format the web app's color picker reads and writes. Custom types and the
 * built-in types share this rule, in the REST API and in MCP tools.
 */
export const TYPE_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

export const TYPE_COLOR_MESSAGE = "color must be a hex color such as #3b82f6";

/**
 * Validates a DTO property as an entity type color (see TYPE_COLOR_PATTERN).
 * Matches also refuses values that are not strings, so one message covers
 * every invalid value.
 */
export function IsTypeColor() {
  return Matches(TYPE_COLOR_PATTERN, { message: TYPE_COLOR_MESSAGE });
}
