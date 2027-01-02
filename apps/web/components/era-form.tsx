"use client";

import { useState } from "react";
import { isWithinTimeline, TIMELINE_LIMIT } from "@loreum/references";
import type { Era, RecordKnowledgeChange } from "@loreum/types";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import { Textarea } from "@loreum/ui/textarea";
import { unreadableDateMessage } from "@/components/calendar-date-field";
import { WorldDateInput } from "@/components/calendar/world-date-input";
import { chartCalendar } from "@/lib/timeline-chart/calendar";
import { WhoKnows } from "@/components/knowledge/who-knows";
import { hexColor } from "@/lib/hex-color";
import { knowledgeToSave, type KnowledgeDraft } from "@/lib/knowledge";
import {
  customDateLabel,
  timelineMode,
  type TimelineConfig,
} from "@/lib/timeline-dates";

/** Muted era colors that read on both the light and dark theme. */
const ERA_COLORS = [
  "#5b7fa6",
  "#3f8f8c",
  "#6b8e4e",
  "#c27a2c",
  "#a65b5b",
  "#9a5b8a",
  "#7a7a7a",
];

export interface EraFormValues extends KnowledgeDraft {
  name: string;
  color: string;
  start: string;
  end: string;
  /** The bounds as written, in a world with months; empty for plain numbers. */
  startWritten: string;
  endWritten: string;
  description: string;
}

export interface EraRequest {
  name: string;
  color: string;
  startDate: number;
  endDate: number;
  startWritten?: string | null;
  endWritten?: string | null;
  description: string;
  secret: boolean;
  knowledge?: RecordKnowledgeChange;
}

/** The form's values for an era, or for a new one. */
export function eraFormValues(era?: Era): EraFormValues {
  return {
    name: era?.name ?? "",
    color: hexColor(era?.color) ?? ERA_COLORS[0]!,
    start: era ? String(era.startDate) : "",
    end: era ? String(era.endDate) : "",
    startWritten: era?.startWritten ?? "",
    endWritten: era?.endWritten ?? "",
    description: era?.description ?? "",
    secret: era?.secret ?? false,
    grants: null,
  };
}

type EraSide = "start" | "end";
export type UnreadableBounds = { [Side in EraSide]?: boolean };

export function useEraForm(era?: Era) {
  const [values, setValues] = useState(() => eraFormValues(era));
  const set = (patch: Partial<EraFormValues>) =>
    setValues((prev) => ({ ...prev, ...patch }));
  // The bounds whose field holds text that is not a date.
  const [unreadable, setUnreadable] = useState<UnreadableBounds>({});
  return { values, set, unreadable, setUnreadable };
}

/**
 * Checks the form and builds the API request body, or returns the problem
 * to show the user. `unreadable` names the bounds whose text is not a date. A
 * bound that `stored` already has is accepted however far it is.
 */
export function eraRequest(
  values: EraFormValues,
  config: TimelineConfig,
  unreadable: UnreadableBounds = {},
  stored?: Pick<Era, "startDate" | "endDate">,
): { body: EraRequest } | { error: string } {
  const name = values.name.trim();
  if (!name) return { error: "Give the era a name." };
  if (name.length > 100) {
    return { error: "Keep the name to 100 characters or fewer." };
  }
  const calendar = chartCalendar(config);
  for (const side of ["start", "end"] as const) {
    if (calendar.months && unreadable[side]) {
      return { error: unreadableDateMessage(side, calendar) };
    }
  }
  const startDate = Number(values.start);
  const endDate = Number(values.end);
  if (values.start.trim() === "" || !Number.isFinite(startDate)) {
    return { error: "Enter where the era starts." };
  }
  if (values.end.trim() === "" || !Number.isFinite(endDate)) {
    return { error: "Enter where the era ends." };
  }
  const limit = TIMELINE_LIMIT[calendar.mode];
  const isAllowed = (position: number, kept: number | undefined) =>
    position === kept || isWithinTimeline(position, calendar.mode);
  if (!isAllowed(startDate, stored?.startDate)) {
    return { error: `Enter a start between -${limit} and ${limit}.` };
  }
  if (!isAllowed(endDate, stored?.endDate)) {
    return { error: `Enter an end between -${limit} and ${limit}.` };
  }
  if (endDate < startDate)
    return { error: "An era can't end before it starts." };
  return {
    body: {
      name,
      color: values.color,
      startDate,
      endDate,
      ...(calendar.months && {
        startWritten: values.startWritten || null,
        endWritten: values.endWritten || null,
      }),
      description: values.description.trim(),
      secret: values.secret,
      ...knowledgeToSave(values.grants),
    },
  };
}

