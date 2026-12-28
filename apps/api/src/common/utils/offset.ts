/** How many rows of a list to skip, from a query parameter; 0 by default. */
export function offsetOf(value: string | undefined): number {
  return Math.max(Number.parseInt(value ?? "", 10) || 0, 0);
}
