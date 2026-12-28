"use client";

import { useState } from "react";
import { yearLayout } from "@loreum/references";
import { Label } from "@loreum/ui/label";
import { MonthGrid, MonthNav } from "@/components/calendar/month-grid";
import { WorldDateInput } from "@/components/calendar/world-date-input";
import { SignalPanel } from "@/components/signal-panel";
import { pageInYear, pagesOfYear, pageWith } from "@/lib/month-pages";
import {
  dateAt,
  monthsOf,
  placedDate,
  writtenDate,
  type DateCalendar,
  type WorldDate,
} from "@/lib/world-dates";

/** A month of the calendar as it is now, and a date to try. */
export function CalendarPreview({
  calendar,
  year,
}: {
  calendar: DateCalendar;
  /** The year to open at. */
  year: number;
}) {
  const months = monthsOf(calendar)!;
  const [shown, setShown] = useState(() => pagesOfYear(months, year)[0]!);
  // The same month, as the calendar has it after the last change.
  const page = pageInYear(months, shown, shown.year);
  const [sample, setSample] = useState<WorldDate | null>(() => {
    const { part, days } = pagesOfYear(months, year)[0]!.main;
    const day = Math.min(14, days);
    return placedDate(
      { precision: "day", year, partId: part.id, day },
      calendar,
    );
  });
  // A sample in a month that has just been removed falls back to its year.
  const kept = sample && writtenDate(sample, calendar);
  const value =
    sample &&
    (kept
      ? placedDate(kept, calendar)
      : dateAt(sample.value, "year", calendar));
  const selected = kept?.precision === "day" ? kept : null;
  const { days } = yearLayout(months, page.year);
  return (
    <SignalPanel label="How it looks" meta={`Year ${page.year}: ${days} days`}>
      <div className="space-y-4 p-4">
        <div className="space-y-1">
          <Label htmlFor="calendar-sample" className="text-xs">
            Try a date
          </Label>
          <WorldDateInput
            id="calendar-sample"
            value={value}
            calendar={calendar}
            onChange={(date) => {
              setSample(date);
              const written = date && writtenDate(date, calendar);
              if (written?.precision === "day") {
                setShown(pageWith(months, written));
              }
            }}
            className="h-9 w-full"
          />
        </div>
        <MonthNav
          calendar={calendar}
          months={months}
          page={page}
          onPageChange={setShown}
        />
        <MonthGrid
          compact
          showMoons
          calendar={calendar}
          months={months}
          page={page}
          onPageChange={setShown}
          selected={selected}
          onPick={(day) =>
            setSample(placedDate({ precision: "day", ...day }, calendar))
          }
        />
      </div>
    </SignalPanel>
  );
}
