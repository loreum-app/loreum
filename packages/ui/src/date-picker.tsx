"use client";

import * as React from "react";
import { CalendarIcon } from "lucide-react";
import { cn } from "./lib/utils";
import { formatTypedDate, parseTypedDate } from "./lib/typed-date";
import { Calendar } from "./calendar";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";

interface DatePickerProps {
  /** The text input's id, so a `<label htmlFor>` can name it. */
  id?: string;
  value?: Date;
  /**
   * Called with the new day when a typed date is committed (on blur or Enter)
   * or one is picked from the calendar, and with undefined when the text is
   * cleared. Text that is not a date leaves the value as it was.
   */
  onChange?: (date: Date | undefined) => void;
  placeholder?: string;
  /** Classes for the field row; set its height and text size here. */
  className?: string;
  /** The calendar popup's year range. Any year can be typed. */
  minYear?: number;
  maxYear?: number;
}

function validDate(value: Date | undefined): Date | undefined {
  return value && !isNaN(value.getTime()) ? value : undefined;
}

function textFor(value: Date | undefined): string {
  return value ? formatTypedDate(value) : "";
}

/** The first day of a month, keeping years 0 to 99 as written. */
function monthStart(year: number, month: number): Date {
  const date = new Date(0);
  date.setFullYear(year, month, 1);
  date.setHours(0, 0, 0, 0);
  return date;
}

/**
 * A date field you can type into ("2 March 1492", "1492-03-02",
 * "March 2, 1492"), with a button that opens a calendar for picking a day.
 */
export function DatePicker({
  id,
  value,
  onChange,
  placeholder = "Type a date",
  className,
  minYear = 1900,
  maxYear = 3000,
}: DatePickerProps) {
  const current = validDate(value);
  const [open, setOpen] = React.useState(false);
  const [text, setText] = React.useState(() => textFor(current));
  const [invalid, setInvalid] = React.useState(false);
  const hintId = React.useId();

  // When the value changes from outside, show it, replacing any typing.
  const currentTime = current?.getTime();
  const [shownTime, setShownTime] = React.useState(currentTime);
  if (currentTime !== shownTime) {
    setShownTime(currentTime);
    setText(textFor(current));
    setInvalid(false);
  }

  const commit = () => {
    if (text.trim() === "") {
      setText("");
      setInvalid(false);
      if (current) onChange?.(undefined);
      return;
    }
    const typed = parseTypedDate(text);
    if (!typed) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    setText(formatTypedDate(typed));
    if (typed.getTime() !== currentTime) onChange?.(typed);
  };

  // The popup opens on the value even when its year is outside the range.
  const year = current?.getFullYear();
  const startYear = year === undefined ? minYear : Math.min(minYear, year);
  const endYear = year === undefined ? maxYear : Math.max(maxYear, year);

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
          aria-describedby={invalid ? hintId : undefined}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            // Enter commits the date; it does not also submit the form.
            if (e.key === "Enter") {
              e.preventDefault();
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
          <PopoverContent className="w-auto p-0">
            <Calendar
              mode="single"
              selected={current}
              onSelect={(date) => {
                setText(textFor(date));
                setInvalid(false);
                onChange?.(date);
                setOpen(false);
              }}
              captionLayout="dropdown"
              startMonth={monthStart(startYear, 0)}
              endMonth={monthStart(endYear, 11)}
              defaultMonth={current}
            />
          </PopoverContent>
        </Popover>
      </div>
      {invalid && (
        <p id={hintId} className="text-xs text-destructive">
          Type a date like 2 March 1492
        </p>
      )}
    </>
  );
}
