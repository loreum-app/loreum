"use client";

import { useBreadcrumbLabel } from "@/lib/breadcrumb-labels";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useRouteParams } from "@/lib/use-route-params";
import {
  useProject,
  useWorldReadOnly,
  WhenWritable,
} from "@/lib/project-context";
import Link from "next/link";
import { closestCenter, DndContext, type DragEndEvent } from "@dnd-kit/core";
import {
  SortableContext,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { Button } from "@loreum/ui/button";
import { Combobox } from "@loreum/ui/combobox";
import { DropdownMenuItem } from "@loreum/ui/dropdown-menu";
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
  FileText,
  Milestone,
  Pencil,
  Plus,
  Quote,
  Trash2,
  X,
} from "lucide-react";
import { api, ApiError } from "@/lib/api";
import {
  adoptDraft,
  clearDraft,
  clearRecordDrafts,
  draftKey,
  restoreDraftOf,
  useRestoredDraft,
  useStoredDraft,
} from "@/lib/drafts";
import { RestoredDraftNote } from "@/components/restored-draft-note";
import { moveBy, moveItem } from "@/lib/storyboard";
import { useOptimisticOrder } from "@/lib/use-optimistic-order";
import { useUnsavedChangesGuard } from "@/lib/unsaved-changes";
import { usePickerCreate } from "@/components/dialogs/picker-create-dialog";
import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog";
import { HistorySection } from "@/components/history-section";
import { LoadFailure } from "@/components/load-failure";
import { InlineReferences } from "@/components/references/inline-references";
import { ReferenceTextarea } from "@/components/references/reference-textarea";
import { EntityRecord } from "@/components/workspace/entity-record";
import { SignalPanel } from "@/components/signal-panel";
import { WorkspaceSection } from "@/components/workspace/section";
import { sectionDraftKey } from "@/components/workspace/section-edit";
import { RecordHeader } from "@/components/storyboard/record-header";
import { RecordTextSection } from "@/components/storyboard/record-text-section";
import {
  DragHandle,
  reorderAnnouncements,
  reorderInstructions,
  RowMenu,
  SortableRow,
  useReorderSensors,
} from "@/components/storyboard/sortable";

interface PlotPoint {
  id: string;
  sequenceNumber: number;
  title: string;
  description: string | null;
  label: string | null;
  scene: { id: string; title: string | null } | null;
  timelineEvent: { id: string; name: string; date: string } | null;
  entities: {
    entity: { id: string; name: string; slug: string; type: string };
  }[];
  location: { id: string; name: string; slug: string; type: string } | null;
}

interface Plotline {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  thematicStatement: string | null;
  sortOrder: number;
  parentPlotline: { id: string; name: string; slug: string } | null;
  childPlotlines: { id: string; name: string; slug: string }[];
  plotPoints: PlotPoint[];
}

interface EntityOption {
  id: string;
  name: string;
  slug: string;
  type: string;
}

interface TimelineOption {
  id: string;
  name: string;
  date: string;
}

const PLOT_POINT_TYPES = [
  "hook",
  "inciting incident",
  "first plot point",
  "rising action",
  "midpoint",
  "second plot point",
  "crisis",
  "climax",
  "resolution",
  "denouement",
];

const ENTITY_ROUTE: Record<string, string> = {
  CHARACTER: "characters",
  LOCATION: "locations",
  ORGANIZATION: "organizations",
};

interface PointFormValues {
  title: string;
  description: string;
  label: string;
  entitySlugs: string[];
  locationSlug: string;
  timelineEventId: string;
}

const emptyPoint: PointFormValues = {
  title: "",
  description: "",
  label: "",
  entitySlugs: [],
  locationSlug: "",
  timelineEventId: "",
};

function pointValues(point: PlotPoint): PointFormValues {
  return {
    title: point.title,
    description: point.description ?? "",
    label: point.label ?? "",
    entitySlugs: point.entities.map((pe) => pe.entity.slug),
    locationSlug: point.location?.slug ?? "",
    timelineEventId: point.timelineEvent?.id ?? "",
  };
}

interface PointForm {
  /** The plot point being edited, or null for a new one. */
  id: string | null;
  values: PointFormValues;
}

/**
 * The storage key of the plotline's open plot point form. The project's id
 * leads it, so deleting the project removes the draft.
 */
const pointFormKey = (projectId: string, plotlineId: string) =>
  draftKey(projectId, plotlineId, "plot-point-form");

