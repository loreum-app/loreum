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
}: {
  id?: string;
  events: TimelineEvent[];
  /** The chosen event's id, or "" for none. */
  value: string;
  onValueChange: (eventId: string) => void;
  className?: string;
}) {
  return (
    <Combobox
      id={id}
      className={className}
      options={events.map((e) => ({
        value: e.id,
        label: e.name,
        sublabel: e.date,
      }))}
      value={value}
      onValueChange={onValueChange}
      placeholder="Choose an event"
      searchPlaceholder="Search events..."
      emptyMessage="No events found."
      clearLabel="Clear event"
    />
  );
}
