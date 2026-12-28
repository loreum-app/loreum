"use client";

import { useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { CalendarIcon } from "lucide-react";
import type { CalendarDay } from "@loreum/references";
import { Button } from "@loreum/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@loreum/ui/popover";
import { pagesOfYear, pageWith, type MonthPage } from "@/lib/month-pages";
import { cn } from "@/lib/utils";
import {
  dateExample,
  dateReading,
  dateText,
  dayAt,
  monthsOf,
  placedDate,
  readDateText,
  writtenDate,
  type DateCalendar,
  type WorldDate,
} from "@/lib/world-dates";
import { MonthGrid, MonthNav } from "./month-grid";

const sameDate = (a: WorldDate | null, b: WorldDate | null) =>
  a?.value === b?.value && (a?.written ?? null) === (b?.written ?? null);

/**
 * A date typed in words, in a calendar with months: a day, a month, a season,
 * or a year. A button opens the month to choose from. A date that was a plain
 * number stays one until the author types or chooses another.
 */
export function WorldDateInput({
  id,
  value,
  calendar,
  onChange,
  onUnreadableChange,
  placeholder = "Type a date",
  openAt,
  className,
}: {
  id?: string;
  value: WorldDate | null;
  /** Must have months; see `monthsOf`. */
  calendar: DateCalendar;
  /**
   * Called as soon as the typed text reads as a date, and with null when it is
   * cleared. Text that isn't a date leaves the value as it was.
   */
  onChange: (date: WorldDate | null) => void;
  /** Says whether the field holds text that isn't a date, also on mount. */
  onUnreadableChange?: (unreadable: boolean) => void;
  placeholder?: string;
  /** Where the popup opens when there is no date yet. */
  openAt?: number | null;
  className?: string;
}) {
  const textFor = (date: WorldDate | null) =>
    date ? dateText(date, calendar) : "";
  const [text, setText] = useState(() => textFor(value));
  // Set when the author leaves the field, so that the hint doesn't appear
  // while a date is half typed.
  const [committed, setCommitted] = useState(false);
  const [open, setOpen] = useState(false);
  const hintId = useId();
  const chooser = useRef<HTMLDivElement>(null);

  // When the value changes from outside, show it, replacing any typing.
  const [shown, setShown] = useState(value);
  if (!sameDate(shown, value)) {
    setShown(value);
    setText(textFor(value));
    setCommitted(false);
  }

  // A renamed month shows by its new name, unless the author is typing or left
  // text that wasn't a date.
  const [editing, setEditing] = useState(false);
  const [shownIn, setShownIn] = useState(calendar);
  if (shownIn.months !== calendar.months || shownIn.mode !== calendar.mode) {
    setShownIn(calendar);
    const wasRead =
      value !== null &&
      (text === dateText(value, shownIn) ||
        sameDate(readDateText(text, shownIn), value));
    if (!editing && wasRead) setText(textFor(value));
  }

  /** The date the text gives; the text of the value gives the value itself. */
  const read = (typed: string) =>
    typed.trim() === textFor(value).trim()
      ? value
      : readDateText(typed, calendar);
  const unreadable = text.trim() !== "" && read(text) === null;
  const invalid = committed && unreadable;
  const reportUnreadable = useEffectEvent((next: boolean) =>
    onUnreadableChange?.(next),
  );
  useEffect(() => reportUnreadable(unreadable), [unreadable]);

  const report = (date: WorldDate | null) => {
    if (sameDate(date, value)) return;
    // The parent's new value is the one the field shows.
    setShown(date);
    onChange(date);
  };
  const type = (next: string) => {
    setText(next);
    setCommitted(false);
    if (next.trim() === "") report(null);
    else {
      const date = read(next);
      if (date) report(date);
    }
  };
  const commit = () => {
    const date = text.trim() === "" ? null : read(text);
    setText(date || text.trim() === "" ? textFor(date) : text);
    setCommitted(unreadable);
  };
  const choose = (date: WorldDate) => {
    setText(textFor(date));
    setCommitted(false);
    report(date);
    setOpen(false);
  };

  const hint = invalid
    ? `Type a date like ${dateExample(calendar)}`
    : calendar.mode === "custom" && value && !unreadable
      ? dateReading(value, calendar)
      : null;

  return (
    <>
      <div
        data-slot="date-picker"
        className={cn(
          "flex h-9 min-w-0 items-center rounded-md border border-input bg-transparent text-sm shadow-sm transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 has-[[aria-invalid=true]]:border-destructive has-[[aria-invalid=true]]:ring-destructive/20",
          className,
        )}
      >
        <input
          id={id}
          type="text"
          autoComplete="off"
          value={text}
          placeholder={placeholder}
          aria-invalid={invalid}
          aria-describedby={hint ? hintId : undefined}
          onChange={(event) => type(event.target.value)}
          onFocus={() => setEditing(true)}
          onBlur={() => {
            setEditing(false);
            commit();
          }}
          onKeyDown={(event) => {
            // Enter commits the date; it does not also submit the form.
            if (event.key === "Enter") {
              event.preventDefault();
              commit();
            }
          }}
          className="h-full w-full min-w-0 flex-1 bg-transparent pl-3 outline-none placeholder:text-muted-foreground"
        />
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger
            aria-label="Choose from a calendar"
            className="inline-flex h-full shrink-0 cursor-pointer items-center rounded-r-md px-2 text-muted-foreground hover:bg-accent hover:text-accent-foreground"
          >
            <CalendarIcon className="h-4 w-4" />
          </PopoverTrigger>
          {/* Focus starts on the date's day, for the arrow keys. */}
          <PopoverContent
            ref={chooser}
            initialFocus={() =>
              chooser.current?.querySelector<HTMLElement>(
                '[data-day][tabindex="0"]',
              ) ?? true
            }
            className="w-80 max-w-[calc(100vw-1.5rem)] p-3"
          >
            <DateChooser
              value={value}
              openAt={openAt ?? null}
              calendar={calendar}
              onChoose={choose}
            />
          </PopoverContent>
        </Popover>
      </div>
      {hint && (
        <p
          id={hintId}
          className={cn(
            "text-xs",
            invalid ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {hint}
        </p>
      )}
    </>
  );
}

function firstPage(value: number | null, calendar: DateCalendar): MonthPage {
  const months = monthsOf(calendar)!;
  const fallback = calendar.mode === "standard" ? new Date().getTime() : 1;
  const day = dayAt(value ?? fallback, calendar);
  return day ? pageWith(months, day) : pagesOfYear(months, 1)[0]!;
}

/** A month to choose a day from, or the month, a season, or the year itself. */
function DateChooser({
  value,
  openAt,
  calendar,
  onChoose,
}: {
  value: WorldDate | null;
  openAt: number | null;
  calendar: DateCalendar;
  onChoose: (date: WorldDate) => void;
}) {
  const months = monthsOf(calendar)!;
  const [page, setPage] = useState(() =>
    firstPage(value?.value ?? openAt, calendar),
  );
  const written = value && writtenDate(value, calendar);
  const selected: CalendarDay | null =
    written?.precision === "day" ? written : null;
  const { year } = page;
  const { part } = page.main;
  return (
    <div className="space-y-2">
      <MonthNav
        calendar={calendar}
        months={months}
        page={page}
        onPageChange={setPage}
      />
      <MonthGrid
        compact
        calendar={calendar}
        months={months}
        page={page}
        onPageChange={setPage}
        selected={selected}
        onPick={(day) =>
          onChoose(placedDate({ precision: "day", ...day }, calendar))
        }
      />
      <div className="flex flex-wrap gap-1.5 border-t pt-2">
        <Button
          type="button"
          size="xs"
          variant="outline"
          onClick={() =>
            onChoose(
              placedDate(
                { precision: "part", year, partId: part.id },
                calendar,
              ),
            )
          }
        >
          Only the month
        </Button>
        {months.seasons.map((season) => (
          <Button
            key={season.id}
            type="button"
            size="xs"
            variant="outline"
            onClick={() =>
              onChoose(
                placedDate(
                  { precision: "season", year, seasonId: season.id },
                  calendar,
                ),
              )
            }
          >
            Only {season.name}
          </Button>
        ))}
        <Button
          type="button"
          size="xs"
          variant="outline"
          onClick={() =>
            onChoose(placedDate({ precision: "year", year }, calendar))
          }
        >
          Only the year
        </Button>
      </div>
    </div>
  );
}
