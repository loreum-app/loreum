"use client";

import { DatePicker, TYPED_DATE_EXAMPLE } from "@loreum/ui/date-picker";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loreum/ui/select";
import {
  formatPosition,
  fromSidedValue,
  hasBeforeZeroLabels,
  toSidedValue,
  zeroSideLabel,
  type ChartCalendar,
  type ZeroSide,
} from "@/lib/timeline-chart/calendar";
import { formatIsoDate, parseIsoDate } from "@/lib/timeline-dates";

/*
 * One date in the world's calendar, as the timeline event card, other names,
 * and relationships edit it. Values are positions on the chart's number line
 * (see lib/timeline-chart/calendar): epoch milliseconds in a standard
 * calendar and the world's own values in a custom one.
 */

/**
 * One date as the form shows it: an ISO date in a standard calendar, or the
 * typed number in a custom one. With before-zero labels the number is a
 * distance from zero and `side` says which side; otherwise `side` is unused.
 */
export interface DateDraft {
  text: string;
  side: ZeroSide;
  /**
   * Set while a standard calendar's field holds typed text that is not a
   * date. The text then still holds the last date the field read, and the
   * draft has no value, so a form can't save it.
   */
  unreadable?: true;
}

/**
 * What a form says when it can't save because a date field holds text that
 * is not a date, naming the field: "The end date isn't a date. ..."
 */
export function unreadableDateMessage(field: string): string {
  return `The ${field} isn't a date. ${TYPED_DATE_EXAMPLE}.`;
}

/** A position on the chart as the date field shows it. */
export function dateDraftOf(value: number, calendar: ChartCalendar): DateDraft {
  if (calendar.mode === "standard") {
    return { text: formatIsoDate(value), side: "after" };
  }
  if (hasBeforeZeroLabels(calendar)) {
    const { magnitude, side } = toSidedValue(value, calendar);
    return { text: String(magnitude), side };
  }
  return { text: String(value), side: "after" };
}

/** The chart value a date draft stands for, or null when it is not a date. */
export function dateDraftValue(
  draft: DateDraft,
  calendar: ChartCalendar,
): number | null {
  if (calendar.mode === "standard") {
    return draft.unreadable ? null : parseIsoDate(draft.text);
  }
  const parsed = Number(draft.text);
  if (draft.text.trim() === "" || !Number.isFinite(parsed)) return null;
  if (!hasBeforeZeroLabels(calendar)) return parsed;
  return parsed < 0
    ? null
    : fromSidedValue({ magnitude: parsed, side: draft.side }, calendar);
}

/**
 * One date. A custom calendar with before-zero labels takes a distance from
 * zero and a side ("22" and "BBY"); other custom calendars take the signed
 * number, shown with its label. A standard calendar uses a date picker.
 */
export function CalendarDateField({
  id,
  label,
  hideLabel = false,
  draft,
  calendar,
  onChange,
}: {
  /** The input's id, so its label names it. */
  id: string;
  label: string;
  /** Keeps the label for screen readers only, for a field labelled beside it. */
  hideLabel?: boolean;
  draft: DateDraft;
  calendar: ChartCalendar;
  onChange: (draft: DateDraft) => void;
}) {
  const value = dateDraftValue(draft, calendar);

  if (calendar.mode === "standard") {
    // The last date the field read, which it keeps while its text is not one.
    const shown = parseIsoDate(draft.text);
    const year =
      shown === null ? new Date().getFullYear() : new Date(shown).getFullYear();
    return (
      <div className="min-w-0 space-y-1">
        <Label htmlFor={id} className={hideLabel ? "sr-only" : "text-xs"}>
          {label}
        </Label>
        <DatePicker
          id={id}
          value={shown === null ? undefined : new Date(shown)}
          onChange={(date) =>
            onChange({
              text: date ? formatIsoDate(date.getTime()) : "",
              side: draft.side,
            })
          }
          onUnreadableChange={(unreadable) => {
            if (unreadable === Boolean(draft.unreadable)) return;
            onChange(
              unreadable
                ? { ...draft, unreadable: true }
                : { text: draft.text, side: draft.side },
            );
          }}
          className="h-8 w-full text-xs"
          minYear={Math.min(year - 200, 1900)}
          maxYear={Math.max(year + 200, 3000)}
        />
      </div>
    );
  }

  const sided = hasBeforeZeroLabels(calendar);
  const input = (
    <Input
      id={id}
      type="number"
      step="any"
      min={sided ? 0 : undefined}
      value={draft.text}
      onChange={(e) => onChange({ text: e.target.value, side: draft.side })}
      aria-invalid={value === null}
      className="h-8 min-w-0 font-mono text-sm"
    />
  );

  if (sided) {
    const sides = {
      before: zeroSideLabel("before", calendar),
      after: zeroSideLabel("after", calendar),
    };
    return (
      <div className="min-w-0 space-y-1">
        <Label htmlFor={id} className={hideLabel ? "sr-only" : "text-xs"}>
          {label}
        </Label>
        <div className="flex gap-1.5">
          {input}
          <Select
            items={sides}
            value={draft.side}
            onValueChange={(side) => {
              if (side === "before" || side === "after") {
                onChange({ text: draft.text, side });
              }
            }}
          >
            <SelectTrigger
              size="sm"
              className="h-8 shrink-0"
              aria-label={`${label} side of zero`}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="before">{sides.before}</SelectItem>
              <SelectItem value="after">{sides.after}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
    );
  }

  return (
    <div className="min-w-0 space-y-1">
      <Label htmlFor={id} className={hideLabel ? "sr-only" : "text-xs"}>
        {label}
        {value !== null && (
          <span className="ml-1.5 font-mono font-normal text-muted-foreground">
            {formatPosition(value, calendar)}
          </span>
        )}
      </Label>
      {input}
    </div>
  );
}
