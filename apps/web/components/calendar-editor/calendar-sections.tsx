"use client";

import { useRef } from "react";
import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";
import {
  CALENDAR_LIMITS,
  readWritten,
  writtenText,
  type CalendarPart,
  type LeapRule,
  type WorldCalendar,
} from "@loreum/references";
import { Button } from "@loreum/ui/button";
import { Checkbox } from "@loreum/ui/checkbox";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import { SignalPanel } from "@/components/signal-panel";
import { WorldDateInput } from "@/components/calendar/world-date-input";
import {
  addMoon,
  addPart,
  addSeason,
  changePart,
  movePart,
  newLeapRule,
  removePart,
  withWeekdays,
  type CalendarDraft,
} from "@/lib/calendar-draft";
import {
  placedDate,
  unitsInYear,
  writtenDate,
  type DateCalendar,
} from "@/lib/world-dates";
import { NumberField, PlainSelect } from "./fields";

/*
 * The four parts of a calendar's form: its year, its week, its seasons, and
 * its moons.
 */

interface SectionProps {
  calendar: WorldCalendar;
  onChange: (calendar: WorldCalendar) => void;
}

function RemoveButton({
  name,
  onClick,
}: {
  name: string;
  onClick: () => void;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label={`Remove ${name}`}
      onClick={onClick}
    >
      <X />
    </Button>
  );
}

function AddButton({
  children,
  ...props
}: React.ComponentProps<typeof Button>) {
  return (
    <Button type="button" variant="outline" size="sm" {...props}>
      <Plus />
      {children}
    </Button>
  );
}

function Hint({ children }: { children: React.ReactNode }) {
  return <p className="text-xs text-muted-foreground">{children}</p>;
}

/** A copy of a list with one item changed. */
const changed = <T,>(items: readonly T[], index: number, item: Partial<T>) =>
  items.map((other, at) => (at === index ? { ...other, ...item } : other));

const without = <T,>(items: readonly T[], index: number) =>
  items.filter((_, at) => at !== index);

export function YearSection({
  draft,
  onChange,
}: {
  draft: CalendarDraft;
  onChange: (draft: CalendarDraft) => void;
}) {
  const { calendar } = draft;
  const listRef = useRef<HTMLOListElement>(null);
  const set = (next: WorldCalendar) => onChange({ ...draft, calendar: next });
  const full = calendar.parts.length >= CALENDAR_LIMITS.parts;
  const move = (part: CalendarPart, direction: 1 | -1) => {
    set(movePart(calendar, part.id, direction));
    // The button keeps the focus while its row moves, except at an end, where
    // it is turned off.
    const at = calendar.parts.indexOf(part) + direction;
    if (at === 0 || at === calendar.parts.length - 1) {
      const row = listRef.current?.querySelector(`[data-part="${part.id}"]`);
      row?.querySelector<HTMLElement>("input")?.focus();
    }
  };
  return (
    <SignalPanel label="Year" meta={`${unitsInYear("day", calendar)} days`}>
      <div className="space-y-4 p-4">
        <Hint>
          Name your months, in order. For a festival that belongs to no month,
          such as a midsummer night between two months, add days outside the
          months.
        </Hint>
        <ol ref={listRef} className="space-y-2">
          {calendar.parts.map((part, index) => (
            <li
              key={part.id}
              data-part={part.id}
              className="flex flex-wrap items-center gap-x-1.5 gap-y-1"
            >
              <Input
                aria-label={
                  part.kind === "month"
                    ? `Name of month ${index + 1}`
                    : `Name of the days outside months, ${index + 1}`
                }
                value={part.name}
                maxLength={CALENDAR_LIMITS.nameLength}
                onChange={(event) =>
                  set(
                    changePart(calendar, part.id, { name: event.target.value }),
                  )
                }
                className="h-8 min-w-0 flex-[1_1_9rem] text-sm"
              />
              <NumberField
                aria-label={`Days of ${part.name}`}
                min={0}
                value={part.days}
                onChange={(days) =>
                  set(changePart(calendar, part.id, { days }))
                }
              />
              <span className="text-xs text-muted-foreground">
                {part.days === 1 ? "day" : "days"}
              </span>
              <span className="ml-auto flex">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Move ${part.name} earlier`}
                  disabled={index === 0}
                  onClick={() => move(part, -1)}
                >
                  <ArrowUp />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Move ${part.name} later`}
                  disabled={index === calendar.parts.length - 1}
                  onClick={() => move(part, 1)}
                >
                  <ArrowDown />
                </Button>
                <RemoveButton
                  name={part.name}
                  onClick={() => onChange(removePart(draft, part.id))}
                />
              </span>
              {part.kind === "outside" && calendar.week && (
                <span className="flex basis-full items-center gap-2 pl-1">
                  <Checkbox
                    id={`calendar-in-week-${part.id}`}
                    checked={part.inWeek}
                    onCheckedChange={(checked) =>
                      set(
                        changePart(calendar, part.id, {
                          inWeek: checked === true,
                        }),
                      )
                    }
                  />
                  <Label
                    htmlFor={`calendar-in-week-${part.id}`}
                    className="text-xs font-normal"
                  >
                    These days have weekdays
                  </Label>
                </span>
              )}
            </li>
          ))}
        </ol>
        <div className="flex flex-wrap gap-2">
          <AddButton
            disabled={full}
            onClick={() => set(addPart(calendar, "month"))}
          >
            Add a month
          </AddButton>
          <AddButton
            disabled={full}
            onClick={() => set(addPart(calendar, "outside"))}
          >
            Add days outside months
          </AddButton>
        </div>
        <LeapRules calendar={calendar} onChange={set} />
      </div>
    </SignalPanel>
  );
}

