import { fireEvent, screen, within } from "@testing-library/react";

/*
 * Test actions for the relationship label fields, which are comboboxes: a
 * trigger named by its label ("Label" or "Other side's label") that opens a
 * popup of suggestions with a search box and a "Use" row for typed text.
 */

export function labelField(name: string): HTMLElement {
  return screen.getByRole("button", { name });
}

/** The text the label field shows, or "" when it shows its placeholder. */
export function labelValue(name: string): string {
  const field = labelField(name);
  return field.hasAttribute("data-placeholder")
    ? ""
    : (field.textContent ?? "");
}

function search(popup: ReturnType<typeof within>, text: string) {
  fireEvent.change(
    popup.getByRole("textbox", { name: "Search or type a label..." }),
    { target: { value: text } },
  );
}

/** Opens the field and returns its popup, the dialog with the search box. */
function openLabelField(name: string) {
  fireEvent.click(labelField(name));
  const popup = screen.getAllByRole("dialog").find((dialog) =>
    within(dialog).queryByRole("textbox", {
      name: "Search or type a label...",
    }),
  );
  if (!popup) throw new Error(`The ${name} field did not open.`);
  return within(popup);
}

/**
 * Opens the field, searches for the suggestion (the search box opens with
 * the field's current text, which may hide it), and picks it.
 */
export function pickLabel(name: string, word: string): void {
  const popup = openLabelField(name);
  search(popup, word);
  fireEvent.click(popup.getByRole("button", { name: word }));
}

/** Opens the field, types the text into its search box, and uses it. */
export function typeLabel(name: string, text: string): void {
  const popup = openLabelField(name);
  search(popup, text);
  fireEvent.click(popup.getByRole("button", { name: `Use “${text}”` }));
}

/** Opens the field and types the text into its search box without using it. */
export function searchLabel(name: string, text: string): void {
  search(openLabelField(name), text);
}

/** Opens the field, types the text into its search box, and presses Enter. */
export function enterLabel(name: string, text: string): void {
  const popup = openLabelField(name);
  search(popup, text);
  fireEvent.keyDown(
    popup.getByRole("textbox", { name: "Search or type a label..." }),
    { key: "Enter" },
  );
}
