/** The longest name of an entity, as CreateEntityDto has it. */
export const NAME_MAX = 100;

/**
 * A name that links can point at: one line, without the characters that
 * links are written with, and no longer than a name can be.
 */
export function safeName(name: string): string {
  const safe = name
    .replaceAll("[[", "(")
    .replaceAll("]]", ")")
    .replaceAll("|", "-")
    .replace(/\s+/g, " ")
    .trim();
  return [...safe].length > NAME_MAX || safe.length > NAME_MAX
    ? `${safe
        .slice(0, NAME_MAX - 1)
        .replace(/\p{Surrogate}$/u, "")
        .trimEnd()}…`
    : safe;
}

/** Names compared as links compare them: without case and extra spaces. */
export const nameKey = (name: string) =>
  name.trim().replace(/\s+/g, " ").toLowerCase().normalize("NFC");

/** The names that differ from `name` and from each other. */
export function otherNamesOf(name: string, names: readonly string[]): string[] {
  const seen = new Set([nameKey(name)]);
  return names.map(safeName).filter((other) => {
    const key = nameKey(other);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
