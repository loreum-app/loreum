"use client";

import { useState, useEffect, useRef } from "react";
import { useUnsavedChangesGuard } from "@/lib/unsaved-changes";
import { api, ApiError } from "@/lib/api";
import { clearRecordDrafts } from "@/lib/drafts";
import {
  EMPTY_SECTIONED_TEXT,
  sectionedText,
  sectionsOf,
  sectionsToSave,
  type SectionedText,
} from "@/lib/text-sections";
import { Button } from "@loreum/ui/button";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import { ReferenceTextarea } from "@/components/references/reference-textarea";
import { LinkedFromSection } from "@/components/references/linked-from";
import { WorkspaceComments } from "@/components/comments/workspace-comments";
import { EventLocationField } from "@/components/maps/event-location-field";
import { EventParticipantsField } from "@/components/event-participants-field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loreum/ui/select";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetFooter,
} from "@loreum/ui/sheet";
import { Trash2 } from "lucide-react";
import type { Era, TimelineEvent } from "@loreum/types";
import { SIGNIFICANCE_LABELS } from "@/lib/timeline-style";
import { LiveRecordForm } from "@/components/live/live-record";
import { EditConflicts } from "@/components/workspace/edit-conflicts";
import { EVENT_NAMES } from "@/lib/live/event-names";
import { secretText, wordsOf } from "@/lib/live/use-meanwhile";
import { useRecordForm } from "@/lib/live/use-record-form";
import { DeleteEventDialog } from "@/components/delete-event-dialog";
import {
  checkEventDeletion,
  type EventDeletionCheck,
} from "@/lib/event-deletion";
import { WhoKnows } from "@/components/knowledge/who-knows";
import { knowledgeToSave, type GrantsChange } from "@/lib/knowledge";
import { unreadableDateMessage } from "@/components/calendar-date-field";
import { EventDateInput } from "@/components/calendar/event-date-input";
import {
  chartCalendar,
  type ChartCalendar,
} from "@/lib/timeline-chart/calendar";
import type { TimelineConfig } from "@/lib/timeline-dates";
import { monthsOf } from "@/lib/world-dates";

/** The form's fields as the event stores them, for the unsaved-changes check. */
interface EventSheetFields {
  name: string;
  date: string;
  endDate: string;
  dateValue: string;
  endDateValue: string;
  dateWritten: string;
  endDateWritten: string;
  description: SectionedText;
  significance: string;
  eraSlug: string;
  locationSlug: string;
  travelledFromSlug: string;
  entitySlugs: string[];
  secret: boolean;
}

function storedFields(event: TimelineEvent): EventSheetFields {
  return {
    name: event.name,
    date: event.date,
    endDate: event.endDate ?? "",
    dateValue: event.dateValue != null ? String(event.dateValue) : "",
    endDateValue: event.endDateValue != null ? String(event.endDateValue) : "",
    dateWritten: event.dateWritten ?? "",
    endDateWritten: event.endDateWritten ?? "",
    description: sectionedText(event.description, sectionsOf(event)),
    significance: event.significance,
    eraSlug: event.era?.slug ?? "",
    locationSlug: event.location?.slug ?? "",
    travelledFromSlug: event.travelledFrom?.slug ?? "",
    entitySlugs: event.entities.map((link) => link.entity.slug),
    secret: event.secret,
  };
}

/**
 * What the author wrote as the event's dates. A standard calendar needs it
 * only for a date that names a month or a year, or did until this save.
 */
function writtenFields(
  values: EventSheetFields,
  record: TimelineEvent,
  calendar: ChartCalendar | null,
) {
  const always = !!calendar?.months;
  return {
    ...((always || values.dateWritten || record.dateWritten) && {
      dateWritten: values.dateWritten || null,
    }),
    ...((always || values.endDateWritten || record.endDateWritten) && {
      endDateWritten: values.endDateWritten || null,
    }),
  };
}

const CONFLICT_LABELS = {
  name: "Name",
  date: "Date",
  endDate: "End date",
  dateValue: "Start value",
  endDateValue: "End value",
  dateWritten: "Start date",
  endDateWritten: "End date",
  description: "Description",
  significance: "Significance",
  eraSlug: "Era",
  locationSlug: "Location",
  travelledFromSlug: "Travelled from",
  entitySlugs: "Taking part",
  secret: "Who knows this?",
};

