/** A copy of the record without some of its keys. */
export function omit<T extends object, K extends keyof T>(
  record: T,
  ...keys: K[]
): Omit<T, K> {
  const kept = { ...record };
  for (const key of keys) delete kept[key];
  return kept;
}
