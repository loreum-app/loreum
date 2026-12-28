"use client";

import { useState } from "react";
import { CALENDAR_LIMITS } from "@loreum/references";
import { Button } from "@loreum/ui/button";
import { Label } from "@loreum/ui/label";
import { SignalPanel } from "@/components/signal-panel";
import { FIRST_ANSWERS, type FirstAnswers } from "@/lib/calendar-draft";
import { NumberField } from "./fields";

const QUESTIONS: {
  key: keyof FirstAnswers;
  label: string;
  min: number;
  max: number;
}[] = [
  {
    key: "months",
    label: "How many months are in a year?",
    min: 1,
    max: CALENDAR_LIMITS.parts,
  },
  {
    key: "daysInMonth",
    label: "How many days are in a month?",
    min: 1,
    max: 100,
  },
  {
    key: "weekdays",
    label: "How many days are in a week? 0 for none",
    min: 0,
    max: CALENDAR_LIMITS.weekdays,
  },
];

/** The three questions that make a first calendar. */
export function CalendarStart({
  onAnswer,
  onUseReal,
}: {
  onAnswer: (answers: FirstAnswers) => void;
  onUseReal: () => void;
}) {
  const [answers, setAnswers] = useState(FIRST_ANSWERS);
  const problem = QUESTIONS.find(({ key, min, max }) => {
    const answer = answers[key];
    return !Number.isInteger(answer) || answer < min || answer > max;
  });
  return (
    <SignalPanel label="Start your calendar" className="max-w-xl">
      <form
        className="space-y-5 p-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!problem) onAnswer(answers);
        }}
      >
        <p className="text-sm text-muted-foreground">
          Answer these to get a calendar you can use right away. You can name
          its months and weekdays, and make each month as long as you like, on
          the next screen.
        </p>
        {QUESTIONS.map(({ key, label, min, max }) => (
          <div key={key} className="space-y-1.5">
            <Label htmlFor={`calendar-${key}`}>{label}</Label>
            <NumberField
              id={`calendar-${key}`}
              min={min}
              max={max}
              value={answers[key]}
              onChange={(answer) =>
                setAnswers((current) => ({ ...current, [key]: answer }))
              }
            />
          </div>
        ))}
        <p role="status" className="text-sm">
          {problem
            ? `Give a whole number from ${problem.min} to ${problem.max} for "${problem.label}"`
            : `A year has ${answers.months * answers.daysInMonth} days.`}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={!!problem}>
            Make this calendar
          </Button>
          <Button type="button" variant="outline" onClick={onUseReal}>
            Start from January to December
          </Button>
        </div>
      </form>
    </SignalPanel>
  );
}
