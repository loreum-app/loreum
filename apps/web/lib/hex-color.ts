/**
 * A color an author chose, for use in a style, or null when it isn't a
 * six-digit hex color. The API refuses anything else now, but older data can
 * hold other text, and text in a server-rendered style can add declarations
 * of its own.
 */
export function hexColor(stored: string | null | undefined): string | null {
  return stored && /^#[0-9a-f]{6}$/i.test(stored) ? stored : null;
}
