/** One label/value fact in a lore article's infobox. */
export interface InfoboxFact {
  label: string;
  value: string;
}

/** Stored infobox JSON as a list of facts; malformed items are dropped. */
export function infoboxOf(value: unknown): InfoboxFact[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item: unknown) => {
    if (!item || typeof item !== "object") return [];
    const { label, value: text } = item as Record<string, unknown>;
    return typeof label === "string" && typeof text === "string"
      ? [{ label, value: text }]
      : [];
  });
}
