"use client";

import { useBreadcrumbLabel } from "@/lib/breadcrumb-labels";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useRouteParams } from "@/lib/use-route-params";
import { cn } from "@/lib/utils";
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
import type { ScenePlace } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { DropdownMenuItem } from "@loreum/ui/dropdown-menu";
import { FileText, Milestone, Pencil, Plus, Quote, Trash2 } from "lucide-react";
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
import { useGuidanceHidden } from "@/lib/plotlines/guidance";
import {
  isWritten,
  percentInput,
  placeSentence,
  positionFrom,
  worksOf,
} from "@/lib/plotlines/places";
import { newPlotlineHref } from "@/lib/plotlines/structures";
import { moveBy, moveItem } from "@/lib/storyboard";
import { PlaceStrip } from "@/components/storyboard/place-strip";
import {
  emptyPoint,
  PlotPointForm,
  type EntityOption,
  type PointFormValues,
  type TimelineOption,
} from "@/components/storyboard/plot-point-form";
import { SaveStructureDialog } from "@/components/storyboard/save-structure-dialog";
import { DeletedFormWords } from "@/components/storyboard/deleted-form-words";
import { LiveRecordForm, LiveRecordPage } from "@/components/live/live-record";
import { useLivePage, useLoadBySlug } from "@/lib/live/live-page";
import { wordsOf } from "@/lib/live/use-meanwhile";
import { useRecordForm } from "@/lib/live/use-record-form";
import { useOptimisticOrder } from "@/lib/use-optimistic-order";
import {
  confirmNavigation,
  useUnsavedChangesGuard,
} from "@/lib/unsaved-changes";
import { usePickerCreate } from "@/components/dialogs/picker-create-dialog";
import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog";
import { HistorySection } from "@/components/history-section";
import { LoadFailure } from "@/components/load-failure";
import { InlineReferences } from "@/components/references/inline-references";
import { EntityRecord } from "@/components/workspace/entity-record";
import { SignalPanel } from "@/components/signal-panel";
import { WorkspaceSection } from "@/components/workspace/section";
import { sectionDraftKey } from "@/components/workspace/section-edit";
import { RecordHeader } from "@/components/storyboard/record-header";
import type { RecordText } from "@/components/co-editing/edited-together";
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
  guidance: string | null;
  targetPosition: number | null;
  scene: { id: string; title: string | null } | null;
  scenePlace: ScenePlace | null;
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
  structureName: string | null;
  sortOrder: number;
  parentPlotline: { id: string; name: string; slug: string } | null;
  childPlotlines: { id: string; name: string; slug: string }[];
  plotPoints: PlotPoint[];
}

const ENTITY_ROUTE: Record<string, string> = {
  CHARACTER: "characters",
  LOCATION: "locations",
  ORGANIZATION: "organizations",
};

function pointValues(point: PlotPoint): PointFormValues {
  return {
    title: point.title,
    description: point.description ?? "",
    label: point.label ?? "",
    entitySlugs: point.entities.map((pe) => pe.entity.slug),
    locationSlug: point.location?.slug ?? "",
    timelineEventId: point.timelineEvent?.id ?? "",
    sceneId: point.scene?.id ?? "",
    guidance: point.guidance ?? "",
    position: percentInput(point.targetPosition),
  };
}

/** What the fields of a plot point's update are called in the plot point. */
const POINT_NAMES = {
  entitySlugs: "entities",
  locationSlug: "location",
  timelineEventId: "timelineEvent",
  sceneId: "scene",
};

