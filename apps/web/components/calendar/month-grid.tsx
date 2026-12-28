"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import {
  dayFromNumber,
  dayNumber,
  isCalendarYear,
  writtenText,
  type CalendarDay,
  type WorldCalendar,
} from "@loreum/references";
import { Button } from "@loreum/ui/button";
import { Input } from "@loreum/ui/input";
import { MoonIcon } from "./moon-icon";
import {
  blocksOf,
  columnsOf,
  daysOfBlock,
  pageBeside,
  pageInYear,
  pageWith,
  pagesOfYear,
  rowsOf,
  type MonthPage,
  type PageBlock,
} from "@/lib/month-pages";
import { cn } from "@/lib/utils";
import {
  dateLabel,
  moonPhaseText,
  moonsOn,
  placedDate,
  weekdayName,
  type DateCalendar,
} from "@/lib/world-dates";

export const dayKey = (day: CalendarDay) =>
  writtenText({ precision: "day", ...day });

const sameDay = (a: CalendarDay | null | undefined, b: CalendarDay) =>
  !!a && a.year === b.year && a.partId === b.partId && a.day === b.day;

const PRINCIPAL = new Set(["new", "first quarter", "full", "last quarter"]);

function dayLabel(day: CalendarDay, calendar: DateCalendar): string {
  return dateLabel(
    placedDate({ precision: "day", ...day }, calendar),
    calendar,
  );
}

/** A page's months and year in words: "Frostfall 1182 AR, days 101 to 200". */
export function pageLabel(page: MonthPage, calendar: DateCalendar): string {
  const { part, from, to, days } = page.main;
  const month = dateLabel(
    placedDate(
      { precision: "part", year: page.year, partId: part.id },
      calendar,
    ),
    calendar,
  );
  return to - from + 1 === days ? month : `${month}, days ${from} to ${to}`;
}

export interface MonthGridProps {
  calendar: DateCalendar;
  months: WorldCalendar;
  page: MonthPage;
  onPageChange: (page: MonthPage) => void;
  selected?: CalendarDay | null;
  /** Makes days buttons. `dayAction` completes their name: "Add an event on". */
  onPick?: (day: CalendarDay) => void;
  dayAction?: string;
  /** Said after the day's name, such as "2 events". */
  dayNote?: (day: CalendarDay) => string | null;
  renderDay?: (day: CalendarDay) => React.ReactNode;
  /** The last day that can be shown, for a story that stops there. */
  last?: CalendarDay | null;
  /** Small cells, for a popup. */
  compact?: boolean;
  /** Marks the days of full and new moons; without `compact` they always are. */
  showMoons?: boolean;
}

/**
 * Weekday names short enough for a narrow column: their first two or three
 * letters, or their place in the week when those would read the same.
 */
function shortWeekdays(names: readonly string[]): string[] {
  for (const length of [2, 3]) {
    const short = names.map((name) =>
      Array.from(name).slice(0, length).join(""),
    );
    if (new Set(short).size === names.length) return short;
  }
  return names.map((_, index) => String(index + 1));
}

/**
 * One month of a world's calendar, with its weekdays as columns, or in rows
 * of ten days without a week. Days outside months are rows of their own.
 * Arrow keys move between days, and Page Up and Page Down between months.
 */
