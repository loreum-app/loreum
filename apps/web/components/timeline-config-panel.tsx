"use client";

import { useState } from "react";
import { api, ApiError } from "@/lib/api";
import { Button } from "@loreum/ui/button";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import { Settings } from "lucide-react";
import {
  customDateLabel,
  timelineMode,
  type TimelineConfig,
} from "@/lib/timeline-dates";

interface TimelineConfigPanelProps {
  projectSlug: string;
  config: TimelineConfig;
  onSaved: (config: TimelineConfig) => void;
}

/** The calendar a project's timeline uses, shown as a summary line that expands into a form. */
export function TimelineConfigPanel({
  projectSlug,
  config,
  onSaved,
}: TimelineConfigPanelProps) {
  const isConfigured =
    timelineMode(config) === "standard" ||
    (config.timelineStart != null && config.timelineEnd != null);

  const [expanded, setExpanded] = useState(!isConfigured);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [mode, setMode] = useState(timelineMode(config));
  const [start, setStart] = useState(
    config.timelineStart != null ? String(config.timelineStart) : "",
  );
  const [end, setEnd] = useState(
    config.timelineEnd != null ? String(config.timelineEnd) : "",
  );
  const [prefix, setPrefix] = useState(config.timelineLabelPrefix ?? "");
  const [suffix, setSuffix] = useState(config.timelineLabelSuffix ?? "");
  const [beforeZeroPrefix, setBeforeZeroPrefix] = useState(
    config.timelineBeforeZeroPrefix ?? "",
  );
  const [beforeZeroSuffix, setBeforeZeroSuffix] = useState(
    config.timelineBeforeZeroSuffix ?? "",
  );
  const draftLabels = {
    timelineLabelPrefix: prefix || null,
    timelineLabelSuffix: suffix || null,
    timelineBeforeZeroPrefix: beforeZeroPrefix || null,
    timelineBeforeZeroSuffix: beforeZeroSuffix || null,
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      const saved = await api<TimelineConfig>(
        `/projects/${projectSlug}/timeline-config`,
        {
          method: "PUT",
          body: JSON.stringify({
            timelineMode: mode,
            timelineStart: start ? parseFloat(start) : null,
            timelineEnd: end ? parseFloat(end) : null,
            timelineLabelPrefix: mode === "custom" ? prefix || null : null,
            timelineLabelSuffix: mode === "custom" ? suffix || null : null,
            timelineBeforeZeroPrefix:
              mode === "custom" ? beforeZeroPrefix || null : null,
            timelineBeforeZeroSuffix:
              mode === "custom" ? beforeZeroSuffix || null : null,
          }),
        },
      );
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
            : "Custom calendar"}
          {range && <span className="ml-2 normal-case">{range}</span>}
        </p>
        <Button size="xs" variant="ghost" onClick={() => setExpanded(true)}>
          <Settings />
          Settings
        </Button>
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
                onChange={(e) => setStart(e.target.value)}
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
                onChange={(e) => setEnd(e.target.value)}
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
                onChange={(e) => setStart(e.target.value)}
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
                onChange={(e) => setEnd(e.target.value)}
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
                onChange={(e) => setPrefix(e.target.value)}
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
                onChange={(e) => setSuffix(e.target.value)}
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
                onChange={(e) => setBeforeZeroPrefix(e.target.value)}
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
                onChange={(e) => setBeforeZeroSuffix(e.target.value)}
                placeholder=" BCE"
                className="h-8 w-24 text-sm"
              />
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            Define a numeric range for your world&apos;s timeline. Events use
            values within this range. Set a prefix or suffix before zero to
            count earlier years down from zero, such as 19 BBY before 4 ABY.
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

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      <div className="flex gap-2">
        <Button
          size="sm"
          onClick={handleSave}
          disabled={saving || (mode === "custom" && (!start || !end))}
        >
          {saving ? "Saving..." : "Save"}
        </Button>
        {isConfigured && (
          <Button size="sm" variant="ghost" onClick={() => setExpanded(false)}>
            Cancel
          </Button>
        )}
      </div>
    </section>
  );
}
