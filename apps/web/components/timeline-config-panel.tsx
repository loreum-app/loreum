"use client";

import { useState } from "react";
import Link from "next/link";
import { api, ApiError } from "@/lib/api";
import {
  clearDraft,
  draftKey,
  restoreDraft,
  sameValues,
  useRestoredDraft,
  useStoredDraft,
} from "@/lib/drafts";
import {
  CalendarDateField,
  type DateDraft,
} from "@/components/calendar-date-field";
import type { ChartCalendar } from "@/lib/timeline-chart/calendar";
import { monthsOf } from "@/lib/world-dates";
import { RestoredDraftNote } from "@/components/restored-draft-note";
import { useWorldReadOnly } from "@/lib/project-context";
import { Button } from "@loreum/ui/button";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loreum/ui/select";
import { Settings } from "lucide-react";
import {
  customDateLabel,
  timelineMode,
  type TimelineConfig,
  type ZeroSide,
} from "@/lib/timeline-dates";
import { mergeEdits } from "@/lib/live/merge-edits";
import { useUnsavedChangesGuard } from "@/lib/unsaved-changes";

/** The form's inputs, as typed. */
interface ConfigFields {
  mode: ReturnType<typeof timelineMode>;
  start: string;
  end: string;
  prefix: string;
  suffix: string;
  beforeZeroPrefix: string;
  beforeZeroSuffix: string;
  zeroSide: ZeroSide;
  /** The wiki's cutoff: an ISO date, or a number in a custom calendar. */
  publicUntil: string;
  /** What was written as the cutoff, when it isn't a full date or a number. */
  publicUntilWritten: string;
  /** The relationship map's opening range, as typed; both empty for none. */
  mapFrom: string;
  mapTo: string;
}

function fieldsFrom(config: TimelineConfig): ConfigFields {
  return {
    mode: timelineMode(config),
    start: config.timelineStart != null ? String(config.timelineStart) : "",
    end: config.timelineEnd != null ? String(config.timelineEnd) : "",
    prefix: config.timelineLabelPrefix ?? "",
    suffix: config.timelineLabelSuffix ?? "",
    beforeZeroPrefix: config.timelineBeforeZeroPrefix ?? "",
    beforeZeroSuffix: config.timelineBeforeZeroSuffix ?? "",
    zeroSide: config.timelineZeroSide,
    publicUntil:
      timelineMode(config) === "custom"
        ? config.publicUntilValue != null
          ? String(config.publicUntilValue)
          : ""
        : (config.publicUntilDate ?? ""),
    publicUntilWritten: config.publicUntilWritten ?? "",
    mapFrom: config.mapRangeStart != null ? String(config.mapRangeStart) : "",
    mapTo: config.mapRangeEnd != null ? String(config.mapRangeEnd) : "",
  };
}

/** The map range the fields describe: null when empty, undefined when invalid. */
function mapRangeOf(
  fields: Pick<ConfigFields, "mapFrom" | "mapTo">,
): { start: number; end: number } | null | undefined {
  // A draft kept before these fields existed has neither.
  const from = (fields.mapFrom ?? "").trim();
  const to = (fields.mapTo ?? "").trim();
  if (!from && !to) return null;
  const start = parseFloat(from);
  const end = parseFloat(to);
  return Number.isFinite(start) && Number.isFinite(end) && start < end
    ? { start, end }
    : undefined;
}

/** The settings the fields save; labels apply only to a custom timeline. */
function configRequest(fields: ConfigFields, savedWritten?: string | null) {
  const custom = fields.mode === "custom";
  const cutoffDate = (fields.publicUntil ?? "").trim();
  return {
    timelineMode: fields.mode,
    timelineStart: fields.start ? parseFloat(fields.start) : null,
    timelineEnd: fields.end ? parseFloat(fields.end) : null,
    timelineLabelPrefix: custom ? fields.prefix || null : null,
    timelineLabelSuffix: custom ? fields.suffix || null : null,
    timelineBeforeZeroPrefix: custom ? fields.beforeZeroPrefix || null : null,
    timelineBeforeZeroSuffix: custom ? fields.beforeZeroSuffix || null : null,
    timelineZeroSide: custom ? fields.zeroSide : "after",
    // A draft kept before this field existed has none.
    publicUntil: !cutoffDate
      ? null
      : fields.publicUntilWritten
        ? { dateWritten: fields.publicUntilWritten }
        : custom
          ? { dateValue: parseFloat(cutoffDate) }
          : // The API keeps a stored "2040-03" when it is sent 2040-03-01 as
            // the date, so a full date that replaces one says so.
            savedWritten
            ? { dateWritten: cutoffDate }
            : { date: cutoffDate },
    mapRange: mapRangeOf(fields) ?? null,
  };
}