function LeapRules({ calendar, onChange }: SectionProps) {
  const set = (leap: LeapRule[]) => onChange({ ...calendar, leap });
  const { leap } = calendar;
  return (
    <div className="space-y-2 border-t pt-4">
      <h3 className="text-sm font-medium">Leap years</h3>
      <Hint>Some years can be longer, such as every fourth one.</Hint>
      {leap.map((rule, index) => {
        const name = `leap rule ${index + 1}`;
        const change = (next: Partial<LeapRule>) =>
          set(changed(leap, index, next));
        return (
          <div
            key={index}
            role="group"
            aria-label={`Leap rule ${index + 1}`}
            className="flex flex-wrap items-center gap-x-1.5 gap-y-2 rounded-md border border-dashed p-2 text-sm"
          >
            <span>Add</span>
            <NumberField
              aria-label={`Days added by ${name}`}
              min={1}
              value={rule.days}
              onChange={(days) => change({ days })}
              className="w-16"
            />
            <span>{rule.days === 1 ? "day to" : "days to"}</span>
            <PlainSelect
              aria-label={`Month that ${name} makes longer`}
              options={calendar.parts.map(({ id, name: label }) => ({
                value: id,
                label,
              }))}
              value={rule.partId}
              onChange={(partId) => change({ partId })}
            />
            <span>every</span>
            <NumberField
              aria-label={`Years between the leap years of ${name}`}
              min={2}
              value={rule.every}
              onChange={(every) => change({ every })}
            />
            <span>years, counted from year</span>
            <NumberField
              aria-label={`First year of ${name}`}
              value={rule.from}
              onChange={(from) => change({ from })}
            />
            <RemoveButton
              name={name}
              onClick={() => set(without(leap, index))}
            />
            <LeapException
              label={`Not every ... years`}
              fieldLabel={`Years that ${name} skips`}
              fresh={(rule.every || 2) * 25}
              value={rule.except}
              onChange={(except) => change({ except, unless: null })}
            />
            {rule.except !== null && (
              <LeapException
                label="But still every ... years"
                fieldLabel={`Skipped years that ${name} keeps`}
                fresh={(rule.except || 2) * 4}
                value={rule.unless}
                onChange={(unless) => change({ unless })}
              />
            )}
          </div>
        );
      })}
      <AddButton
        disabled={leap.length >= CALENDAR_LIMITS.leapRules}
        onClick={() => set([...leap, newLeapRule(calendar)])}
      >
        Add a leap year
      </AddButton>
    </div>
  );
}

