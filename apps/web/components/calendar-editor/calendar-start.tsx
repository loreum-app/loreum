"use client";

import { useRef, useState } from "react";
import { CALENDAR_LIMITS, type WorldCalendar } from "@loreum/references";
import { Button } from "@loreum/ui/button";
import { Label } from "@loreum/ui/label";
import { SignalPanel } from "@/components/signal-panel";
import {
  answersOf,
  realCalendar,
  withAnswer,
  type CalendarDraft,
  type FirstAnswers,
} from "@/lib/calendar-draft";
import { NumberField } from "./fields";

const QUESTIONS: {
  key: keyof FirstAnswers;
  label: string;
  min: number;
  max: number;
}[] = [
  {
    key: "months",
    label: "Months in a year",
    min: 1,
    max: CALENDAR_LIMITS.parts,
  },
  { key: "daysInMonth", label: "Days in a month", min: 1, max: 100 },
  {
    key: "weekdays",
    label: "Days in a week (0 for none)",
    min: 0,
    max: CALENDAR_LIMITS.weekdays,
  },
];

/** Three numbers that fill in the rest of a first calendar's form. */
export function CalendarStart({
  draft,
  current,
  onChange,
}: {
  draft: CalendarDraft;
  /** The calendar that the world's dates are in now. */
  current: WorldCalendar | null;
  onChange: (draft: CalendarDraft) => void;
}) {
  const answers = answersOf(draft);
  // While a number is typed, each keystroke starts from the draft as it was
  // before, so going from 12 to 10 over 1 keeps the names of the months.
  const before = useRef(draft);
  const [typed, setTyped] = useState<Partial<FirstAnswers>>({});
  const problem = QUESTIONS.find(({ key, min, max }) => {
    const answer = typed[key] ?? answers[key];
    return !Number.isInteger(answer) || answer < min || answer > max;
  });
  return (
    <SignalPanel label="Start your calendar">
      <div className="space-y-4 p-4">
        <div className="flex flex-wrap gap-x-6 gap-y-4">
          {QUESTIONS.map(({ key, label, min, max }) => (
            <div key={key} className="space-y-1.5">
              <Label htmlFor={`calendar-${key}`}>{label}</Label>
              <NumberField
                id={`calendar-${key}`}
                min={min}
                max={max}
                value={typed[key] ?? answers[key]}
                onBlur={() => setTyped({})}
                onChange={(answer) => {
                  if (typed[key] === undefined) before.current = draft;
                  setTyped({ [key]: answer });
                  if (
                    Number.isInteger(answer) &&
                    answer >= min &&
                    answer <= max
                  )
                    onChange(withAnswer(before.current, key, answer, current));
                }}
              />
            </div>
          ))}
        </div>
        {problem && (
          <p role="status" className="text-sm text-destructive">
            Choose {problem.min} to {problem.max}.
          </p>
        )}
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onChange(realCalendar())}
        >
          Use January to December
        </Button>
      </div>
    </SignalPanel>
  );
}