export function MonthGrid({
  calendar,
  months,
  page,
  onPageChange,
  selected,
  onPick,
  dayAction,
  dayNote,
  renderDay,
  last,
  compact = false,
  showMoons = !compact,
}: MonthGridProps) {
  const gridRef = useRef<HTMLDivElement>(null);
  const [focused, setFocused] = useState<CalendarDay | null>(null);
  // Set by the arrow keys: the day to focus once its page is shown.
  const moveFocus = useRef(false);

  const beyond = (day: CalendarDay) =>
    !!last && dayNumber(months, day) > dayNumber(months, last);
  const shown = (day: CalendarDay | null | undefined) =>
    !!day &&
    day.year === page.year &&
    blocksOf(page).some(
      ({ part, from, to }) =>
        part.id === day.partId && from <= day.day && day.day <= to,
    );
  // The one day that Tab reaches.
  const current = shown(focused)
    ? focused!
    : shown(selected)
      ? selected!
      : daysOfBlock(page.year, page.main)[0]!;
  const currentKey = dayKey(current);

  useEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    gridRef.current
      ?.querySelector<HTMLElement>(`[data-day="${currentKey}"]`)
      ?.focus();
  }, [currentKey]);

  const goTo = (day: CalendarDay) => {
    if (!isCalendarYear(day.year) || beyond(day)) return;
    moveFocus.current = true;
    setFocused(day);
    if (!shown(day)) onPageChange(pageWith(months, day));
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (!(event.target as HTMLElement).hasAttribute("data-day")) return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const block = blocksOf(page).find(
      ({ part }) => part.id === current.partId,
    )!;
    const row =
      block.part.kind === "month" || block === page.main
        ? columnsOf(months, block)
        : 1;
    const step: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -row,
      ArrowDown: row,
    };
    const by = step[event.key];
    if (by !== undefined) {
      event.preventDefault();
      goTo(dayFromNumber(months, dayNumber(months, current) + by));
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      const days = daysOfBlock(page.year, page.main);
      goTo(event.key === "Home" ? days[0]! : days.at(-1)!);
    } else if (event.key === "PageUp" || event.key === "PageDown") {
      event.preventDefault();
      const beside = pageBeside(months, page, event.key === "PageUp" ? -1 : 1);
      if (!beside) return;
      const { part, from, to } = beside.main;
      const day = Math.min(Math.max(current.day, from), to);
      goTo({ year: beside.year, partId: part.id, day });
    }
  };

  const cell = (day: CalendarDay, wide = false) => {
    const key = dayKey(day);
    const moons = moonsOn(day, months).filter(({ on }) =>
      PRINCIPAL.has(on.phase),
    );
    const isSelected = sameDay(selected, day);
    const name = [
      `${dayAction ? `${dayAction} ` : ""}${dayLabel(day, calendar)}`,
      weekdayName(day, months),
      ...moons.map(
        ({ moon, on }) => `${moon.name}: ${moonPhaseText(on.phase)}`,
      ),
      dayNote?.(day),
    ]
      .filter(Boolean)
      .join(", ");
    const number = (
      <>
        {wide ? dayLabel(day, calendar) : day.day}
        {showMoons &&
          moons.map(({ moon, on }) => (
            <span
              key={moon.id}
              title={`${moon.name}: ${moonPhaseText(on.phase)}`}
            >
              <MoonIcon
                cycle={on.cycle}
                color={moon.color}
                className="size-3"
              />
            </span>
          ))}
      </>
    );
    const beyondLast = beyond(day);
    return (
      <div
        key={key}
        role="gridcell"
        aria-selected={onPick ? isSelected : undefined}
        className={cn(
          "relative min-w-0",
          compact
            ? "flex justify-center"
            : "min-h-16 border-t border-l p-1 sm:min-h-24",
          !compact && onPick && "hover:bg-muted/40",
          beyondLast && "opacity-40",
        )}
      >
        <button
          type="button"
          data-day={key}
          aria-label={name}
          // Without an action the day still takes focus, to be read out.
          aria-disabled={!onPick || beyondLast || undefined}
          tabIndex={key === currentKey ? 0 : -1}
          onFocus={() => setFocused(day)}
          onClick={() => {
            if (onPick && !beyondLast) onPick(day);
          }}
          className={cn(
            "flex items-center gap-1 rounded-md text-xs tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring",
            compact
              ? cn(
                  "h-8 justify-center",
                  wide ? "w-full px-2" : "w-full min-w-7",
                )
              : "min-h-5 px-1",
            onPick && !beyondLast
              ? "cursor-pointer hover:bg-accent"
              : "cursor-default",
            // The whole cell adds an event; its events lie above it.
            !compact && onPick && "after:absolute after:inset-0",
            isSelected && "bg-primary text-primary-foreground hover:bg-primary",
          )}
        >
          {number}
        </button>
        {renderDay && !beyondLast && renderDay(day)}
      </div>
    );
  };

  const outside = (block: PageBlock) =>
    daysOfBlock(page.year, block).map((day) => (
      <div key={dayKey(day)} role="row" className={cn(!compact && "border-r")}>
        {cell(day, true)}
      </div>
    ));

  const columns = columnsOf(months, page.main);
  const template = {
    gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
  };
  const weekdays =
    months.week && page.main.part.inWeek ? months.week.days : null;
  const short = shortWeekdays(weekdays ?? []);
  return (
    <div className={cn(columns > 10 && "overflow-x-auto")}>
      <div
        ref={gridRef}
        role="grid"
        aria-label={pageLabel(page, calendar)}
        onKeyDown={onKeyDown}
        className={cn(
          columns > 10 && (compact ? "min-w-[36rem]" : "min-w-[60rem]"),
          !compact && "border-b",
        )}
      >
        {page.before.map(outside)}
        {weekdays && (
          <div role="row" className="grid" style={template}>
            {weekdays.map((name, index) => (
              <div
                key={index}
                role="columnheader"
                aria-label={name}
                title={name}
                className="truncate px-1 py-1.5 text-center text-[11px] text-muted-foreground"
              >
                <span className="sm:hidden">{short[index]}</span>
                <span className="hidden sm:inline">
                  {compact ? short[index] : name}
                </span>
              </div>
            ))}
          </div>
        )}
        {rowsOf(months, page.year, page.main).map((row, index) => (
          <div
            key={index}
            role="row"
            className={cn("grid", !compact && "border-r")}
            style={template}
          >
            {row.map((day, column) =>
              day ? (
                cell(day)
              ) : (
                <div
                  key={column}
                  role="gridcell"
                  className={cn(!compact && "border-t border-l bg-muted/30")}
                />
              ),
            )}
          </div>
        ))}
        {page.after.map(outside)}
      </div>
    </div>
  );
}