/** A switch and, once it is on, the number in the middle of its label. */
function LeapException({
  label,
  fieldLabel,
  fresh,
  value,
  onChange,
}: {
  /** "..." stands for the number. */
  label: string;
  fieldLabel: string;
  fresh: number;
  value: number | null;
  onChange: (value: number | null) => void;
}) {
  const [before, after] = label.split("...");
  return (
    <span className="flex basis-full flex-wrap items-center gap-1.5">
      <Checkbox
        aria-label={`${before!.trim()} so many${after}`}
        checked={value !== null}
        onCheckedChange={(checked) => onChange(checked === true ? fresh : null)}
      />
      <span>{before}</span>
      {value === null ? (
        <span className="text-muted-foreground">so many</span>
      ) : (
        <NumberField
          aria-label={fieldLabel}
          min={2}
          value={value}
          onChange={onChange}
        />
      )}
      <span>{after}</span>
    </span>
  );
}

const RESTARTS = [
  { value: "never", label: "Runs on from one month into the next" },
  { value: "month", label: "Starts again with every month" },
  { value: "year", label: "Starts again with every year" },
] as const;

export function WeekSection({
  calendar,
  dates,
  onChange,
}: SectionProps & {
  /** The calendar as its dates can be typed now. */
  dates: DateCalendar;
}) {
  const { week } = calendar;
  const days = week?.days ?? [];
  return (
    <SignalPanel
      label="Week"
      meta={week ? `${days.length} weekdays` : "No week"}
    >
      <div className="space-y-4 p-4">
        <Hint>
          {week
            ? "Name the weekdays, such as Marketday. Remove all of them for a world without a week."
            : "This world has no weekdays. Its months are shown in rows of ten days."}
        </Hint>
        {week && (
          <ol className="grid gap-2 sm:grid-cols-2">
            {days.map((day, index) => (
              <li key={index} className="flex items-center gap-1">
                <Input
                  aria-label={`Name of weekday ${index + 1}`}
                  value={day}
                  maxLength={CALENDAR_LIMITS.nameLength}
                  onChange={(event) =>
                    onChange(
                      withWeekdays(
                        calendar,
                        days.map((other, at) =>
                          at === index ? event.target.value : other,
                        ),
                      ),
                    )
                  }
                  className="h-8 min-w-0 text-sm"
                />
                <RemoveButton
                  name={day || `weekday ${index + 1}`}
                  onClick={() =>
                    onChange(withWeekdays(calendar, without(days, index)))
                  }
                />
              </li>
            ))}
          </ol>
        )}
        <AddButton
          disabled={days.length >= CALENDAR_LIMITS.weekdays}
          onClick={() =>
            onChange(
              withWeekdays(calendar, [...days, `Weekday ${days.length + 1}`]),
            )
          }
        >
          Add a weekday
        </AddButton>
        {week && (
          <div className="space-y-3 border-t pt-4">
            <div className="space-y-1">
              <Label htmlFor="calendar-restarts" className="text-xs">
                The week
              </Label>
              <PlainSelect
                id="calendar-restarts"
                options={[...RESTARTS]}
                value={week.restarts}
                onChange={(value) => {
                  const restarts = value as typeof week.restarts;
                  const first = calendar.parts.find(({ inWeek }) => inWeek);
                  onChange({
                    ...calendar,
                    week: {
                      ...week,
                      restarts,
                      anchor:
                        restarts === "never"
                          ? { date: `1/${first?.id ?? "m1"}/1`, weekday: 0 }
                          : null,
                    },
                  });
                }}
                className="block w-full sm:w-auto"
              />
            </div>
            {week.anchor && (
              <div className="grid items-start gap-3 sm:grid-cols-2">
                <DayField
                  id="calendar-known-day"
                  label="A day whose weekday you know"
                  stored={week.anchor.date}
                  dates={dates}
                  onChange={(date) =>
                    onChange({
                      ...calendar,
                      week: { ...week, anchor: { ...week.anchor!, date } },
                    })
                  }
                />
                <div className="space-y-1">
                  <Label htmlFor="calendar-known-weekday" className="text-xs">
                    Is a
                  </Label>
                  <PlainSelect
                    id="calendar-known-weekday"
                    options={days.map((label, index) => ({
                      value: String(index),
                      label,
                    }))}
                    value={String(week.anchor.weekday)}
                    onChange={(value) =>
                      onChange({
                        ...calendar,
                        week: {
                          ...week,
                          anchor: { ...week.anchor!, weekday: Number(value) },
                        },
                      })
                    }
                    className="block w-full"
                  />
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </SignalPanel>
  );
}

/** A day of the calendar in its stored form. Less exact dates give their first day. */
function DayField({
  id,
  label,
  stored,
  dates,
  onChange,
}: {
  id: string;
  label: string;
  stored: string;
  dates: DateCalendar;
  onChange: (stored: string) => void;
}) {
  const months = dates.months!;
  const written = readWritten(months, stored);
  return (
    <div className="min-w-0 space-y-1">
      <Label htmlFor={id} className="text-xs">
        {label}
      </Label>
      <WorldDateInput
        id={id}
        value={written && placedDate(written, dates)}
        calendar={dates}
        onChange={(date) => {
          const next = date && writtenDate(date, dates);
          if (next?.precision === "day") onChange(writtenText(next));
        }}
        className="h-8 w-full"
      />
    </div>
  );
}

export function SeasonsSection({ calendar, onChange }: SectionProps) {
  const { seasons, parts } = calendar;
  const set = (next: typeof seasons) =>
    onChange({ ...calendar, seasons: next });
  return (
    <SignalPanel
      label="Seasons"
      meta={seasons.length ? String(seasons.length) : "None"}
    >
      <div className="space-y-4 p-4">
        <Hint>
          A season lasts until the next one starts. With seasons, an event can
          happen in &ldquo;Winter 1182&rdquo; without an exact day.
        </Hint>
        {seasons.length > 0 && (
          <ul className="space-y-3">
            {seasons.map((season, index) => (
              <li
                key={season.id}
                className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-sm"
              >
                <Input
                  aria-label={`Name of season ${index + 1}`}
                  value={season.name}
                  maxLength={CALENDAR_LIMITS.nameLength}
                  onChange={(event) =>
                    set(changed(seasons, index, { name: event.target.value }))
                  }
                  className="h-8 min-w-0 flex-[1_1_8rem] text-sm"
                />
                <span>starts on day</span>
                <NumberField
                  aria-label={`Day that ${season.name} starts`}
                  min={1}
                  value={season.start.day}
                  onChange={(day) =>
                    set(
                      changed(seasons, index, {
                        start: { ...season.start, day },
                      }),
                    )
                  }
                  className="w-16"
                />
                <span>of</span>
                <PlainSelect
                  aria-label={`Month that ${season.name} starts in`}
                  options={[
                    ...(parts.some(({ id }) => id === season.start.partId)
                      ? []
                      : [{ value: season.start.partId, label: "Choose" }]),
                    ...parts.map(({ id, name }) => ({
                      value: id,
                      label: name,
                    })),
                  ]}
                  value={season.start.partId}
                  onChange={(partId) =>
                    set(
                      changed(seasons, index, {
                        start: { ...season.start, partId },
                      }),
                    )
                  }
                />
                <RemoveButton
                  name={season.name}
                  onClick={() => set(without(seasons, index))}
                />
              </li>
            ))}
          </ul>
        )}
        <AddButton
          disabled={seasons.length >= CALENDAR_LIMITS.seasons}
          onClick={() => onChange(addSeason(calendar))}
        >
          Add a season
        </AddButton>
      </div>
    </SignalPanel>
  );
}

export function MoonsSection({
  calendar,
  dates,
  onChange,
}: SectionProps & { dates: DateCalendar }) {
  const { moons } = calendar;
  const set = (next: typeof moons) => onChange({ ...calendar, moons: next });
  return (
    <SignalPanel
      label="Moons"
      meta={moons.length ? String(moons.length) : "None"}
    >
      <div className="space-y-4 p-4">
        <Hint>
          Give a moon the days from one full moon to the next, and one day it
          was full. Months then show its phases, so you know when the wolves
          come out.
        </Hint>
        {moons.map((moon, index) => (
          <div
            key={moon.id}
            role="group"
            aria-label={moon.name}
            className="grid items-start gap-3 rounded-md border border-dashed p-3 sm:grid-cols-2"
          >
            <div className="space-y-1">
              <Label htmlFor={`${moon.id}-name`} className="text-xs">
                Name
              </Label>
              <div className="flex gap-1.5">
                <input
                  type="color"
                  aria-label={`Color of ${moon.name}`}
                  value={moon.color}
                  onChange={(event) =>
                    set(changed(moons, index, { color: event.target.value }))
                  }
                  className="h-8 w-9 shrink-0 cursor-pointer rounded border bg-transparent"
                />
                <Input
                  id={`${moon.id}-name`}
                  value={moon.name}
                  maxLength={CALENDAR_LIMITS.nameLength}
                  onChange={(event) =>
                    set(changed(moons, index, { name: event.target.value }))
                  }
                  className="h-8 min-w-0 text-sm"
                />
                <RemoveButton
                  name={moon.name}
                  onClick={() => set(without(moons, index))}
                />
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${moon.id}-cycle`} className="text-xs">
                Days from full moon to full moon
              </Label>
              <NumberField
                id={`${moon.id}-cycle`}
                min={1}
                step="any"
                value={moon.cycleDays}
                onChange={(cycleDays) =>
                  set(changed(moons, index, { cycleDays }))
                }
                className="w-28"
              />
            </div>
            <DayField
              id={`${moon.id}-full`}
              label="A day it was full"
              stored={moon.fullOn}
              dates={dates}
              onChange={(fullOn) => set(changed(moons, index, { fullOn }))}
            />
          </div>
        ))}
        <AddButton
          disabled={moons.length >= CALENDAR_LIMITS.moons}
          onClick={() => onChange(addMoon(calendar))}
        >
          Add a moon
        </AddButton>
      </div>
    </SignalPanel>
  );
}

/** Asks where the dates of months that the new calendar doesn't have go. */
export function MovesSection({
  removed,
  draft,
  onChange,
}: {
  removed: CalendarPart[];
  draft: CalendarDraft;
  onChange: (draft: CalendarDraft) => void;
}) {
  if (removed.length === 0) return null;
  return (
    <SignalPanel label="Dates in months you removed">
      <div className="space-y-3 p-4">
        <Hint>
          Events and other records may have dates in these months. You see each
          date that changes before anything is saved.
        </Hint>
        <ul className="space-y-2">
          {removed.map(({ id, name }) => (
            <li key={id} className="flex flex-wrap items-center gap-2 text-sm">
              <label htmlFor={`calendar-move-${id}`} className="min-w-24">
                {name}
              </label>
              <PlainSelect
                id={`calendar-move-${id}`}
                options={[
                  { value: "", label: "Keep only the year" },
                  ...draft.calendar.parts.map((part) => ({
                    value: part.id,
                    label: `Move to ${part.name}`,
                  })),
                ]}
                value={draft.moves[id] ?? ""}
                onChange={(to) =>
                  onChange({ ...draft, moves: { ...draft.moves, [id]: to } })
                }
                className="flex-1"
              />
            </li>
          ))}
        </ul>
      </div>
    </SignalPanel>
  );
}
