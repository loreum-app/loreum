/** What one press of Escape does on the chart. */
export type EscapeAction = "cancel-drag" | "close-card" | "exit-full-window";

/**
 * Escape undoes the innermost thing first: a drag in progress, then the open
 * event card, then full window. Returns null when there is nothing to undo,
 * so the key is left to the page.
 */
export function escapeAction(state: {
  dragging: boolean;
  cardOpen: boolean;
  fullWindow: boolean;
}): EscapeAction | null {
  if (state.dragging) return "cancel-drag";
  if (state.cardOpen) return "close-card";
  if (state.fullWindow) return "exit-full-window";
  return null;
}