function sameConfig(fields: ConfigFields, saved: ConfigFields): boolean {
  return sameValues(configRequest(fields), configRequest(saved));
}

interface TimelineConfigPanelProps {
  /** Keys the draft of unsaved settings, which a rename does not change. */
  projectId: string;
  projectSlug: string;
  config: TimelineConfig;
  onSaved: (config: TimelineConfig) => void;
}

/** The calendar a project's timeline uses, shown as a summary line that expands into a form. */
export function TimelineConfigPanel({
  projectId,
  projectSlug,
  config,
  onSaved,
}: TimelineConfigPanelProps) {
  const isConfigured =
    timelineMode(config) === "standard" ||
    Boolean(config.timelineCalendar) ||
    (config.timelineStart != null && config.timelineEnd != null);

  // A read-only world shows only the summary line, without Settings, and
  // ignores a kept draft it couldn't save.
  const readOnly = useWorldReadOnly();
  // Unsaved settings are kept as a draft, which reopens the form.
  const storageKey = draftKey(projectId, "timeline-config");
  const [restored] = useState(() => {
    if (readOnly) return undefined;
    const draft = restoreDraft(storageKey, fieldsFrom(config), sameConfig);
    return draft && (draft.mode === "standard" || draft.mode === "custom")
      ? draft
      : undefined;
  });
  const [expanded, setExpanded] = useState(
    !readOnly && (restored !== undefined || !isConfigured),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [fields, setFields] = useState(() => restored ?? fieldsFrom(config));
  // Settings that someone else saved show in the fields the person left alone.
  const [shownConfig, setShownConfig] = useState(config);
  if (!sameValues(shownConfig, config)) {
    setShownConfig(config);
    setFields(
      mergeEdits(fieldsFrom(shownConfig), fields, fieldsFrom(config)).merged,
    );
  }
  const {
    mode,
    start,
    end,
    prefix,
    suffix,
    beforeZeroPrefix,
    beforeZeroSuffix,
    zeroSide,
    publicUntil,
    publicUntilWritten,
    mapFrom,
    mapTo,
  } = fields;
  // Set while the cutoff's field holds text that is not a date.
  const [cutoffUnreadable, setCutoffUnreadable] = useState(false);
  const set = (patch: Partial<ConfigFields>) =>
    setFields((current) => ({ ...current, ...patch }));

  const dirty = !sameConfig(fields, fieldsFrom(config));
  /** Puts the fields back to the saved settings. */
  const reset = () => {
    clearDraft(storageKey);
    setFields(fieldsFrom(config));
    setCutoffUnreadable(false);
    setError(null);
  };
  useStoredDraft(storageKey, fields, expanded && dirty);
  const [showRestored] = useRestoredDraft(
    expanded && dirty,
    restored !== undefined,
  );
  useUnsavedChangesGuard(expanded && dirty, reset);

  const draftLabels = {
    timelineLabelPrefix: prefix || null,
    timelineLabelSuffix: suffix || null,
    timelineBeforeZeroPrefix: beforeZeroPrefix || null,
    timelineBeforeZeroSuffix: beforeZeroSuffix || null,
    timelineZeroSide: zeroSide,
  };
  const calendar: ChartCalendar = {
    mode,
    labels: draftLabels,
    months: mode === "custom" ? config.timelineCalendar : null,
  };
  const cutoff: DateDraft = {
    text: publicUntil ?? "",
    side: "after",
    ...(publicUntilWritten && { written: publicUntilWritten }),
    ...(cutoffUnreadable && { unreadable: true as const }),
  };
  const hasMonths = Boolean(config.timelineCalendar);
  /** The cutoff belongs to one kind of calendar, so it isn't kept in another. */
  const setMode = (next: ConfigFields["mode"]) => {
    if (next === mode) return;
    const saved = fieldsFrom(config);
    setCutoffUnreadable(false);
    set({
      mode: next,
      publicUntil: next === saved.mode ? saved.publicUntil : "",
      publicUntilWritten: next === saved.mode ? saved.publicUntilWritten : "",
    });
  };
  const hasBeforeZeroLabels = Boolean(beforeZeroPrefix || beforeZeroSuffix);
  const zeroSides: Record<ZeroSide, string> = {
    before: `Before zero (${customDateLabel(0, { ...draftLabels, timelineZeroSide: "before" }).trim()})`,
    after: `After zero (${customDateLabel(0, { ...draftLabels, timelineZeroSide: "after" }).trim()})`,
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      const saved = await api<TimelineConfig>(
        `/projects/${projectSlug}/timeline-config`,
        {
          method: "PUT",
          body: JSON.stringify(
            configRequest(fields, config.publicUntilWritten),
          ),
        },
      );
      clearDraft(storageKey);
      setFields(fieldsFrom(saved));
      onSaved(saved);
      setExpanded(false);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? `Couldn't save the settings: ${err.message}`
          : "Couldn't save the settings. Check your connection and try again.",
      );
    } finally {
      setSaving(false);
    }
  };

  if (!expanded) {
    const range =
      config.timelineStart != null && config.timelineEnd != null
        ? timelineMode(config) === "standard"
          ? `${config.timelineStart} to ${config.timelineEnd}`
          : `${customDateLabel(config.timelineStart, config)} to ${customDateLabel(config.timelineEnd, config)}`
        : null;
    return (
      <div className="mb-4 flex items-center justify-between gap-3">
        <p className="eyebrow text-muted-foreground">
          {timelineMode(config) === "standard"
            ? "Standard calendar"
            : config.timelineCalendar
              ? "Calendar with its own months"
              : "Custom calendar"}
          {range && <span className="ml-2 normal-case">{range}</span>}
        </p>
        {!readOnly && (
          <Button size="xs" variant="ghost" onClick={() => setExpanded(true)}>
            <Settings />
            Settings
          </Button>
        )}
      </div>
    );
  }

  return (
    <section className="mb-6 space-y-4 rounded-xl border bg-card p-4">
      <h2 className="text-base">Timeline settings</h2>
      <div className="flex gap-2">
        <Button
          size="sm"
          variant={mode === "standard" ? "secondary" : "outline"}
          aria-pressed={mode === "standard"}
          disabled={hasMonths}
          onClick={() => setMode("standard")}
        >
          Standard calendar
        </Button>
        <Button
          size="sm"
          variant={mode === "custom" ? "secondary" : "outline"}
          aria-pressed={mode === "custom"}
          onClick={() => setMode("custom")}
        >
          Custom timeline
        </Button>
      </div>

      {mode === "standard" ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1">
              <Label htmlFor="tl-start" className="text-xs">
                Earliest year
              </Label>
              <Input
                id="tl-start"
                type="number"
                value={start}
                onChange={(e) => set({ start: e.target.value })}
                placeholder="e.g. 2040"
                className="h-8 w-28 text-sm"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="tl-end" className="text-xs">
                Latest year
              </Label>
              <Input
                id="tl-end"
                type="number"
                value={end}
                onChange={(e) => set({ end: e.target.value })}
                placeholder="e.g. 2100"
                className="h-8 w-28 text-sm"
              />
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            Sets the date picker range and the gantt chart bounds.
          </p>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1">
              <Label htmlFor="tl-start" className="text-xs">
                Start value
              </Label>
              <Input
                id="tl-start"
                type="number"
                value={start}
                onChange={(e) => set({ start: e.target.value })}
                placeholder="e.g. 35000"
                className="h-8 w-28 text-sm"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="tl-end" className="text-xs">
                End value
              </Label>
              <Input
                id="tl-end"
                type="number"
                value={end}
                onChange={(e) => set({ end: e.target.value })}
                placeholder="e.g. 36000"
                className="h-8 w-28 text-sm"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="tl-prefix" className="text-xs">
                Label prefix
              </Label>
              <Input
                id="tl-prefix"
                value={prefix}
                onChange={(e) => set({ prefix: e.target.value })}
                placeholder="Year "
                className="h-8 w-24 text-sm"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="tl-suffix" className="text-xs">
                Label suffix
              </Label>
              <Input
                id="tl-suffix"
                value={suffix}
                onChange={(e) => set({ suffix: e.target.value })}
                placeholder=" CE"
                className="h-8 w-24 text-sm"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="tl-before-prefix" className="text-xs">
                Prefix before zero
              </Label>
              <Input
                id="tl-before-prefix"
                value={beforeZeroPrefix}
                onChange={(e) => set({ beforeZeroPrefix: e.target.value })}
                className="h-8 w-24 text-sm"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="tl-before-suffix" className="text-xs">
                Suffix before zero
              </Label>
              <Input
                id="tl-before-suffix"
                value={beforeZeroSuffix}
                onChange={(e) => set({ beforeZeroSuffix: e.target.value })}
                placeholder=" BCE"
                className="h-8 w-24 text-sm"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="tl-zero-side" className="text-xs">
                Year 0
              </Label>
              <Select
                items={zeroSides}
                value={zeroSide}
                disabled={!hasBeforeZeroLabels}
                onValueChange={(side) => {
                  if (side === "before" || side === "after") {
                    set({ zeroSide: side });
                  }
                }}
              >
                <SelectTrigger id="tl-zero-side" className="w-44 text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(zeroSides).map(([side, text]) => (
                    <SelectItem key={side} value={side}>
                      {text}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            Define a numeric range for your world&apos;s timeline. Events use
            values within this range. Set a prefix or suffix before zero to
            count earlier years down from zero, such as 19 BBY before 4 ABY, and
            choose which side year 0 is on.
            {start && !Number.isNaN(parseFloat(start))
              ? ` Dates display as "${customDateLabel(parseFloat(start), draftLabels)}"${
                  end && !Number.isNaN(parseFloat(end))
                    ? ` to "${customDateLabel(parseFloat(end), draftLabels)}"`
                    : ""
                }.`
              : ""}
          </p>
        </>
      )}

      <div className="space-y-1">
        <p className="text-xs font-medium">Months, weeks, and moons</p>
        <p className="text-xs text-muted-foreground">
          {hasMonths
            ? "This world has a calendar of its own, with dates written in its months."
            : "Give your world months, weekdays, seasons, and moons of its own, and write dates in them."}{" "}
          {hasMonths && "To use the standard calendar, remove this one first. "}
          <Link
            href={`/projects/${projectSlug}/timeline/calendar`}
            className="font-medium text-foreground underline decoration-signal/60 underline-offset-[3px]"
          >
            {hasMonths ? "Change the calendar" : "Make a calendar"}
          </Link>
        </p>
      </div>

      <div className="space-y-1">
        {monthsOf(calendar) ? (
          <div className="max-w-64">
            <CalendarDateField
              id="tl-public-until"
              label="Public wiki shows the story up to"
              draft={cutoff}
              calendar={calendar}
              onChange={(draft) => {
                setCutoffUnreadable(draft.unreadable === true);
                set({
                  publicUntil: draft.text,
                  publicUntilWritten: draft.written ?? "",
                });
              }}
            />
          </div>
        ) : (
          <>
            <Label htmlFor="tl-public-until" className="text-xs">
              Public wiki shows the story up to
            </Label>
            <Input
              id="tl-public-until"
              type="number"
              step="any"
              value={publicUntil ?? ""}
              onChange={(e) => set({ publicUntil: e.target.value })}
              className="w-44 text-sm"
              aria-describedby="tl-public-until-hint"
            />
          </>
        )}
        <p id="tl-public-until-hint" className="text-xs text-muted-foreground">
          Leave empty to show everything. With a date, the public wiki leaves
          out events, status changes, names, relationships, and characters born
          after it, and the lore and scenes tied to later events, and shows each
          entity by the name it had then. Anything without a date, such as
          undated lore or scenes, still shows. Your workspace and AI tools still
          see everything. Text you write is shown as written, so a page that
          names a later event still names it.
          {mode === "custom" &&
          !hasMonths &&
          publicUntil &&
          !Number.isNaN(parseFloat(publicUntil))
            ? ` The wiki will show the story up to ${customDateLabel(parseFloat(publicUntil), draftLabels)}.`
            : ""}
        </p>
      </div>

      <div
        role="group"
        aria-labelledby="tl-map-range-label"
        className="space-y-1"
      >
        <p id="tl-map-range-label" className="text-xs font-medium">
          Relationship map opens at
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            aria-label="Relationship map opens from"
            aria-describedby="tl-map-range-hint"
            type="number"
            step="any"
            value={mapFrom ?? ""}
            onChange={(e) => set({ mapFrom: e.target.value })}
            className="w-28 text-sm"
          />
          <span className="text-xs text-muted-foreground">to</span>
          <Input
            aria-label="Relationship map opens to"
            aria-describedby="tl-map-range-hint"
            type="number"
            step="any"
            value={mapTo ?? ""}
            onChange={(e) => set({ mapTo: e.target.value })}
            className="w-28 text-sm"
          />
        </div>
        <p id="tl-map-range-hint" className="text-xs text-muted-foreground">
          {mode === "custom" ? "Values" : "Years"} the relationship map&apos;s
          time slider shows when it opens, in your workspace and on the public
          wiki, so a few far-off events don&apos;t squash the rest. Leave both
          empty to show the whole timeline. Readers can still zoom or show
          everything.
          {mapRangeOf({ mapFrom, mapTo }) === undefined
            ? " The start must come before the end."
            : ""}
        </p>
      </div>

      {showRestored && <RestoredDraftNote />}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      <div className="flex gap-2">
        <Button
          size="sm"
          onClick={handleSave}
          disabled={
            saving ||
            cutoffUnreadable ||
            (mode === "custom" && !hasMonths && (!start || !end)) ||
            mapRangeOf({ mapFrom, mapTo }) === undefined
          }
        >
          {saving ? "Saving..." : "Save"}
        </Button>
        {isConfigured && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              reset();
              setExpanded(false);
            }}
          >
            Cancel
          </Button>
        )}
      </div>
    </section>
  );
}
