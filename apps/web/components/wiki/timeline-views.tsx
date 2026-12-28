"use client";

import { useEffect, useState } from "react";
import { CalendarDays, List } from "lucide-react";
import type { WikiOverview, WikiTimelineEvent } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { MonthView } from "@/components/timeline-chart/month-view";
import { chartValueAt } from "@/lib/maps/time";
import { eventPlacement } from "@/lib/timeline-chart/calendar";
import { SIGNIFICANCE_COLORS } from "@/lib/timeline-style";
import { wikiCalendar } from "@/lib/wiki-dates";
import { dayAt, monthsOf } from "@/lib/world-dates";

export type DatedWikiEvent = Pick<
  WikiTimelineEvent,
  | "id"
  | "name"
  | "date"
  | "dateValue"
  | "dateWritten"
  | "endDate"
  | "endDateValue"
  | "endDateWritten"
  | "significance"
>;

/**
 * The wiki's timeline as the list that the page renders, or by month in a
 * world whose calendar has months. An event in the month leads to its place
 * in the list, which has its text.
 */
export function TimelineViews({
  events,
  world,
  children,
}: {
  events: DatedWikiEvent[];
  world: Pick<WikiOverview, "calendar" | "publicUntilAt">;
  children: React.ReactNode;
}) {
  const [view, setView] = useState<"list" | "month">("list");
  // The event to show once the list is back.
  const [target, setTarget] = useState<string | null>(null);
  useEffect(() => {
    if (view !== "list" || target === null) return;
    document.getElementById(target)?.scrollIntoView();
  }, [view, target]);

  const calendar = wikiCalendar(world.calendar);
  if (!monthsOf(calendar)) return children;

  const items = events.flatMap((event) => {
    const placement = eventPlacement(event, calendar);
    return placement
      ? [
          {
            id: event.id,
            name: event.name,
            placement,
            color:
              SIGNIFICANCE_COLORS[
                event.significance as keyof typeof SIGNIFICANCE_COLORS
              ] ?? SIGNIFICANCE_COLORS.moderate,
          },
        ]
      : [];
  });
  if (items.length === 0) return children;

  const { publicUntilAt } = world;
  return (
    <>
      <div
        role="group"
        aria-label="Timeline view"
        className="my-6 flex w-fit rounded-lg border p-0.5"
      >
        <Button
          size="sm"
          variant={view === "list" ? "secondary" : "ghost"}
          aria-pressed={view === "list"}
          onClick={() => {
            setTarget(null);
            setView("list");
          }}
        >
          <List />
          List
        </Button>
        <Button
          size="sm"
          variant={view === "month" ? "secondary" : "ghost"}
          aria-pressed={view === "month"}
          onClick={() => setView("month")}
        >
          <CalendarDays />
          Month
        </Button>
      </div>
      {view === "month" ? (
        <div
          onClick={(click) => {
            const link = (click.target as HTMLElement).closest("a");
            const id = link?.getAttribute("href")?.slice(1);
            if (!id) return;
            setTarget(id);
            setView("list");
          }}
        >
          <MonthView
            items={items}
            calendar={calendar}
            last={
              publicUntilAt == null
                ? null
                : dayAt(chartValueAt(publicUntilAt, calendar.mode), calendar)
            }
            hrefOf={(id) => `#event-${id}`}
          />
        </div>
      ) : (
        children
      )}
    </>
  );
}