const POINT_LABELS = {
  title: "Title",
  description: "What happens",
  label: "Type",
  entitySlugs: "Entities",
  locationSlug: "Location",
  timelineEventId: "Timeline event",
  sceneId: "Scene",
  guidance: "Guidance",
  position: "Usual position (%)",
};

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
  const [dragging, setDragging] = useState(false);
  const [entities, setEntities] = useState<EntityOption[]>([]);
  const [timelineEvents, setTimelineEvents] = useState<TimelineOption[]>([]);
  const fetchPlotline = useLoadBySlug<Plotline>(
    `${base}/plotlines`,
    params.plotlineSlug,
  );
  // The open plot point form asks before its edits are lost: leaving the
  // page, or opening another plot point in its place.
  const editedPoint = pointDraft?.id ? points[pointDraft.id] : undefined;
  const pointEdit = useRecordForm<PointFormValues, PlotPoint>({
    record: editedPoint ?? null,
    // Plot points are read with their plotline; for one that is gone, the
    // save says so.
    read: async (last) =>
      (await fetchPlotline()).plotPoints.find(({ id }) => id === last.id) ??
      last,
    valuesOf: pointValues,
    values: pointDraft?.values ?? emptyPoint,
    setValues: (values) => setPointDraft((prev) => prev && { ...prev, values }),
    words: wordsOf(POINT_LABELS, {
      entitySlugs: (slugs) =>
        (slugs as string[])
          .map((slug) => entities.find((e) => e.slug === slug)?.name ?? slug)
          .join(", ") || undefined,
      locationSlug: (slug) => entities.find((e) => e.slug === slug)?.name,
      timelineEventId: (id) => timelineEvents.find((e) => e.id === id)?.name,
      sceneId: (id) =>
        id === ""
          ? undefined
          : (Object.values(points).find((p) => p.scene?.id === id)?.scene
              ?.title ?? "Another scene"),
    }),
    names: POINT_NAMES,
  });
  const pointBaseline = pointDraft?.id
    ? (pointEdit.opened ?? emptyPoint)
    : emptyPoint;
  const pointDirty =
    pointDraft !== null &&
    JSON.stringify(pointDraft.values) !== JSON.stringify(pointBaseline);
  // The open form's unsaved values are kept as a draft, so they outlive a
  // reload and the navigation that follows renaming the plotline.
  useStoredDraft(
    plotline ? pointFormKey(project.id, plotline.id) : null,
    pointDraft,
    pointDirty,
    pointEdit.live ? pointBaseline : undefined,
  );
  const [pointRestored, markPointRestored] = useRestoredDraft(pointDirty);
  const leavePoint = useUnsavedChangesGuard(pointDirty, () => {
    if (plotline) clearDraft(pointFormKey(project.id, plotline.id));
    setPointDraft(null);
  });
  const [pendingDelete, setPendingDelete] = useState<PlotPoint | null>(null);
  const [savingStructure, setSavingStructure] = useState(false);
  const [guidanceHidden, setGuidanceHidden] = useGuidanceHidden(
    plotline?.id ?? "",
  );

  const sensors = useReorderSensors();

  const applyPlotline = useCallback(
    (loaded: Plotline) => {
      setPlotline(loaded);
      setPoints(Object.fromEntries(loaded.plotPoints.map((p) => [p.id, p])));
      replaceOrder(loaded.plotPoints.map((p) => p.id));
      setLoadError(null);
    },
    [replaceOrder],
  );

  const live = useLivePage({
    ...(plotline && {
      record: { model: "Plotline" as const, id: plotline.id },
    }),
    shown: plotline && {
      ...plotline,
      plotPoints: order.order.flatMap((id) => points[id] ?? []),
    },
    load: fetchPlotline,
    show: (loaded) => {
      applyPlotline(loaded);
      setHistoryKey((k) => k + 1);
    },
    saved: plotline && { ...plotline },
    hold: dragging || order.saving,
  });

  // The open form counts its changes from what it opened with.
  const beginPoint = useRef(pointEdit.begin);
  // The plotline whose kept form was reopened: a later load (at a renamed
  // plotline's new address, say) must not close or replace an open form.
  const formRestoredFor = useRef<string | null>(null);
  useEffect(() => {
    let stale = false;
    fetchPlotline()
      .then((loaded) => {
        if (stale) return;
        applyPlotline(loaded);
        if (formRestoredFor.current === loaded.id) return;
        formRestoredFor.current = loaded.id;
        const restored = restorePointForm(project.id, loaded);
        if (restored) markPointRestored();
        const point = loaded.plotPoints.find(({ id }) => id === restored?.id);
        if (point)
          beginPoint.current(point, pointFormKey(project.id, loaded.id));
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
      await api(`${base}/plotlines/${plotline!.slug}/points/order`, {
        method: "PUT",
        body: JSON.stringify({ plotPointIds: next }),
      });
      setHistoryKey((k) => k + 1);
    });

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    setDragging(false);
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
    const updated = await live.save(body, (sent) =>
      api<Plotline>(`${base}/plotlines/${plotline.slug}`, {
        method: "PATCH",
        body: JSON.stringify(sent),
      }),
    );
    setPlotline((prev) => (prev ? { ...prev, ...updated } : prev));
    if (updated.slug !== plotline.slug) {
      router.replace(`${base}/plotlines/${updated.slug}`);
    }
  };

  const recordText = (
    field: "description" | "thematicStatement",
  ): RecordText | undefined =>
    plotline
      ? {
          model: "Plotline",
          id: plotline.id,
          field,
          recordName: plotline.name,
          reload: async () => {
            // Only the texts: the plot points may be moving meanwhile.
            const { description, thematicStatement } = await fetchPlotline();
            setPlotline(
              (prev) => prev && { ...prev, description, thematicStatement },
            );
            setHistoryKey((k) => k + 1);
          },
        }
      : undefined;

  const handleDelete = async () => {
    if (!plotline) return;
    await api(`${base}/plotlines/${plotline.slug}`, { method: "DELETE" });
    clearRecordDrafts([plotline.id]);
    router.push(`${base}/plotlines`);
  };

  const handleSubmitPoint = async () => {
    if (!plotline || !pointDraft || !pointDraft.values.title.trim()) return;
    const v = pointDraft.values;
    const targetPosition = positionFrom(
      v.position,
      editedPoint?.targetPosition ?? null,
    );
    // The form explains it and doesn't submit.
    if (targetPosition === undefined) return;
    setSubmittingPoint(true);
    setError(null);
    try {
      if (pointDraft.id) {
        const saved = await pointEdit.save(
          async ({ values, record, checked }) => {
            const update = {
              title: values.title.trim(),
              description: values.description.trim() || null,
              label: values.label || null,
              entitySlugs: values.entitySlugs,
              locationSlug: values.locationSlug || null,
              timelineEventId: values.timelineEventId || null,
              sceneId: values.sceneId || null,
              guidance: values.guidance.trim() || null,
              targetPosition: positionFrom(
                values.position,
                record.targetPosition,
              ),
            };
            const updated = await api<PlotPoint>(
              `${base}/points/${record.id}`,
              { method: "PATCH", body: JSON.stringify(checked(update)) },
            );
            setPoints((prev) => ({ ...prev, [updated.id]: updated }));
          },
        );
        if (!saved) return;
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
              sceneId: v.sceneId || undefined,
              guidance: v.guidance.trim() || undefined,
              targetPosition: targetPosition ?? undefined,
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
  if (notFound || live.hidden) {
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

  const pointForm = (idPrefix: string, others?: React.ReactNode) =>
    pointDraft && (
      <>
        {others}
        {pointRestored && <RestoredDraftNote className="mb-3" />}
        <PlotPointForm
          idPrefix={idPrefix}
          projectSlug={params.slug}
          values={pointDraft.values}
          onChange={(values) => setPointDraft({ ...pointDraft, values })}
          entities={entities}
          timelineEvents={timelineEvents}
          savedPoint={editedPoint ?? null}
          createEntity={createEntity}
          createTimelineEvent={createTimelineEvent}
          onSubmit={handleSubmitPoint}
          onCancel={() => setPointDraft(null)}
          submitLabel={pointDraft.id ? "Save plot point" : "Add plot point"}
          submitting={submittingPoint}
          conflicts={pointDraft.id ? pointEdit.conflicts : []}
        />
      </>
    );

  const editPoint = (point: PlotPoint) =>
    leavePoint(() => {
      pointEdit.begin(point);
      setPointDraft({ id: point.id, values: pointValues(point) });
    });
  const inOrder = order.order.flatMap((id) => points[id] ?? []);
  const written = inOrder.filter(isWritten).length;
  const severalWorks = worksOf(inOrder).length > 1;
  const hasGuidance = inOrder.some((point) => point.guidance);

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
      meta={`${order.order.length} ${order.order.length === 1 ? "plot point" : "plot points"}${plotline.structureName ? `, started from ${plotline.structureName}` : ""}`}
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

  // An open form is part of a row, which goes when someone else deletes it.
  const pointRowGone =
    pointDraft?.id != null && !order.order.includes(pointDraft.id);

  return (
    <LiveRecordPage live={live} model="Plotline" id={plotline.id}>
      <EntityRecord
        header={header}
        rail={<SignalPanel label="Details">{rail}</SignalPanel>}
      >
        <RecordTextSection
          projectSlug={params.slug}
          title="Description"
          icon={FileText}
          value={plotline.description}
          text={recordText("description")}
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
          text={recordText("thematicStatement")}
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
            <div className="flex flex-wrap items-center justify-end gap-2">
              {order.saving && (
                <span className="eyebrow text-muted-foreground">
                  Saving order
                </span>
              )}
              {hasGuidance && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setGuidanceHidden(!guidanceHidden)}
                >
                  {guidanceHidden ? "Show guidance" : "Hide guidance"}
                </Button>
              )}
              {!readOnly && inOrder.length > 0 && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => leavePoint(() => setSavingStructure(true))}
                >
                  Save as a structure
                </Button>
              )}
              {!pointDraft && !readOnly && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    setPointDraft({ id: null, values: emptyPoint })
                  }
                >
                  <Plus />
                  Add plot point
                </Button>
              )}
            </div>
          }
        >
          {inOrder.length > 0 && (
            <div className="mb-4 space-y-4">
              <PlaceStrip points={inOrder} />
              <p className="text-sm text-muted-foreground">
                {written} of {inOrder.length} written
              </p>
            </div>
          )}
          {pointRowGone && pointDirty && (
            <DeletedFormWords
              note="Someone deleted the plot point you were editing. Copy the words you need."
              words={[
                pointDraft.values.title,
                pointDraft.values.description,
                pointDraft.values.guidance,
              ]}
              onClose={() => {
                clearDraft(pointFormKey(project.id, plotline.id));
                setPointDraft(null);
              }}
            />
          )}
          {order.order.length === 0 && !pointDraft ? (
            <div className="rounded-xl border border-dashed py-12 text-center">
              <p className="mb-1 font-medium">No plot points yet</p>
              <WhenWritable>
                <p className="mb-5 text-sm text-muted-foreground">
                  Add the beats of this plotline, then drag them into order.
                </p>
                <Button
                  onClick={() =>
                    setPointDraft({ id: null, values: emptyPoint })
                  }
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
              onDragStart={() => setDragging(true)}
              onDragCancel={() => setDragging(false)}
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
                  className={order.order.length ? "space-y-2.5" : "hidden"}
                >
                  {order.order.map((id, index) => {
                    const point = points[id];
                    if (!point) return null;
                    if (pointDraft?.id === point.id) {
                      return (
                        <li key={id} className="rounded-xl border bg-card p-4">
                          {point.guidance && !guidanceHidden && (
                            <Guidance text={point.guidance} className="mb-4" />
                          )}
                          <LiveRecordForm model="PlotPoint" id={id}>
                            {(others) => pointForm(`point-${id}`, others)}
                          </LiveRecordForm>
                        </li>
                      );
                    }
                    const filled = isWritten(point);
                    const place = placeSentence(point, severalWorks);
                    return (
                      <SortableRow
                        key={id}
                        id={id}
                        className={
                          filled
                            ? "rounded-xl border bg-card"
                            : "rounded-xl border border-dashed"
                        }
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
                                <span className="font-medium">
                                  {point.title}
                                </span>
                                {point.label && point.label !== point.title && (
                                  <span className="rounded-md border px-1.5 py-px text-xs text-muted-foreground">
                                    {point.label}
                                  </span>
                                )}
                              </div>
                              {point.guidance && !guidanceHidden && (
                                <Guidance
                                  text={point.guidance}
                                  className="mt-1"
                                />
                              )}
                              {point.description && (
                                <p className="mt-1 text-sm">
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
                              {place && (
                                <p className="mt-1.5 text-sm text-muted-foreground">
                                  {place}
                                </p>
                              )}
                            </div>
                            <WhenWritable>
                              <Button
                                size="sm"
                                variant={filled ? "ghost" : "outline"}
                                aria-label={
                                  filled
                                    ? `Edit ${point.title}`
                                    : `Write this: ${point.title}`
                                }
                                onClick={() => editPoint(point)}
                              >
                                {filled ? "Edit" : "Write this"}
                              </Button>
                              <RowMenu
                                label={`Actions for plot point ${point.title}`}
                                onMoveUp={
                                  index > 0
                                    ? () =>
                                        saveOrder(moveBy(order.order, id, -1))
                                    : undefined
                                }
                                onMoveDown={
                                  index < order.order.length - 1
                                    ? () =>
                                        saveOrder(moveBy(order.order, id, 1))
                                    : undefined
                                }
                              >
                                <DropdownMenuItem
                                  onClick={() => editPoint(point)}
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
        {savingStructure && (
          <SaveStructureDialog
            projectSlug={params.slug}
            plotline={plotline}
            onClose={() => setSavingStructure(false)}
            onSaved={(structure) =>
              confirmNavigation(() =>
                router.push(newPlotlineHref(params.slug, structure.id)),
              )
            }
          />
        )}
        {pickerCreateDialog}
      </EntityRecord>
    </LiveRecordPage>
  );
}

/** What a plot point is for, from its structure. */
function Guidance({ text, className }: { text: string; className?: string }) {
  return (
    <p
      className={cn(
        "max-w-[68ch] text-sm whitespace-pre-line text-muted-foreground",
        className,
      )}
    >
      {text}
    </p>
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
    ...(point.scene && point.scenePlace
      ? [
          {
            key: `scene-${point.scene.id}`,
            href: `/projects/${projectSlug}/storyboard/works/${point.scenePlace.work.slug}/scenes/${point.scene.id}`,
            label: `Scene: ${point.scene.title || "Untitled scene"}`,
          },
        ]
      : []),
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