/**
 * The plot point form kept from an earlier visit, for reopening it when the
 * plotline loads; null when there is none or its plot point is gone. A form
 * kept by 0.8.0 or earlier, keyed by the plotline alone, moves to the key.
 */
function restorePointForm(
  projectId: string,
  plotline: Plotline,
): PointForm | null {
  const key = pointFormKey(projectId, plotline.id);
  const earlierKey = draftKey(plotline.id, "plot-point-form");
  adoptDraft(key, (stored) => stored === earlierKey);
  return (
    restoreDraftOf<PointForm>(key, (draft) => {
      if (draft.id === null) return { id: null, values: emptyPoint };
      const point = plotline.plotPoints.find((p) => p.id === draft.id);
      return point && { id: point.id, values: pointValues(point) };
    }) ?? null
  );
}

export default function PlotlineDetailPage() {
  const params = useRouteParams<{ slug: string; plotlineSlug: string }>();
  const readOnly = useWorldReadOnly();
  const { project } = useProject();
  const router = useRouter();
  const base = `/projects/${params.slug}/storyboard`;

  const [plotline, setPlotline] = useState<Plotline | null>(null);
  useBreadcrumbLabel(plotline?.name);
  const [points, setPoints] = useState<Record<string, PlotPoint>>({});
  const order = useOptimisticOrder<string[]>([]);
  const replaceOrder = order.replace;
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [historyKey, setHistoryKey] = useState(0);

  const [pointDraft, setPointDraft] = useState<PointForm | null>(null);
  const [submittingPoint, setSubmittingPoint] = useState(false);
  // The open plot point form asks before its edits are lost: leaving the
  // page, or opening another plot point in its place.
  const editedPoint = pointDraft?.id ? points[pointDraft.id] : undefined;
  const pointBaseline = editedPoint ? pointValues(editedPoint) : emptyPoint;
  const pointDirty =
    pointDraft !== null &&
    JSON.stringify(pointDraft.values) !== JSON.stringify(pointBaseline);
  // The open form's unsaved values are kept as a draft, so they outlive a
  // reload and the navigation that follows renaming the plotline.
  useStoredDraft(
    plotline ? pointFormKey(project.id, plotline.id) : null,
    pointDraft,
    pointDirty,
  );
  const [pointRestored, markPointRestored] = useRestoredDraft(pointDirty);
  const leavePoint = useUnsavedChangesGuard(pointDirty, () => {
    if (plotline) clearDraft(pointFormKey(project.id, plotline.id));
    setPointDraft(null);
  });
  const [pendingDelete, setPendingDelete] = useState<PlotPoint | null>(null);

  const [entities, setEntities] = useState<EntityOption[]>([]);
  const [timelineEvents, setTimelineEvents] = useState<TimelineOption[]>([]);
  const sensors = useReorderSensors();

  const fetchPlotline = useCallback(
    () => api<Plotline>(`${base}/plotlines/${params.plotlineSlug}`),
    [base, params.plotlineSlug],
  );

  const applyPlotline = useCallback(
    (loaded: Plotline) => {
      setPlotline(loaded);
      setPoints(Object.fromEntries(loaded.plotPoints.map((p) => [p.id, p])));
      replaceOrder(loaded.plotPoints.map((p) => p.id));
      setLoadError(null);
    },
    [replaceOrder],
  );

  useEffect(() => {
    let stale = false;
    fetchPlotline()
      .then((loaded) => {
        if (stale) return;
        applyPlotline(loaded);
        const restored = restorePointForm(project.id, loaded);
        if (restored) markPointRestored();
        setPointDraft(restored);
      })
      .catch((err: unknown) => {
        if (stale) return;
        if (err instanceof ApiError && err.status === 404) setNotFound(true);
        else
          setLoadError(
            err instanceof ApiError
              ? err.message
              : "Couldn't load this plotline",
          );
      })
      .finally(() => !stale && setLoading(false));
    return () => {
      stale = true;
    };
  }, [fetchPlotline, applyPlotline, attempt, markPointRestored, project.id]);

  // Picker options; a list that fails to load leaves its picker empty.
  useEffect(() => {
    api<EntityOption[]>(`/projects/${params.slug}/entities`)
      .then(setEntities)
      .catch(() => {});
    api<TimelineOption[]>(`/projects/${params.slug}/timeline`)
      .then(setTimelineEvents)
      .catch(() => {});
  }, [params.slug]);

  const { openCreate, dialog: pickerCreateDialog } = usePickerCreate(
    params.slug,
  );
  const createEntity = (
    name: string,
    entityType: "LOCATION" | undefined,
    select: (slug: string) => void,
  ) =>
    openCreate({
      kind: "entity",
      entityType,
      name,
      onCreated: (entity) => {
        setEntities((prev) => [...prev, entity]);
        select(entity.slug);
      },
    });
  const createTimelineEvent = (name: string, select: (id: string) => void) =>
    openCreate({
      kind: "timeline-event",
      name,
      onCreated: (event) => {
        setTimelineEvents((prev) => [...prev, event]);
        select(event.id);
      },
    });

  const saveOrder = (next: string[]) =>
    void order.move(next, async () => {
      await api(`${base}/plotlines/${params.plotlineSlug}/points/order`, {
        method: "PUT",
        body: JSON.stringify({ plotPointIds: next }),
      });
      setHistoryKey((k) => k + 1);
    });

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const from = order.order.indexOf(String(active.id));
    const to = order.order.indexOf(String(over.id));
    if (from === -1 || to === -1) return;
    saveOrder(moveItem(order.order, from, to));
  };

  /**
   * Saves one section's fields. Rejects on failure so the section shows the
   * error and keeps its form open.
   */
  const patch = async (
    body: Partial<Pick<Plotline, "name" | "description" | "thematicStatement">>,
  ) => {
    if (!plotline) return;
    const updated = await api<Plotline>(`${base}/plotlines/${plotline.slug}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    });
    setPlotline((prev) => (prev ? { ...prev, ...updated } : prev));
    if (updated.slug !== params.plotlineSlug) {
      router.replace(`${base}/plotlines/${updated.slug}`);
    }
  };

  const handleDelete = async () => {
    if (!plotline) return;
    await api(`${base}/plotlines/${plotline.slug}`, { method: "DELETE" });
    clearRecordDrafts([plotline.id]);
    router.push(`${base}/plotlines`);
  };

  const handleSubmitPoint = async () => {
    if (!plotline || !pointDraft || !pointDraft.values.title.trim()) return;
    const v = pointDraft.values;
    setSubmittingPoint(true);
    setError(null);
    try {
      if (pointDraft.id) {
        const updated = await api<PlotPoint>(
          `${base}/points/${pointDraft.id}`,
          {
            method: "PATCH",
            body: JSON.stringify({
              title: v.title.trim(),
              description: v.description.trim() || null,
              label: v.label || null,
              entitySlugs: v.entitySlugs,
              locationSlug: v.locationSlug || null,
              timelineEventId: v.timelineEventId || null,
            }),
          },
        );
        setPoints((prev) => ({ ...prev, [updated.id]: updated }));
      } else {
        const created = await api<PlotPoint>(
          `${base}/plotlines/${plotline.slug}/points`,
          {
            method: "POST",
            body: JSON.stringify({
              title: v.title.trim(),
              description: v.description.trim() || undefined,
              label: v.label || undefined,
              entitySlugs: v.entitySlugs.length ? v.entitySlugs : undefined,
              locationSlug: v.locationSlug || undefined,
              timelineEventId: v.timelineEventId || undefined,
            }),
          },
        );
        setPoints((prev) => ({ ...prev, [created.id]: created }));
        order.replace((current) => [...current, created.id]);
      }
      setPointDraft(null);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Couldn't save the plot point",
      );
    } finally {
      setSubmittingPoint(false);
    }
  };

  const confirmDeletePoint = async () => {
    if (!pendingDelete) return;
    await api(`${base}/points/${pendingDelete.id}`, { method: "DELETE" });
    order.replace((current) => current.filter((id) => id !== pendingDelete.id));
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24">
        <p className="text-muted-foreground">Loading...</p>
      </div>
    );
  }
  if (notFound) {
    return (
      <div className="flex items-center justify-center py-24">
        <p className="text-muted-foreground">Plotline not found</p>
      </div>
    );
  }
  if (loadError || !plotline) {
    return (
      <LoadFailure
        message={loadError ?? "Couldn't load this plotline"}
        onRetry={() => {
          setLoading(true);
          setAttempt((n) => n + 1);
        }}
      />
    );
  }

  const pointForm = (idPrefix: string) =>
    pointDraft && (
      <>
        {pointRestored && <RestoredDraftNote className="mb-3" />}
        <PlotPointForm
          idPrefix={idPrefix}
          projectSlug={params.slug}
          values={pointDraft.values}
          onChange={(values) => setPointDraft({ ...pointDraft, values })}
          entities={entities}
          timelineEvents={timelineEvents}
          createEntity={createEntity}
          createTimelineEvent={createTimelineEvent}
          onSubmit={handleSubmitPoint}
          onCancel={() => setPointDraft(null)}
          submitLabel={pointDraft.id ? "Save plot point" : "Add plot point"}
          submitting={submittingPoint}
        />
      </>
    );

  const sectionKey = (section: string) =>
    sectionDraftKey(project.id, plotline.id, section);

  const header = (
    <RecordHeader
      eyebrow="Plotline"
      title={plotline.name}
      titleLabel="Name"
      draftKey={sectionKey("name")}
      onSaveTitle={(name) => patch({ name })}
      deleteTitle={`Delete ${plotline.name}?`}
      deleteDescription="This removes the plotline and its plot points. Scenes stay, unlinked from it. You can restore it from the project history."
      deleteLabel="Delete plotline"
      onDelete={handleDelete}
      meta={`${order.order.length} ${order.order.length === 1 ? "plot point" : "plot points"}`}
      error={error ?? order.error}
    />
  );

  const rail = (
    <dl className="divide-y text-sm">
      <div className="flex items-baseline justify-between gap-4 px-4 py-2.5">
        <dt className="text-muted-foreground">Plot points</dt>
        <dd className="font-medium">{order.order.length}</dd>
      </div>
      <div className="flex items-baseline justify-between gap-4 px-4 py-2.5">
        <dt className="text-muted-foreground">Parent plotline</dt>
        <dd className="text-right font-medium">
          {plotline.parentPlotline ? (
            <Link
              className="hover:underline"
              href={`${base}/plotlines/${plotline.parentPlotline.slug}`}
            >
              {plotline.parentPlotline.name}
            </Link>
          ) : (
            <span className="text-muted-foreground">None</span>
          )}
        </dd>
      </div>
      <div className="px-4 py-2.5">
        <dt className="text-muted-foreground">Subplots</dt>
        <dd className="mt-1 font-medium">
          {plotline.childPlotlines.length ? (
            <ul className="space-y-1">
              {plotline.childPlotlines.map((child) => (
                <li key={child.id}>
                  <Link
                    className="hover:underline"
                    href={`${base}/plotlines/${child.slug}`}
                  >
                    {child.name}
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <span className="text-muted-foreground">None</span>
          )}
        </dd>
      </div>
    </dl>
  );

  return (
    <EntityRecord
      header={header}
      rail={<SignalPanel label="Details">{rail}</SignalPanel>}
    >
      <RecordTextSection
        projectSlug={params.slug}
        title="Description"
        icon={FileText}
        value={plotline.description}
        draftKey={sectionKey("description")}
        onSave={(description) => patch({ description })}
        rows={4}
        placeholder="What is this plotline about?"
      />

      <RecordTextSection
        projectSlug={params.slug}
        title="Thematic statement"
        icon={Quote}
        value={plotline.thematicStatement}
        draftKey={sectionKey("thematic-statement")}
        onSave={(thematicStatement) => patch({ thematicStatement })}
        rows={3}
        placeholder="The central theme or message"
        textClassName="italic text-muted-foreground"
      />

      <WorkspaceSection
        title="Plot points"
        icon={Milestone}
        count={order.order.length}
        action={
          <div className="flex items-center gap-2">
            {order.saving && (
              <span className="eyebrow text-muted-foreground">
                Saving order
              </span>
            )}
            {!pointDraft && !readOnly && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setPointDraft({ id: null, values: emptyPoint })}
              >
                <Plus />
                Add plot point
              </Button>
            )}
          </div>
        }
      >
        {order.order.length === 0 && !pointDraft ? (
          <div className="rounded-xl border border-dashed py-12 text-center">
            <p className="mb-1 font-medium">No plot points yet</p>
            <WhenWritable>
              <p className="mb-5 text-sm text-muted-foreground">
                Add the beats of this plotline, then drag them into order.
              </p>
              <Button
                onClick={() => setPointDraft({ id: null, values: emptyPoint })}
              >
                <Plus />
                Add plot point
              </Button>
            </WhenWritable>
          </div>
        ) : (
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={handleDragEnd}
            accessibility={{
              announcements: reorderAnnouncements(
                (id) => `plot point ${points[String(id)]?.title ?? ""}`,
              ),
              screenReaderInstructions: reorderInstructions,
            }}
          >
            <SortableContext
              items={order.order}
              strategy={verticalListSortingStrategy}
            >
              <ol
                aria-label="Plot points"
                className={
                  order.order.length ? "divide-y rounded-xl border" : "hidden"
                }
              >
                {order.order.map((id, index) => {
                  const point = points[id];
                  if (!point) return null;
                  if (pointDraft?.id === point.id) {
                    return (
                      <li key={id} className="p-4">
                        {pointForm(`point-${id}`)}
                      </li>
                    );
                  }
                  return (
                    <SortableRow
                      key={id}
                      id={id}
                      className="first:rounded-t-xl last:rounded-b-xl"
                    >
                      {(handle) => (
                        <div className="flex items-start gap-2 px-2 py-3 sm:px-3">
                          <DragHandle
                            label={`Reorder plot point ${point.title}`}
                            handle={handle}
                          />
                          <span className="mt-1 w-6 shrink-0 font-mono text-xs text-muted-foreground">
                            {String(index + 1).padStart(2, "0")}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-baseline gap-2">
                              <span className="font-medium">{point.title}</span>
                              {point.label && (
                                <span className="rounded-md border px-1.5 py-px text-xs text-muted-foreground">
                                  {point.label}
                                </span>
                              )}
                            </div>
                            {point.description && (
                              <p className="mt-1 text-sm text-muted-foreground">
                                <InlineReferences
                                  projectSlug={params.slug}
                                  text={point.description}
                                />
                              </p>
                            )}
                            <PointFacts
                              point={point}
                              projectSlug={params.slug}
                            />
                          </div>
                          <WhenWritable>
                            <RowMenu
                              label={`Actions for plot point ${point.title}`}
                              onMoveUp={
                                index > 0
                                  ? () => saveOrder(moveBy(order.order, id, -1))
                                  : undefined
                              }
                              onMoveDown={
                                index < order.order.length - 1
                                  ? () => saveOrder(moveBy(order.order, id, 1))
                                  : undefined
                              }
                            >
                              <DropdownMenuItem
                                onClick={() =>
                                  leavePoint(() =>
                                    setPointDraft({
                                      id: point.id,
                                      values: pointValues(point),
                                    }),
                                  )
                                }
                              >
                                <Pencil />
                                Edit plot point
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                variant="destructive"
                                onClick={() => setPendingDelete(point)}
                              >
                                <Trash2 />
                                Delete plot point
                              </DropdownMenuItem>
                            </RowMenu>
                          </WhenWritable>
                        </div>
                      )}
                    </SortableRow>
                  );
                })}
              </ol>
            </SortableContext>
          </DndContext>
        )}

        {pointDraft && pointDraft.id === null && (
          <div className="mt-4 rounded-xl border border-dashed p-4">
            {pointForm("new-point")}
          </div>
        )}
      </WorkspaceSection>

      <HistorySection
        projectSlug={params.slug}
        targetModel="PlotlineOutline"
        targetId={plotline.id}
        title="Order history"
        reloadKey={historyKey}
        onUndone={() =>
          void fetchPlotline()
            .then(applyPlotline)
            .catch(() =>
              setError("Undone. Reload the page to see the restored order."),
            )
        }
      />

      <ConfirmDeleteDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => !open && setPendingDelete(null)}
        title={`Delete ${pendingDelete?.title ?? ""}?`}
        description="This removes the plot point from the plotline. You can restore it from the project history."
        confirmLabel="Delete plot point"
        onConfirm={confirmDeletePoint}
      />
      {pickerCreateDialog}
    </EntityRecord>
  );
}

function PointFacts({
  point,
  projectSlug,
}: {
  point: PlotPoint;
  projectSlug: string;
}) {
  const links = [
    ...point.entities.map(({ entity }) => ({
      key: entity.id,
      href: `/projects/${projectSlug}/entities/${ENTITY_ROUTE[entity.type] ?? entity.type.toLowerCase()}/${entity.slug}`,
      label: entity.name,
    })),
    ...(point.location
      ? [
          {
            key: `location-${point.location.id}`,
            href: `/projects/${projectSlug}/entities/locations/${point.location.slug}`,
            label: point.location.name,
          },
        ]
      : []),
  ];
  if (!links.length && !point.timelineEvent) return null;
  return (
    <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
      {links.map((link) => (
        <Link key={link.key} href={link.href} className="hover:underline">
          {link.label}
        </Link>
      ))}
      {point.timelineEvent && (
        <span>
          {point.timelineEvent.name} ({point.timelineEvent.date})
        </span>
      )}
    </p>
  );
}

function PlotPointForm({
  idPrefix,
  projectSlug,
  values,
  onChange,
  entities,
  timelineEvents,
  createEntity,
  createTimelineEvent,
  onSubmit,
  onCancel,
  submitLabel,
  submitting,
}: {
  idPrefix: string;
  projectSlug: string;
  values: PointFormValues;
  onChange: (values: PointFormValues) => void;
  entities: EntityOption[];
  timelineEvents: TimelineOption[];
  createEntity: (
    name: string,
    type: "LOCATION" | undefined,
    select: (slug: string) => void,
  ) => void;
  createTimelineEvent: (name: string, select: (id: string) => void) => void;
  onSubmit: () => void;
  onCancel: () => void;
  submitLabel: string;
  submitting: boolean;
}) {
  const set = <K extends keyof PointFormValues>(
    key: K,
    value: PointFormValues[K],
  ) => onChange({ ...values, [key]: value });
  const addEntity = (slug: string) =>
    slug &&
    !values.entitySlugs.includes(slug) &&
    set("entitySlugs", [...values.entitySlugs, slug]);

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_13rem]">
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-title`}>Title</Label>
          <Input
            id={`${idPrefix}-title`}
            value={values.title}
            onChange={(e) => set("title", e.target.value)}
            placeholder="Plot point title"
            autoFocus
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-type`}>Type</Label>
          <Select
            value={values.label}
            onValueChange={(v) => set("label", v ?? "")}
          >
            <SelectTrigger id={`${idPrefix}-type`} className="w-full">
              <SelectValue placeholder="Select type..." />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={null}>None</SelectItem>
              {PLOT_POINT_TYPES.map((l) => (
                <SelectItem key={l} value={l}>
                  {l}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-description`}>Description</Label>
        <ReferenceTextarea
          id={`${idPrefix}-description`}
          projectSlug={projectSlug}
          value={values.description}
          onValueChange={(v) => set("description", v)}
          rows={2}
          placeholder="Details"
        />
      </div>
      <div className="space-y-1.5">
        <Label>Entities</Label>
        <div className="flex flex-wrap items-center gap-1.5">
          {values.entitySlugs.map((slug) => {
            const name = entities.find((e) => e.slug === slug)?.name ?? slug;
            return (
              <span
                key={slug}
                className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs"
              >
                {name}
                <button
                  type="button"
                  aria-label={`Remove ${name}`}
                  className="text-muted-foreground hover:text-foreground"
                  onClick={() =>
                    set(
                      "entitySlugs",
                      values.entitySlugs.filter((s) => s !== slug),
                    )
                  }
                >
                  <X aria-hidden className="size-3" />
                </button>
              </span>
            );
          })}
          <Combobox
            options={entities
              .filter((e) => !values.entitySlugs.includes(e.slug))
              .map((e) => ({ value: e.slug, label: e.name }))}
            value=""
            onValueChange={addEntity}
            placeholder="Add entity..."
            searchPlaceholder="Search entities..."
            createLabel="New entity"
            onCreate={(name) => createEntity(name, undefined, addEntity)}
          />
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label>Location</Label>
          <Combobox
            options={entities
              .filter((e) => e.type === "LOCATION")
              .map((e) => ({ value: e.slug, label: e.name }))}
            value={values.locationSlug}
            onValueChange={(v) => set("locationSlug", v)}
            placeholder="Link a location..."
            searchPlaceholder="Search locations..."
            createLabel="New location"
            onCreate={(name) =>
              createEntity(name, "LOCATION", (slug) =>
                set("locationSlug", slug),
              )
            }
          />
        </div>
        <div className="space-y-1.5">
          <Label>Timeline event</Label>
          <Combobox
            options={timelineEvents.map((e) => ({
              value: e.id,
              label: e.name,
              sublabel: e.date,
            }))}
            value={values.timelineEventId}
            onValueChange={(v) => set("timelineEventId", v)}
            placeholder="Link a timeline event..."
            searchPlaceholder="Search events..."
            createLabel="New timeline event"
            onCreate={(name) =>
              createTimelineEvent(name, (id) => set("timelineEventId", id))
            }
          />
        </div>
      </div>
      <div className="flex gap-2">
        <Button type="submit" disabled={submitting || !values.title.trim()}>
          {submitting ? "Saving..." : submitLabel}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
