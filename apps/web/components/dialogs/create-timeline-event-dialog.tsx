"use client";

import { useEffect, useState } from "react";
import { EventLocationField } from "@/components/maps/event-location-field";
import { EventParticipantsField } from "@/components/event-participants-field";
import { api } from "@/lib/api";
import { useDialogCloseGuard } from "@/lib/unsaved-changes";
import { EMPTY_SECTIONED_TEXT, sectionsToCreate } from "@/lib/text-sections";
import { Button } from "@loreum/ui/button";
import { WhoKnows } from "@/components/knowledge/who-knows";
import { knowledgeToSave, KNOWN_TO_EVERYONE } from "@/lib/knowledge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@loreum/ui/dialog";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import { ReferenceTextarea } from "@/components/references/reference-textarea";
import { DatePicker } from "@loreum/ui/date-picker";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loreum/ui/select";
import type { Era, TimelineEvent } from "@loreum/types";
import { SIGNIFICANCE_LABELS } from "@/lib/timeline-style";
import { ApiError } from "@/lib/api";
import { unreadableDateMessage } from "@/components/calendar-date-field";
import {
  customDateLabel,
  formatEraRange,
  formatIsoDate,
  isoDateToPickerValue,
  type TimelineConfig,
} from "@/lib/timeline-dates";

interface CreateTimelineEventDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectSlug: string;
  onCreated: (event: TimelineEvent) => void;
  /** Starting name, e.g. text typed into a picker. Read on mount only. */
  initialName?: string;
}