/**
 * Name, range, color, description, and who knows it, for creating or editing
 * an era.
 */
export function EraFormFields({
  idPrefix,
  projectSlug,
  eraId,
  values,
  onChange,
  onUnreadableChange,
  config,
}: {
  idPrefix: string;
  projectSlug: string;
  /** Null for a new era. */
  eraId: string | null;
  values: EraFormValues;
  onChange: (patch: Partial<EraFormValues>) => void;
  onUnreadableChange: (unreadable: UnreadableBounds) => void;
  config: TimelineConfig;
}) {
  const calendar = chartCalendar(config);
  const standard = timelineMode(config) === "standard";
  const unit = standard ? "year" : "value";
  const preview = (raw: string) =>
    !standard && raw.trim() !== "" && Number.isFinite(Number(raw))
      ? customDateLabel(Number(raw), config)
      : null;

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor={`${idPrefix}-name`}>Name</Label>
        <Input
          id={`${idPrefix}-name`}
          value={values.name}
          onChange={(e) => onChange({ name: e.target.value })}
          placeholder="The Long Survey"
          maxLength={100}
          autoFocus
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        {(["start", "end"] as const).map((bound) => (
          <div key={bound} className="min-w-0 space-y-2">
            <Label htmlFor={`${idPrefix}-${bound}`}>
              {bound === "start" ? "Start" : "End"}
              {!calendar.months && ` ${unit}`}
            </Label>
            {calendar.months ? (
              <WorldDateInput
                id={`${idPrefix}-${bound}`}
                value={
                  values[bound].trim() === ""
                    ? null
                    : {
                        value: Number(values[bound]),
                        written: values[`${bound}Written`] || null,
                      }
                }
                calendar={calendar}
                openAt={
                  bound === "start" ? config.timelineStart : config.timelineEnd
                }
                onChange={(date) =>
                  onChange({
                    [bound]: date ? String(date.value) : "",
                    [`${bound}Written`]: date?.written ?? "",
                  })
                }
                onUnreadableChange={(isUnreadable) =>
                  onUnreadableChange({ [bound]: isUnreadable })
                }
              />
            ) : (
              <Input
                id={`${idPrefix}-${bound}`}
                type="number"
                step="any"
                inputMode="decimal"
                value={values[bound]}
                onChange={(e) => onChange({ [bound]: e.target.value })}
                placeholder={
                  bound === "start"
                    ? String(config.timelineStart ?? (standard ? 2040 : 0))
                    : String(config.timelineEnd ?? (standard ? 2071 : 100))
                }
              />
            )}
            {!calendar.months && preview(values[bound]) && (
              <p className="font-mono text-xs text-muted-foreground">
                {preview(values[bound])}
              </p>
            )}
          </div>
        ))}
      </div>
      {standard && (
        <p className="text-xs text-muted-foreground">
          A year stands for January 1 of that year, so an era that ends in 2071
          ends as 2071 begins.
        </p>
      )}

      {calendar.months && (
        <p className="text-xs text-muted-foreground">
          A month or a year stands for its first day, so an era that ends in
          1182 ends as 1182 begins.
        </p>
      )}

      <fieldset className="space-y-2">
        <legend className="text-sm leading-none font-medium">Color</legend>
        <div className="flex flex-wrap items-center gap-2">
          {ERA_COLORS.map((color) => (
            <button
              key={color}
              type="button"
              aria-label={`Color ${color}`}
              aria-pressed={values.color.toLowerCase() === color}
              onClick={() => onChange({ color })}
              className="size-6 rounded-full border border-border ring-offset-2 ring-offset-background transition-shadow aria-pressed:ring-2 aria-pressed:ring-signal"
              style={{ backgroundColor: color }}
            />
          ))}
          <Label
            htmlFor={`${idPrefix}-color`}
            className="ml-1 text-xs font-normal text-muted-foreground"
          >
            Custom
          </Label>
          <input
            id={`${idPrefix}-color`}
            type="color"
            value={values.color}
            onChange={(e) => onChange({ color: e.target.value })}
            className="h-6 w-8 cursor-pointer rounded border bg-transparent"
          />
        </div>
      </fieldset>

      <div className="space-y-2">
        <Label htmlFor={`${idPrefix}-description`}>Description</Label>
        <Textarea
          id={`${idPrefix}-description`}
          value={values.description}
          onChange={(e) => onChange({ description: e.target.value })}
          placeholder="What defines this period..."
          rows={4}
        />
      </div>

      <WhoKnows
        id={`${idPrefix}-secret`}
        projectSlug={projectSlug}
        kind="era"
        recordId={eraId}
        value={values}
        onChange={({ secret, grants }) => onChange({ secret, grants })}
      />
    </div>
  );
}