/** The month and the year on show, with buttons to the months beside it. */
export function MonthNav({
  calendar,
  months,
  page,
  onPageChange,
  last,
  children,
}: {
  calendar: DateCalendar;
  months: WorldCalendar;
  page: MonthPage;
  onPageChange: (page: MonthPage) => void;
  last?: CalendarDay | null;
  children?: React.ReactNode;
}) {
  const [yearText, setYearText] = useState(String(page.year));
  const [shownYear, setShownYear] = useState(page.year);
  if (shownYear !== page.year) {
    setShownYear(page.year);
    if (Number(yearText) !== page.year) setYearText(String(page.year));
  }
  const allowed = (next: MonthPage | null): next is MonthPage => {
    if (!next) return false;
    const first = daysOfBlock(next.year, blocksOf(next)[0]!)[0]!;
    return !last || dayNumber(months, first) <= dayNumber(months, last);
  };
  const show = (next: MonthPage | null) => {
    if (allowed(next)) onPageChange(next);
    else if (last && next) onPageChange(pageWith(months, last));
  };
  const earlier = pageBeside(months, page, -1);
  const later = pageBeside(months, page, 1);
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label="Previous month"
        disabled={!earlier}
        onClick={() => show(earlier)}
      >
        <ChevronLeft />
      </Button>
      <select
        aria-label="Month"
        value={page.index}
        onChange={(event) =>
          show(pagesOfYear(months, page.year)[Number(event.target.value)]!)
        }
        className="h-8 max-w-40 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm"
      >
        {pagesOfYear(months, page.year).map((other) => {
          const { part, from, to, days } = other.main;
          return (
            <option
              key={other.index}
              value={other.index}
              disabled={!allowed(other)}
            >
              {part.name}
              {to - from + 1 < days && ` ${from} to ${to}`}
            </option>
          );
        })}
      </select>
      <Input
        aria-label="Year"
        type="number"
        step={1}
        value={yearText}
        onChange={(event) => {
          setYearText(event.target.value);
          const year = Number(event.target.value);
          if (event.target.value.trim() !== "" && isCalendarYear(year)) {
            show(pageInYear(months, page, year));
          }
        }}
        onBlur={() => setYearText(String(page.year))}
        className="h-8 w-24 font-mono text-sm"
      />
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label="Next month"
        disabled={!allowed(later)}
        onClick={() => show(later)}
      >
        <ChevronRight />
      </Button>
      {children}
      <span role="status" className="sr-only">
        {pageLabel(page, calendar)}
      </span>
    </div>
  );
}
