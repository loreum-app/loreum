"use client";

import { useEffect, useState } from "react";
import {
  VIEW_AS_HEADER,
  type TimelineEvent,
  VIEW_AS_AT_HEADER,
} from "@loreum/types";
import { EventPicker } from "@/components/workspace/event-picker";
import { api } from "@/lib/api";
import { confirmNavigation } from "@/lib/unsaved-changes";
import { viewAsAtEventId, viewWorldAt } from "@/lib/view-as";

/**
 * "at [event]" in the View as bar: the point in the story whose knowledge the
 * player has, or the players' present.
 */
export function ViewAsPoint({ projectSlug }: { projectSlug: string }) {
  const [events, setEvents] = useState<TimelineEvent[] | null>(null);
  const [failed, setFailed] = useState(false);
  const chosen = viewAsAtEventId(projectSlug) ?? "";

  useEffect(() => {
    let current = true;
    // Asked for as the author, who may pick an event the player can't see.
    api<TimelineEvent[]>(`/projects/${projectSlug}/timeline`, {
      headers: { [VIEW_AS_HEADER]: "", [VIEW_AS_AT_HEADER]: "" },
    }).then(
      (loaded) => current && setEvents(loaded),
      () => current && setFailed(true),
    );
    return () => {
      current = false;
    };
  }, [projectSlug]);

  return (
    <span className="flex min-w-0 items-center gap-2">
      <label htmlFor="view-as-at" className="shrink-0">
        <span className="sr-only">View the world at</span>
        <span aria-hidden>at</span>
      </label>
      <EventPicker
        id="view-as-at"
        className="w-48 bg-background"
        events={events ?? []}
        value={chosen}
        placeholder="the players' present"
        clearLabel="The players' present"
        kept={{
          label: failed
            ? "Couldn't load the events"
            : events
              ? "A deleted event"
              : "Loading...",
          date: null,
        }}
        onValueChange={(eventId) => {
          if (eventId === chosen) return;
          confirmNavigation(() => viewWorldAt(projectSlug, eventId || null));
        }}
      />
    </span>
  );
}
