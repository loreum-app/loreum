import type { Entity } from "@loreum/types";

/**
 * Whether a record is a character: a Character, or a record whose type the
 * world marks as characters, such as droids.
 */
export const isCharacter = (entity: Entity): boolean =>
  entity.type === "CHARACTER" ||
  entity.item?.itemType?.actsAsCharacter === true;

/** What tells a record apart from a Character in a list of people. */
export function peopleTypeName(entity: Entity): string | undefined {
  if (entity.type === "CHARACTER") return undefined;
  return entity.type === "ORGANIZATION"
    ? "Organizations"
    : entity.item?.itemType?.name;
}

/** Characters first, then the other types by name, each in its own order. */
export function charactersFirst(entities: readonly Entity[]): Entity[] {
  return [...entities].sort((a, b) =>
    (peopleTypeName(a) ?? "").localeCompare(peopleTypeName(b) ?? ""),
  );
}
