"use client";

import { useMemo, useState } from "react";
import { Combobox } from "@loreum/ui/combobox";

/**
 * Picks a lore category by name, or types a new one. The API files the
 * article under the category with that name ignoring case, creating it when
 * none exists, so a new name only becomes a category once the article saves.
 * An empty value means no category.
 */
export function CategoryPicker({
  id,
  categories,
  value,
  onValueChange,
  className,
}: {
  /** The picker's id, so a label names it. */
  id?: string;
  /** Existing category names, in display order. */
  categories: string[];
  value: string;
  onValueChange: (name: string) => void;
  className?: string;
}) {
  const [typed, setTyped] = useState<string | null>(null);

  const options = useMemo(() => {
    const names = [...categories];
    const extra = [typed, value].filter(
      (name): name is string =>
        Boolean(name) &&
        !names.some((n) => n.toLowerCase() === name!.toLowerCase()),
    );
    return [
      ...names.map((name) => ({ value: name, label: name })),
      ...[...new Set(extra)].map((name) => ({
        value: name,
        label: name,
        sublabel: "new",
      })),
    ];
  }, [categories, typed, value]);

  return (
    <Combobox
      id={id}
      options={options}
      value={value}
      onValueChange={onValueChange}
      placeholder="No category"
      searchPlaceholder="Find or name a category..."
      emptyMessage="No categories yet."
      onCreate={(name) => {
        // The create row also shows with no search text; a category needs a name.
        if (!name) return;
        setTyped(name);
        onValueChange(name);
      }}
      createLabel="New category"
      className={className}
    />
  );
}
