import type { EntityNameBound } from "@loreum/types";

/** How one end of a name's period reads: the event's name, or the date. */
export function boundLabel(bound: EntityNameBound): string {
  return (
    bound.eventName ??
    bound.date ??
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
