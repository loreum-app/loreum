"use client";

import type { TimelineEvent } from "@loreum/types";
import { Combobox } from "@loreum/ui/combobox";

/**
 * A searchable list of the world's timeline events, each with its date.
 * Searching matches the event's name or date.
 */
export function EventPicker({
  id,
  events,
  value,
  onValueChange,
  className,
  placeholder = "Choose an event",
  clearLabel = "Clear event",
  kept,
}: {
  id?: string;
  events: TimelineEvent[];
  /** The chosen event's id, or "" for none. */
  value: string;
  onValueChange: (eventId: string) => void;
  className?: string;
  placeholder?: string;
  clearLabel?: string;
  /**
   * Names the chosen value when `events` doesn't have it: while they load, or
   * for an event that was deleted.
   */
  kept?: { label: string; date: string | null } | null;
}) {
  const options = events.map((e) => ({
    value: e.id,
    label: e.name,
    sublabel: e.date,
  }));
  if (kept && value && !events.some((e) => e.id === value)) {
    options.unshift({
      value,
      label: kept.label,
      sublabel: kept.date === kept.label ? "" : (kept.date ?? ""),
    });
  }
  return (
    <Combobox
      id={id}
      className={className}
      options={options}
      value={value}
      onValueChange={onValueChange}
      placeholder={placeholder}
      searchPlaceholder="Search events..."
      emptyMessage="No events found."
      clearLabel={clearLabel}
    />
  );
}
