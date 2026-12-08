"use client";

import { Combobox } from "@loreum/ui/combobox";
import type { FieldOption } from "@/lib/entity-options";

/**
 * A picker for a built-in field that stores free text, such as a character's
 * role. It offers the suggested options and also accepts any typed value, so
 * a value written by MCP, the API, or an older version (e.g. "Mentor") shows
 * as itself and stays selected until the user changes it.
 */
export function SuggestedValuePicker({
  id,
  label,
  options,
  value,
  onValueChange,
  placeholder,
  searchPlaceholder,
  maxLength,
  typeAhead = false,
  describedBy,
}: {
  id?: string;
  /** The field's name, e.g. "Role"; used in the search and clear text. */
  label: string;
  options: FieldOption[];
  /** The stored value, or "" when unset. */
  value: string;
  /** Called with the value to store, or "" when cleared. */
  onValueChange: (value: string) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  /** The longest value the field stores. */
  maxLength?: number;
  /**
   * Opens the search with the current value so it can be corrected, and
   * Enter uses the typed text.
   */
  typeAhead?: boolean;
  /** The id of a hint that describes the field. */
  describedBy?: string;
}) {
  const listed = options.some((o) => o.value === value);
  const shown =
    value && !listed ? [...options, { value, label: value }] : options;
  const noun = label.toLowerCase();

  // Typing a suggestion's label, in any case, stores that suggestion's value.
  const useTyped = (typed: string) => {
    const match = options.find(
      (o) => o.label.toLowerCase() === typed.toLowerCase(),
    );
    onValueChange(match ? match.value : typed);
  };

  return (
    <Combobox
      id={id}
      options={shown}
      value={value}
      onValueChange={onValueChange}
      placeholder={placeholder ?? `Choose or type a ${noun}`}
      searchPlaceholder={searchPlaceholder ?? `Search or type a ${noun}...`}
      emptyMessage="No suggestions match."
      clearLabel={`Clear ${noun}`}
      onCreate={useTyped}
      createLabel="Use"
      createNeedsQuery
      createOnEnter={typeAhead}
      searchFromValue={typeAhead}
      maxLength={maxLength}
      aria-describedby={describedBy}
    />
  );
}