export function CreateTimelineEventDialog({
  open,
  onOpenChange,
  projectSlug,
  onCreated,
  initialName,
}: CreateTimelineEventDialogProps) {
  const [name, setName] = useState(initialName ?? "");
  const [date, setDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [dateValue, setDateValue] = useState("");
  const [endDateValue, setEndDateValue] = useState("");
  const [description, setDescription] = useState(EMPTY_SECTIONED_TEXT);
  const [significance, setSignificance] = useState("moderate");
  const [eraSlug, setEraSlug] = useState("");
  const [locationSlug, setLocationSlug] = useState("");
  const [entitySlugs, setEntitySlugs] = useState<string[]>([]);
  const [knowledge, setKnowledge] = useState(KNOWN_TO_EVERYONE);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Which date pickers hold text that is not a date. Only the pickers set
  // these, so they always match what the fields show.
  const [unreadable, setUnreadable] = useState({ start: false, end: false });

  const [eras, setEras] = useState<Era[]>([]);
  const [config, setConfig] = useState<TimelineConfig | null>(null);

  useEffect(() => {
    if (open) {
      Promise.all([
        api<Era[]>(`/projects/${projectSlug}/timeline/eras`),
        api<TimelineConfig>(`/projects/${projectSlug}/timeline-config`),
      ])
        .then(([e, c]) => {
          setEras(e);
          setConfig(c);
        })
        .catch(() => {});
    }
  }, [open, projectSlug]);

  const reset = () => {
    setName(initialName ?? "");
    setDate("");
    setEndDate("");
    setDateValue("");
    setEndDateValue("");
    setDescription(EMPTY_SECTIONED_TEXT);
    setSignificance("moderate");
    setEraSlug("");
    setLocationSlug("");
    setEntitySlugs([]);
    setKnowledge(KNOWN_TO_EVERYONE);
    setError(null);
  };
  const dirty =
    name !== (initialName ?? "") ||
    date !== "" ||
    endDate !== "" ||
    dateValue !== "" ||
    endDateValue !== "" ||
    unreadable.start ||
    unreadable.end ||
    description.text !== "" ||
    significance !== "moderate" ||
    eraSlug !== "" ||
    locationSlug !== "" ||
    entitySlugs.length > 0 ||
    knowledge.secret ||
    knowledge.grants !== null;
  const guardedOpenChange = useDialogCloseGuard(
    open,
    dirty,
    onOpenChange,
    reset,
  );

  // Auto-fill date label from dateValue + config
  const formatDateLabel = (val: string) => {
    const value = parseFloat(val);
    if (!config || Number.isNaN(value)) return "";
    return customDateLabel(value, config).trim();
  };

  const handleDateValueChange = (val: string) => {
    setDateValue(val);
    if (val && !date) {
      setDate(formatDateLabel(val));
    }
  };

  // Auto-select era based on dateValue
  useEffect(() => {
    if (!dateValue || eraSlug) return;
    const num = parseFloat(dateValue);
    if (isNaN(num)) return;
    const matchingEra = eras.find(
      (e) => num >= e.startDate && num <= e.endDate,
    );
    if (matchingEra) setEraSlug(matchingEra.slug);
  }, [dateValue, eras, eraSlug]);

  const isStandard = config?.timelineMode === "standard";

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isStandard && (unreadable.start || unreadable.end)) {
      // The field keeps its last date while its text is not one; saving that
      // date would drop what the author typed.
      const field = unreadable.start ? "start" : "end";
      setError(unreadableDateMessage(`${field} date`));
      document
        .getElementById(field === "start" ? "te-date" : "te-end-date")
        ?.focus();
      return;
    }
    if (!name.trim() || !date.trim()) return;

    setSubmitting(true);
    setError(null);

    const numericDate = dateValue ? parseFloat(dateValue) : undefined;
    const numericEndDate = endDateValue ? parseFloat(endDateValue) : undefined;

    try {
      const event = await api<TimelineEvent>(
        `/projects/${projectSlug}/timeline`,
        {
          method: "POST",
          body: JSON.stringify({
            name: name.trim(),
            date: date.trim(),
            dateValue: numericDate,
            endDate: endDate.trim() || undefined,
            endDateValue: numericEndDate,
            description: description.text.trim() || undefined,
            ...sectionsToCreate({ description }),
            significance,
            eraSlug: eraSlug || undefined,
            locationSlug: locationSlug || undefined,
            entitySlugs: entitySlugs.length > 0 ? entitySlugs : undefined,
            secret: knowledge.secret,
            ...knowledgeToSave(knowledge.grants),
          }),
        },
      );
      reset();
      onCreated(event);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? `Couldn't create the event: ${err.message}`
          : "Couldn't create the event. Check your connection and try again.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const isCustom = config?.timelineMode === "custom";
  const hasCustomRange =
    isCustom && config?.timelineStart != null && config?.timelineEnd != null;

  return (
    <Dialog open={open} onOpenChange={guardedOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-3xl">
        <form onSubmit={handleSubmit}>
          <DialogHeader>
            <DialogTitle>New timeline event</DialogTitle>
            <DialogDescription>
              Add an event to your world&apos;s history
            </DialogDescription>
          </DialogHeader>

          <div className="mt-4 space-y-4">
            <div className="space-y-2">
              <Label htmlFor="te-name">Name</Label>
              <Input
                id="te-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Battle of Helm's Deep"
                autoFocus
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              {isStandard ? (
                <>
                  <div className="min-w-0 space-y-2">
                    <Label htmlFor="te-date">Start date</Label>
                    <DatePicker
                      id="te-date"
                      value={isoDateToPickerValue(date)}
                      onChange={(d) =>
                        setDate(d ? formatIsoDate(d.getTime()) : "")
                      }
                      onUnreadableChange={(start) =>
                        setUnreadable((current) => ({ ...current, start }))
                      }
                      className="w-full"
                      minYear={config?.timelineStart ?? undefined}
                      maxYear={config?.timelineEnd ?? undefined}
                    />
                  </div>
                  <div className="min-w-0 space-y-2">
                    <Label htmlFor="te-end-date">
                      End date{" "}
                      <span className="font-normal text-muted-foreground">
                        (optional)
                      </span>
                    </Label>
                    <DatePicker
                      id="te-end-date"
                      value={isoDateToPickerValue(endDate)}
                      onChange={(d) =>
                        setEndDate(d ? formatIsoDate(d.getTime()) : "")
                      }
                      onUnreadableChange={(end) =>
                        setUnreadable((current) => ({ ...current, end }))
                      }
                      className="w-full"
                      placeholder="Single point"
                      minYear={config?.timelineStart ?? undefined}
                      maxYear={config?.timelineEnd ?? undefined}
                    />
                  </div>
                </>
              ) : (
                <>
                  {hasCustomRange && (
                    <>
                      <div className="min-w-0 space-y-2">
                        <Label htmlFor="te-datevalue">Start value</Label>
                        <Input
                          id="te-datevalue"
                          type="number"
                          value={dateValue}
                          onChange={(e) =>
                            handleDateValueChange(e.target.value)
                          }
                          placeholder={`${config!.timelineStart}`}
                        />
                      </div>
                      <div className="min-w-0 space-y-2">
                        <Label htmlFor="te-enddatevalue">
                          End value{" "}
                          <span className="font-normal text-muted-foreground">
                            (optional)
                          </span>
                        </Label>
                        <Input
                          id="te-enddatevalue"
                          type="number"
                          value={endDateValue}
                          onChange={(e) => setEndDateValue(e.target.value)}
                          placeholder="Single point"
                        />
                      </div>
                    </>
                  )}
                  <div className="min-w-0 space-y-2">
                    <Label htmlFor="te-date">Date label</Label>
                    <Input
                      id="te-date"
                      value={date}
                      onChange={(e) => setDate(e.target.value)}
                      placeholder={
                        hasCustomRange
                          ? formatDateLabel("35421") || "e.g. Year 35421"
                          : "Any format"
                      }
                    />
                  </div>
                </>
              )}
              <div className="min-w-0 space-y-2">
                <Label>Significance</Label>
                <Select
                  items={SIGNIFICANCE_LABELS}
                  value={significance}
                  onValueChange={(v) => v && setSignificance(v)}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="minor">Minor</SelectItem>
                    <SelectItem value="moderate">Moderate</SelectItem>
                    <SelectItem value="major">Major</SelectItem>
                    <SelectItem value="critical">Critical</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {eras.length > 0 && (
                // Pairs with Significance in standard mode; custom mode has an
                // odd number of fields before it, so it takes a full row.
                <div
                  className={
                    isStandard
                      ? "min-w-0 space-y-2"
                      : "min-w-0 space-y-2 sm:col-span-2"
                  }
                >
                  <Label>Era</Label>
                  <Select
                    items={Object.fromEntries(
                      eras.map((era) => [era.slug, era.name]),
                    )}
                    value={eraSlug}
                    onValueChange={(v) => setEraSlug(v ?? "")}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="Select era (optional)" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={null}>None</SelectItem>
                      {eras.map((era) => (
                        <SelectItem key={era.slug} value={era.slug}>
                          <div className="flex items-center gap-2">
                            {era.color && (
                              <div
                                className="h-2 w-2 rounded-full"
                                style={{ backgroundColor: era.color }}
                              />
                            )}
                            {era.name}
                            {config && (
                              <span className="text-muted-foreground">
                                {formatEraRange(era, config)}
                              </span>
                            )}
                          </div>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>

            <EventLocationField
              id="te-location"
              projectSlug={projectSlug}
              value={locationSlug}
              onChange={setLocationSlug}
            />

            <EventParticipantsField
              id="te-entities"
              projectSlug={projectSlug}
              value={entitySlugs}
              onChange={setEntitySlugs}
              linked={[]}
            />

            <div className="space-y-2">
              <Label htmlFor="te-desc">Description</Label>
              <ReferenceTextarea
                projectSlug={projectSlug}
                id="te-desc"
                value={description.text}
                sections={description.sections}
                onValueChange={(text, sections) =>
                  setDescription((current) => ({ ...current, text, sections }))
                }
                placeholder="What happened..."
                rows={3}
              />
            </div>
            <WhoKnows
              id="te-secret"
              projectSlug={projectSlug}
              kind="event"
              recordId={null}
              value={knowledge}
              onChange={setKnowledge}
            />
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
          </div>

          <DialogFooter className="mt-4">
            <Button
              type="submit"
              disabled={submitting || !name.trim() || !date.trim()}
            >
              {submitting ? "Creating..." : "Create"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
