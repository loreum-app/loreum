"use client";

import { useMemo, useState } from "react";
import { ChevronsLeft, ChevronsRight } from "lucide-react";
import { dayNumber, type CalendarDay } from "@loreum/references";
import { Button } from "@loreum/ui/button";
import { MonthGrid, MonthNav } from "@/components/calendar/month-grid";
import {
  monthEvents,
  openingPage,
  pageOfNextItem,
  type DaySlot,
  type MonthItem,
} from "@/lib/month-view";
import { formatPlacement } from "@/lib/timeline-chart/calendar";
import { cn } from "@/lib/utils";
import {
  monthsOf,
  placedDate,
  type DateCalendar,
  type WorldDate,
} from "@/lib/world-dates";

/** Events of one day shown before "more". */
const LANES = 3;

/**
 * The timeline as a calendar, one month at a time. An event that is known
 * only to its month, season, or year is listed above the days. On a phone the
 * days have dots, and the month's events are listed below.
 */
export function MonthView({
  items,
  calendar,
  openAt = null,
  last = null,
  onOpen,
  hrefOf,
  onAddOn,
}: {
  items: MonthItem[];
  /** Must have months; see `monthsOf`. */
  calendar: DateCalendar;
  /** Where to open when there are no events. */
  openAt?: number | null;
  /** The last day to show, for a story that readers see only up to there. */
  last?: CalendarDay | null;
  onOpen?: (id: string) => void;
  /** Where an event's name leads, for a page that only shows events. */
  hrefOf?: (id: string) => string;
  onAddOn?: (date: WorldDate) => void;
}) {
  const months = monthsOf(calendar)!;
  const [page, setPage] = useState(() => openingPage(items, openAt, calendar));
  const [expanded, setExpanded] = useState<number | null>(null);
  const { lanes, lists } = useMemo(
    () => monthEvents(items, page, calendar),
    [items, page, calendar],
  );
  const shownOnDays = [
    ...new Set(
      [...lanes.entries()]
        .sort(([a], [b]) => a - b)
        .flatMap(([, slots]) => slots.flatMap((slot) => slot?.item ?? [])),
    ),
  ];
  const earlier = pageOfNextItem(items, page, -1, calendar);
  const later = pageOfNextItem(items, page, 1, calendar);

  const item = (event: MonthItem, className: string, hidden = false) => {
    const props = {
      className: cn(
        "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
        className,
      ),
      title: `${event.name}, ${formatPlacement(event.placement, calendar)}`,
      ...(hidden && { "aria-hidden": true, tabIndex: -1 }),
    };
    if (hrefOf) {
      return (
        <a href={hrefOf(event.id)} {...props}>
          {event.name}
        </a>
      );
    }
    return onOpen ? (
      <button type="button" onClick={() => onOpen(event.id)} {...props}>
        {event.name}
      </button>
    ) : (
      <span {...props}>{event.name}</span>
    );
  };

  const bar = ({ item: event, isStart, isEnd }: DaySlot) => (
    <div
      className={cn(
        "relative z-10 flex h-5 items-center overflow-hidden bg-muted text-xs",
        isStart ? "rounded-l" : "-ml-1",
        isEnd ? "rounded-r" : "-mr-1",
      )}
      style={
        isStart ? { boxShadow: `inset 3px 0 0 ${event.color}` } : undefined
      }
    >
      {/* Read out and reached with Tab only where the event starts; its other
          days are named by the day's own note. */}
      {item(
        event,
        cn(
          "h-full min-w-0 flex-1 truncate px-1.5 text-left hover:underline",
          !isStart && "text-muted-foreground",
        ),
        !isStart,
      )}
    </div>
  );

  const renderDay = (day: CalendarDay) => {
    const number = dayNumber(months, day);
    const slots = lanes.get(number);
    if (!slots) return null;
    const all = expanded === number || slots.length <= LANES;
    const shown = all ? slots : slots.slice(0, LANES - 1);
    const rest = slots.slice(shown.length).filter(Boolean).length;
    return (
      <>
        <div aria-hidden className="flex flex-wrap gap-0.5 px-1 sm:hidden">
          {slots
            .slice(0, 6)
            .map(
              (slot, lane) =>
                slot && (
                  <span
                    key={lane}
                    className="size-1.5 rounded-full"
                    style={{ backgroundColor: slot.item.color }}
                  />
                ),
            )}
        </div>
        <div className="mt-0.5 hidden space-y-0.5 sm:block">
          {shown.map((slot, lane) =>
            slot ? (
              <div key={slot.item.id}>{bar(slot)}</div>
            ) : (
              <div key={lane} className="h-5" />
            ),
          )}
          {rest > 0 && (
            <button
              type="button"
              onClick={() => setExpanded(number)}
              className="relative z-10 rounded px-1.5 text-xs text-muted-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              {rest} more
            </button>
          )}
        </div>
      </>
    );
  };

  const eventList = (events: MonthItem[]) => (
    <ul className="space-y-1 text-sm">
      {events.map((event) => (
        <li key={event.id} className="flex items-baseline gap-2">
          <span
            aria-hidden
            className="size-2 shrink-0 self-center rounded-full"
            style={{ backgroundColor: event.color }}
          />
          <span className="min-w-0">
            {item(event, "text-left font-medium hover:underline")}{" "}
            <span className="font-mono text-xs text-muted-foreground">
              {formatPlacement(event.placement, calendar)}
            </span>
          </span>
        </li>
      ))}
    </ul>
  );

  return (
    <div className="space-y-4">
      <MonthNav
        calendar={calendar}
        months={months}
        page={page}
        onPageChange={setPage}
        last={last}
      >
        <span className="flex w-full gap-1.5 sm:ml-auto sm:w-auto">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!earlier}
            onClick={() => earlier && setPage(earlier)}
          >
            <ChevronsLeft />
            Earlier event
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!later}
            onClick={() => later && setPage(later)}
          >
            Later event
            <ChevronsRight />
          </Button>
        </span>
      </MonthNav>
      {lists.map(({ title, items: listed }) => (
        <section
          key={title}
          aria-label={title}
          className="space-y-1.5 rounded-md border border-dashed p-3"
        >
          <h2 className="eyebrow text-muted-foreground">{title}</h2>
          {eventList(listed)}
        </section>
      ))}
      <MonthGrid
        calendar={calendar}
        months={months}
        page={page}
        onPageChange={setPage}
        last={last}
        onPick={
          onAddOn &&
          ((day) => onAddOn(placedDate({ precision: "day", ...day }, calendar)))
        }
        dayAction={onAddOn ? "Add an event on" : undefined}
        dayNote={(day) => {
          const names = (lanes.get(dayNumber(months, day)) ?? []).flatMap(
            (slot) => slot?.item.name ?? [],
          );
          return names.length ? names.join(", ") : null;
        }}
        renderDay={renderDay}
      />
      {shownOnDays.length > 0 && (
        <section aria-label="Events this month" className="sm:hidden">
          {eventList(shownOnDays)}
        </section>
      )}
    </div>
  );
}
