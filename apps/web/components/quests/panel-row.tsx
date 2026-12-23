"use client";

import { Combobox } from "@loreum/ui/combobox";
import { Label } from "@loreum/ui/label";
import type { Choice } from "@/lib/quests/use-quest-choices";
import { cn } from "@/lib/utils";

/** One line of the panel: a label on the left and its value on the right. */
export function PanelRow({
  label,
  htmlFor,
  children,
  className,
}: {
  label: string;
  htmlFor?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex min-h-8 items-start justify-between gap-4 text-sm",
        className,
      )}
    >
      <Label
        htmlFor={htmlFor}
        className="min-h-8 shrink-0 font-normal text-muted-foreground"
      >
        {label}
      </Label>
      <div className="flex min-h-8 min-w-0 flex-col items-end justify-center text-right">
        {children}
      </div>
    </div>
  );
}

/**
 * Classes that show a Combobox as plain text at the end of a panel line. The
 * negative margin keeps the text at the line's edge, with its padding outside.
 */
export const inlinePickerClass =
  "-mr-2 h-8 w-auto max-w-[calc(100%+0.5rem)] border-transparent px-2 dark:bg-transparent [&>svg]:hidden";

/**
 * A panel line whose value is one record, picked from a list. `selected`
 * names the record while the list loads, or when the list doesn't offer it.
 */
export function PickerRow({
  id,
  label,
  icon,
  selected,
  choices,
  onChange,
  readOnly,
  noun,
  emptyMessage = `No ${noun} matches.`,
}: {
  id: string;
  label: string;
  icon?: React.ReactNode;
  selected: { id: string; name: string } | null;
  choices: Choice[];
  /** Receives the record's id, or null when it was cleared. */
  onChange: (id: string | null) => void;
  readOnly: boolean;
  /** Such as "place", for the search and clear text. */
  noun: string;
  /** Shown when the list has nothing to offer. */
  emptyMessage?: string;
}) {
  if (readOnly && !selected) return null;
  const listed = choices.some((choice) => choice.value === selected?.id);
  return (
    <PanelRow label={label} htmlFor={readOnly ? undefined : id}>
      <span className="flex max-w-full items-center gap-1.5">
        {selected && icon}
        {readOnly ? (
          <span className="truncate">{selected?.name}</span>
        ) : (
          <Combobox
            id={id}
            options={
              selected && !listed
                ? [{ value: selected.id, label: selected.name }, ...choices]
                : choices
            }
            value={selected?.id ?? ""}
            onValueChange={(value) => onChange(value || null)}
            placeholder="Add"
            searchPlaceholder={`Search for a ${noun}...`}
            emptyMessage={emptyMessage}
            clearLabel={`Clear ${noun}`}
            className={inlinePickerClass}
          />
        )}
      </span>
    </PanelRow>
  );
}