interface EditTimelineEventSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectSlug: string;
  event: TimelineEvent | null;
  onUpdated: (event: TimelineEvent) => void;
  onDeleted: (id: string) => void;
}

export function EditTimelineEventSheet({
  open,
  onOpenChange,
  projectSlug,
  event,
  onUpdated,
  onDeleted,
}: EditTimelineEventSheetProps) {
  const [name, setName] = useState("");
  const [date, setDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [dateValue, setDateValue] = useState("");
  const [endDateValue, setEndDateValue] = useState("");
  const [dateWritten, setDateWritten] = useState("");
  const [endDateWritten, setEndDateWritten] = useState("");
  const [description, setDescription] = useState(EMPTY_SECTIONED_TEXT);
  const [significance, setSignificance] = useState("moderate");
  const [eraSlug, setEraSlug] = useState("");
  const [locationSlug, setLocationSlug] = useState("");
  const [travelledFromSlug, setTravelledFromSlug] = useState("");
  const [entitySlugs, setEntitySlugs] = useState<string[]>([]);
  const [secret, setSecret] = useState(false);
  const [grants, setGrants] = useState<GrantsChange | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deletionCheck, setDeletionCheck] =
    useState<EventDeletionCheck>("loading");
  // Counts the checks, so a late answer to an earlier one is dropped.
  const latestCheck = useRef(0);
  const [error, setError] = useState<string | null>(null);
  // Which date pickers hold text that is not a date. Only the pickers set
  // these, so they always match what the fields show.
  const [unreadable, setUnreadable] = useState({ start: false, end: false });

  const [eras, setEras] = useState<Era[]>([]);
  const [config, setConfig] = useState<TimelineConfig | null>(null);

  const fields: EventSheetFields = {
    name,
    date,
    endDate,
    dateValue,
    endDateValue,
    dateWritten,
    endDateWritten,
    description,
    significance,
    eraSlug,
    locationSlug,
    travelledFromSlug,
    entitySlugs,
    secret,
  };
  const calendar = config && chartCalendar(config);
  // Null in a custom calendar that counts in plain numbers.
  const months = calendar && monthsOf(calendar) ? calendar : null;
  const setFields = (from: EventSheetFields) => {
    setName(from.name);
    setDate(from.date);
    setEndDate(from.endDate);
    setDateValue(from.dateValue);
    setEndDateValue(from.endDateValue);
    setDateWritten(from.dateWritten);
    setEndDateWritten(from.endDateWritten);
    setDescription(from.description);
    setSignificance(from.significance);
    setEraSlug(from.eraSlug);
    setLocationSlug(from.locationSlug);
    setTravelledFromSlug(from.travelledFromSlug);
    setEntitySlugs(from.entitySlugs);
    setSecret(from.secret);
  };
  const form = useRecordForm<EventSheetFields, TimelineEvent>({
    record: event,
    read: ({ id }) =>
      api<TimelineEvent>(`/projects/${projectSlug}/timeline/${id}`),
    valuesOf: storedFields,
    values: fields,
    setValues: setFields,
    words: wordsOf(CONFLICT_LABELS, {
      significance: (value) =>
        SIGNIFICANCE_LABELS[value as TimelineEvent["significance"]],
      eraSlug: (value) =>
        eras.find((era) => era.slug === value)?.name ?? undefined,
      secret: secretText,
    }),
    names: EVENT_NAMES,
  });
  const stored = form.opened;
  const dirty =
    stored !== null &&
    (JSON.stringify(fields) !== JSON.stringify(stored) ||
      grants !== null ||
      (months !== null && (unreadable.start || unreadable.end)));

  const resetFields = (from: EventSheetFields) => {
    setFields(from);
    setGrants(null);
  };

  const openOn = useRef((opened: TimelineEvent) => {
    resetFields(storedFields(opened));
    form.begin(opened);
  });
  useEffect(() => {
    if (event) openOn.current(event);
  }, [event]);

  const leave = useUnsavedChangesGuard(open && dirty, () => {
    if (event) openOn.current(event);
  });

  /** Closes the sheet, asking first when the form has unsaved changes. */
  const handleOpenChange = (next: boolean) => {
    if (next) onOpenChange(true);
    else leave(() => onOpenChange(false));
  };

  useEffect(() => {
    if (open) {
      api<Era[]>(`/projects/${projectSlug}/timeline/eras`)
        .then(setEras)
        .catch(() => setEras([]));
      api<TimelineConfig>(`/projects/${projectSlug}/timeline-config`)
        .then(setConfig)
        .catch(() => {});
    }
  }, [open, projectSlug]);

  if (!event) return null;

  const handleSave = async () => {
    if (months && (unreadable.start || unreadable.end)) {
      // The field keeps its last date while its text is not one; saving that
      // date would drop what the author typed.
      const field = unreadable.start ? "start" : "end";
      setError(unreadableDateMessage(`${field} date`, months));
      document
        .getElementById(field === "start" ? "edit-te-date" : "edit-te-end-date")
        ?.focus();
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const saved = await form.save(async ({ values, record, checked }) => {
        const update = {
          name: values.name.trim(),
          date: values.date.trim(),
          dateValue: values.dateValue
            ? parseFloat(values.dateValue)
            : undefined,
          endDate: values.endDate.trim() || null,
          endDateValue: values.endDateValue
            ? parseFloat(values.endDateValue)
            : months?.months
              ? null
              : undefined,
          ...writtenFields(values, record, months),
          description: values.description.text.trim() || null,
          ...sectionsToSave("description", values.description),
          significance: values.significance,
          // An empty slug clears the era.
          eraSlug: values.eraSlug,
          locationSlug: values.locationSlug || null,
          travelledFromSlug: values.travelledFromSlug || null,
          // Sent only when changed: the list replaces the event's links.
          ...(values.entitySlugs.join() !==
            storedFields(record).entitySlugs.join() && {
            entitySlugs: values.entitySlugs,
          }),
          secret: values.secret,
          ...knowledgeToSave(grants),
        };
        const updated = await api<TimelineEvent>(
          `/projects/${projectSlug}/timeline/${event.id}`,
          { method: "PATCH", body: JSON.stringify(checked(update)) },
        );
        setGrants(null);
        onUpdated(updated);
      });
      if (saved) onOpenChange(false);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? `Couldn't save: ${err.message}`
          : "Couldn't save. Check your connection and try again.",
      );
    } finally {
      setSaving(false);
    }
  };

  const askToDelete = async () => {
    latestCheck.current += 1;
    const asked = latestCheck.current;
    setDeletionCheck("loading");
    setConfirmingDelete(true);
    const check = await checkEventDeletion(projectSlug, event.id);
    if (asked === latestCheck.current) setDeletionCheck(check);
  };

  const handleDelete = async () => {
    await api(`/projects/${projectSlug}/timeline/${event.id}`, {
      method: "DELETE",
    });
    clearRecordDrafts([event.id]);
    onDeleted(event.id);
    onOpenChange(false);
  };

  return (
    <Sheet open={open} onOpenChange={handleOpenChange}>
      <SheetContent>
        <LiveRecordForm model="TimelineEvent" id={event.id}>
          {(others) => (
            <>
              <SheetHeader>
                <div className="flex min-h-6 flex-wrap items-center justify-between gap-x-3 pr-8">
                  <SheetTitle>Edit timeline event</SheetTitle>
                  {others}
                </div>
              </SheetHeader>

              <div className="mt-6 space-y-4 px-4">
                <div className="space-y-2">
                  <Label htmlFor="edit-te-name">Name</Label>
                  <Input
                    id="edit-te-name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </div>
                {months ? (
                  <>
                    <div className="space-y-2">
                      <Label htmlFor="edit-te-date">Start date</Label>
                      <EventDateInput
                        id="edit-te-date"
                        value={{ date, dateValue, dateWritten }}
                        calendar={months}
                        onChange={(next) => {
                          setDate(next.date);
                          setDateValue(next.dateValue);
                          setDateWritten(next.dateWritten);
                        }}
                        onUnreadableChange={(start) =>
                          setUnreadable((current) => ({ ...current, start }))
                        }
                        openAtYear={config?.timelineStart}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="edit-te-end-date">
                        End date{" "}
                        <span className="text-muted-foreground font-normal">
                          (optional)
                        </span>
                      </Label>
                      <EventDateInput
                        id="edit-te-end-date"
                        value={{
                          date: endDate,
                          dateValue: endDateValue,
                          dateWritten: endDateWritten,
                        }}
                        calendar={months}
                        onChange={(next) => {
                          setEndDate(next.date);
                          setEndDateValue(next.dateValue);
                          setEndDateWritten(next.dateWritten);
                        }}
                        onUnreadableChange={(end) =>
                          setUnreadable((current) => ({ ...current, end }))
                        }
                        placeholder="Single point"
                        openAtYear={config?.timelineStart}
                      />
                    </div>
                  </>
                ) : (
                  <>
                    <div className="space-y-2">
                      <Label htmlFor="edit-te-datevalue">Start value</Label>
                      <Input
                        id="edit-te-datevalue"
                        type="number"
                        value={dateValue}
                        onChange={(e) => setDateValue(e.target.value)}
                        placeholder="35421"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="edit-te-enddatevalue">End value</Label>
                      <Input
                        id="edit-te-enddatevalue"
                        type="number"
                        value={endDateValue}
                        onChange={(e) => setEndDateValue(e.target.value)}
                        placeholder="Optional"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="edit-te-date">Date label</Label>
                      <Input
                        id="edit-te-date"
                        value={date}
                        onChange={(e) => setDate(e.target.value)}
                      />
                    </div>
                  </>
                )}
                <div className="space-y-2">
                  <Label>Significance</Label>
                  <Select
                    items={SIGNIFICANCE_LABELS}
                    value={significance}
                    onValueChange={(v) => v && setSignificance(v)}
                  >
                    <SelectTrigger>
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
                  <div className="space-y-2">
                    <Label>Era</Label>
                    <Select
                      items={Object.fromEntries(
                        eras.map((era) => [era.slug, era.name]),
                      )}
                      value={eraSlug}
                      onValueChange={(v) => setEraSlug(v ?? "")}
                    >
                      <SelectTrigger>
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
                            </div>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}

                {/* Only a journey, recorded on a map, has a travelled-from place;
              clearing it makes the event an ordinary one. */}
                {stored?.travelledFromSlug && (
                  <EventLocationField
                    id="edit-te-travelled-from"
                    projectSlug={projectSlug}
                    label="Travelled from"
                    placeholder="Where the journey leaves from..."
                    value={travelledFromSlug}
                    onChange={setTravelledFromSlug}
                  />
                )}

                <EventLocationField
                  id="edit-te-location"
                  projectSlug={projectSlug}
                  label={stored?.travelledFromSlug ? "Arrives at" : "Location"}
                  value={locationSlug}
                  onChange={setLocationSlug}
                />

                <EventParticipantsField
                  id="edit-te-entities"
                  projectSlug={projectSlug}
                  value={entitySlugs}
                  onChange={setEntitySlugs}
                  linked={event.entities.map((link) => link.entity)}
                  journey={Boolean(stored?.travelledFromSlug)}
                />

                <div className="space-y-2">
                  <Label htmlFor="edit-te-desc">Description</Label>
                  <ReferenceTextarea
                    projectSlug={projectSlug}
                    id="edit-te-desc"
                    value={description.text}
                    sections={description.sections}
                    onValueChange={(text, sections) =>
                      setDescription((current) => ({
                        ...current,
                        text,
                        sections: current.sections && sections,
                      }))
                    }
                    rows={6}
                  />
                </div>
                <WhoKnows
                  id="edit-te-secret"
                  projectSlug={projectSlug}
                  kind="event"
                  recordId={event.id}
                  value={{ secret, grants }}
                  onChange={(next) => {
                    setSecret(next.secret);
                    setGrants(next.grants);
                  }}
                />
                <EditConflicts conflicts={form.conflicts} />
                {error && (
                  <p role="alert" className="text-sm text-destructive">
                    {error}
                  </p>
                )}
                <LinkedFromSection
                  projectSlug={projectSlug}
                  targetModel="TimelineEvent"
                  targetId={event.id}
                />
                <WorkspaceComments
                  projectSlug={projectSlug}
                  targetModel="TimelineEvent"
                  targetId={event.id}
                />
              </div>

              <SheetFooter className="mt-6 flex justify-between px-4">
                <Button
                  variant="destructive"
                  size="sm"
                  onClick={() => void askToDelete()}
                >
                  <Trash2 />
                  Delete
                </Button>
                <Button
                  onClick={handleSave}
                  disabled={saving || form.conflicts.length > 0}
                >
                  {saving ? "Saving..." : "Save"}
                </Button>
              </SheetFooter>
            </>
          )}
        </LiveRecordForm>
      </SheetContent>
      <DeleteEventDialog
        open={confirmingDelete}
        onOpenChange={setConfirmingDelete}
        event={event}
        check={deletionCheck}
        onConfirm={handleDelete}
      />
    </Sheet>
  );
}
