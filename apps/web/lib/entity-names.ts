import type { EntityNameBound } from "@loreum/types";
import { exactDateText } from "./timeline-dates";

/** How one end of a name's period reads: the event's name, or the date. */
export function boundLabel(bound: EntityNameBound): string {
  return (
    bound.eventName ??
    (bound.date && exactDateText(bound.date, bound.dateWritten)) ??
    (bound.dateValue !== null ? String(bound.dateValue) : "")
  );
}

/**
 * The period an other name holds for, as a phrase: "from X to Y", "from X",
 * or "until Y". Null when the name has no period.
 */
export function namePeriod(name: {
  start: EntityNameBound | null;
  end: EntityNameBound | null;
}): string | null {
  const from = name.start ? boundLabel(name.start) : null;
  const to = name.end ? boundLabel(name.end) : null;
  if (from && to) return `from ${from} to ${to}`;
  if (from) return `from ${from}`;
  if (to) return `until ${to}`;
  return null;
}

/**
 * An other name as a list shows it. Public wiki data has no `secret` flag,
 * because the wiki never receives secret names.
 */
export interface ListedName {
  name: string;
  secret?: boolean;
}

/**
 * One entry of an alphabetical list of entities: an entity under its main
 * name, or under one of its other names, which leads to the same entity.
 */
export type NameEntry<T> =
  | { kind: "main"; key: string; name: string; entity: T }
  | {
      kind: "other";
      key: string;
      name: string;
      secret: boolean;
      entity: T;
    };

/**
 * Each entity under its main name and under each of its other names, sorted
 * by name. Where an other name equals another entity's main name, the main
 * name comes first.
 */
export function nameEntries<
  T extends { id: string; name: string; names?: readonly ListedName[] },
>(entities: readonly T[]): NameEntry<T>[] {
  const entries: NameEntry<T>[] = [];
  for (const entity of entities) {
    entries.push({ kind: "main", key: entity.id, name: entity.name, entity });
    (entity.names ?? []).forEach((other, index) => {
      entries.push({
        kind: "other",
        key: `${entity.id}:${index}`,
        name: other.name,
        secret: other.secret === true,
        entity,
      });
    });
  }
  return entries.sort(
    (a, b) =>
      a.name.localeCompare(b.name) ||
      (a.kind === b.kind ? 0 : a.kind === "main" ? -1 : 1),
  );
}
