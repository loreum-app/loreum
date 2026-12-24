"use client";

import { Book, Dices, Film, Gamepad2, Tv, type LucideIcon } from "lucide-react";
import {
  partNouns,
  WORK_FORMAT_RULES,
  type WorkFormat,
  type WorldKind,
} from "@loreum/types";

const WORK_FORMAT_ICON: Record<WorkFormat, LucideIcon> = {
  NOVEL: Book,
  FILM: Film,
  TV_SEASON: Tv,
  GAME: Gamepad2,
  CAMPAIGN: Dices,
};

export const WORK_FORMATS = Object.keys(WORK_FORMAT_RULES) as WorkFormat[];

/** The format a new work starts with, by what its world is made for. */
export const DEFAULT_WORK_FORMAT: Record<WorldKind, WorkFormat> = {
  STORY: "NOVEL",
  TABLETOP: "CAMPAIGN",
  VIDEO_GAME: "GAME",
};

/** "1 episode", "8 episodes". */
export function countParts(format: WorkFormat, count: number): string {
  const { one, many } = partNouns(format);
  return `${count} ${count === 1 ? one : many}`;
}

/** The format's icon, decorative beside its name. */
export function WorkFormatIcon({
  format,
  className,
}: {
  format: WorkFormat;
  className?: string;
}) {
  const Icon = WORK_FORMAT_ICON[format];
  return <Icon aria-hidden className={className} />;
}

/** The formats as radio cards, each saying what the work's parts are called. */
export function WorkFormatPicker({
  value,
  onChange,
}: {
  value: WorkFormat;
  onChange: (format: WorkFormat) => void;
}) {
  return (
    <fieldset aria-describedby="new-work-format-note">
      <legend className="mb-2 text-sm font-medium leading-none">Format</legend>
      <div className="grid gap-2.5 sm:grid-cols-2">
        {WORK_FORMATS.map((format) => {
          const { label, parts } = WORK_FORMAT_RULES[format];
          const id = `new-work-format-${format.toLowerCase()}`;
          return (
            <label
              key={format}
              htmlFor={id}
              className="group flex cursor-pointer items-start gap-2.5 rounded-xl border bg-card px-4 py-3 text-sm transition-colors hover:border-foreground/20 has-[:checked]:border-primary has-[:checked]:bg-primary/10 has-[:checked]:ring-1 has-[:checked]:ring-primary has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring"
            >
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2.5">
                  <WorkFormatIcon
                    format={format}
                    className="size-4 shrink-0 text-muted-foreground group-has-[:checked]:text-primary"
                  />
                  <span id={`${id}-name`} className="font-medium">
                    {label}
                  </span>
                </span>
                <span
                  id={`${id}-parts`}
                  className="mt-1.5 block text-muted-foreground group-has-[:checked]:text-foreground"
                >
                  {parts}, with scenes in each
                </span>
              </span>
              <input
                id={id}
                type="radio"
                name="work-format"
                className="mt-0.5 size-4 shrink-0 accent-primary"
                checked={value === format}
                onChange={() => onChange(format)}
                aria-labelledby={`${id}-name`}
                aria-describedby={`${id}-parts`}
              />
            </label>
          );
        })}
      </div>
      <p
        id="new-work-format-note"
        className="mt-2 text-sm text-muted-foreground"
      >
        You can change the format later. Your outline and writing stay as they
        are.
      </p>
    </fieldset>
  );
}
