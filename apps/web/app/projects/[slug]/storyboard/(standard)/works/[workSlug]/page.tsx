"use client";

import { useBreadcrumbLabel } from "@/lib/breadcrumb-labels";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useRouteParams } from "@/lib/use-route-params";
import {
  useIsAuthor,
  useProject,
  useWorldReadOnly,
  WhenWritable,
} from "@/lib/project-context";
import Link from "next/link";
import {
  closestCenter,
  DndContext,
  pointerWithin,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type UniqueIdentifier,
} from "@dnd-kit/core";
import {
  SortableContext,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import {
  partNouns,
  WORK_FORMAT_RULES,
  type WorkFormat,
  type WorkStatus,
} from "@loreum/types";
import { Button, buttonVariants } from "@loreum/ui/button";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import { DropdownMenuItem } from "@loreum/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loreum/ui/select";
import {
  BookOpen,
  ChevronRight,
  FileText,
  Globe,
  Grid3x3,
  Lock,
  Pencil,
  PenLine,
  Plus,
  Trash2,
} from "lucide-react";
import { api, ApiError } from "@/lib/api";
import {
  adoptDraft,
  clearDraft,
  clearRecordDrafts,
  draftKey,
  restoreDraft,
  restoreDraftOf,
  useRestoredDraft,
  useStoredDraft,
} from "@/lib/drafts";
import { RestoredDraftNote } from "@/components/restored-draft-note";
import {
  chapterOf,
  formatWords,
  moveBy,
  moveItem,
  moveScene,
  outlineFrom,
  sceneOrderRequest,
  type Outline,
} from "@/lib/storyboard";
import { useOptimisticOrder } from "@/lib/use-optimistic-order";
import { useUnsavedChangesGuard } from "@/lib/unsaved-changes";
import { cn } from "@/lib/utils";
import { useLivePage, useLoadBySlug } from "@/lib/live/live-page";
import { labelled, wordsOf } from "@/lib/live/use-meanwhile";
import { useRecordForm } from "@/lib/live/use-record-form";
import { LiveRecordForm, LiveRecordPage } from "@/components/live/live-record";
import { EditConflicts } from "@/components/workspace/edit-conflicts";
import { DeletedFormWords } from "@/components/storyboard/deleted-form-words";
import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog";
import { HistorySection } from "@/components/history-section";
import { LoadFailure } from "@/components/load-failure";
import { InlineReferences } from "@/components/references/inline-references";
import { ReferenceTextarea } from "@/components/references/reference-textarea";
import { EntityRecord } from "@/components/workspace/entity-record";
import { SignalPanel } from "@/components/signal-panel";
import { WorkspaceSection } from "@/components/workspace/section";
import {
  SectionEditButton,
  SectionForm,
  sectionDraftKey,
  useSectionEdit,
} from "@/components/workspace/section-edit";
import { DownloadManuscriptButton } from "@/components/storyboard/download-manuscript";
import { DraftStatusChip } from "@/components/storyboard/draft-status-chip";
import {
  PartQuests,
  useQuestsByPart,
} from "@/components/storyboard/part-quests";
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
import {
  WORK_FORMATS,
  WorkFormatIcon,
} from "@/components/storyboard/work-format";
import {
  SCENE_NAMES,
  castOf,
  SceneForm,
  sceneConflictWords,
  sceneCreateBody,
  sceneFormValues,
  sceneUpdateBody,
  useScenePickers,
  type OutlineScene,
  type SceneFormValues,
  upgradeSceneValues,
} from "@/components/storyboard/scene-form";
import { SmoothHeight } from "@/components/workspace/smooth-height";

interface Chapter {
  id: string;
  title: string;
  sequenceNumber: number;
  notes: string | null;
}

interface Work {
  id: string;
  title: string;
  slug: string;
  synopsis: string | null;
  status: WorkStatus;
  format: WorkFormat;
  chronologicalOrder: number;
  releaseOrder: number;
  publishManuscript: boolean;
  chapters: Chapter[];
}

const STATUSES: { value: WorkStatus; label: string }[] = [
  { value: "concept", label: "Concept" },
  { value: "outlining", label: "Outlining" },
  { value: "drafting", label: "Drafting" },
  { value: "revision", label: "Revision" },
  { value: "complete", label: "Complete" },
];

/** The Details panel's form. */
type WorkDetails = Pick<Work, "status" | "format">;

const statusLabel = (status: WorkStatus) =>
  STATUSES.find((s) => s.value === status)?.label ?? status;

// Chapters and scenes share one drag context; prefixes tell them apart.
const chapterKey = (id: string) => `chapter:${id}`;
const sceneKey = (id: string) => `scene:${id}`;
const idOf = (key: UniqueIdentifier) => String(key).split(":")[1]!;
const kindOf = (key: UniqueIdentifier) => String(key).split(":")[0];

/**
 * Chapters only collide with chapters. A scene collides with the scene under
 * the pointer, else with the chapter under it (dropping into a collapsed or
 * empty chapter); from the keyboard, with the nearest scene.
 */
const collisions: CollisionDetection = (args) => {
  const only = (kind: string) =>
    args.droppableContainers.filter((c) => kindOf(c.id) === kind);
  if (kindOf(args.active.id) === "chapter") {
    return closestCenter({ ...args, droppableContainers: only("chapter") });
  }
  if (!args.pointerCoordinates) {
    return closestCenter({ ...args, droppableContainers: only("scene") });
  }
  const scenes = pointerWithin({ ...args, droppableContainers: only("scene") });
  if (scenes.length) return scenes;
  return pointerWithin({ ...args, droppableContainers: only("chapter") });
};

interface ChapterForm {
  id: string;
  title: string;
  notes: string;
}

interface OpenSceneForm {
  target:
    { kind: "edit"; sceneId: string } | { kind: "add"; chapterId: string };
  values: SceneFormValues;
}

const chapterFormValues = (chapter: Chapter): ChapterForm => ({
  id: chapter.id,
  title: chapter.title,
  notes: chapter.notes ?? "",
});

const CHAPTER_WORDS = labelled({ title: "Title", notes: "Notes" });

type WorkForm = "new-chapter" | "chapter-form" | "scene-form";

/**
 * The storage keys of the work page's forms. The page shows at most one of
 * each, so a key per work is enough; drafts name the chapter or scene. The
 * project's id leads the key, so deleting the project removes the drafts.
 */
const workFormKey = (projectId: string, workId: string, form: WorkForm) =>
  draftKey(projectId, workId, form);

/** Moves a form's draft kept by 0.8.0 or earlier, keyed by the work alone. */
function adoptWorkFormDraft(projectId: string, workId: string, form: WorkForm) {
  const earlierKey = draftKey(workId, form);
  adoptDraft(
    workFormKey(projectId, workId, form),
    (stored) => stored === earlierKey,
  );
}

/**
 * The forms kept from an earlier visit, for reopening them when the work
 * loads. A form whose chapter or scene is gone is dropped.
 */
function restoreWorkForms(
  projectId: string,
  work: Work,
  scenes: OutlineScene[],
) {
  const key = (form: WorkForm) => {
    adoptWorkFormDraft(projectId, work.id, form);
    return workFormKey(projectId, work.id, form);
  };
  const newChapterTitle = restoreDraft(key("new-chapter"), "");
  const chapterForm = restoreDraftOf<ChapterForm>(
    key("chapter-form"),
    (draft) => {
      const chapter = work.chapters.find((c) => c.id === draft.id);
      return chapter && chapterFormValues(chapter);
    },
  );
  const sceneForm = restoreDraftOf<OpenSceneForm>(
    key("scene-form"),
    ({ target }) => {
      if (target === null || typeof target !== "object") return undefined;
      if ("sceneId" in target) {
        const scene = scenes.find((s) => s.id === target.sceneId);
        return (
          scene && {
            target: { kind: "edit", sceneId: scene.id },
            values: sceneFormValues(scene),
          }
        );
      }
      if ("chapterId" in target) {
        const chapter = work.chapters.find((c) => c.id === target.chapterId);
        return (
          chapter && {
            target: { kind: "add", chapterId: chapter.id },
            values: sceneFormValues(),
          }
        );
      }
      return undefined;
    },
    (draft) => ({ ...draft, values: upgradeSceneValues(draft.values) }),
  );
  return { newChapterTitle, chapterForm, sceneForm };
}

type PendingDelete =
  | { kind: "chapter"; id: string; name: string; scenes: number }
  | { kind: "scene"; id: string; name: string };

export default function WorkDetailPage() {
  const params = useRouteParams<{ slug: string; workSlug: string }>();
  const readOnly = useWorldReadOnly();
  const isAuthor = useIsAuthor();
  const { project } = useProject();
  const router = useRouter();
  const base = `/projects/${params.slug}/storyboard`;

  const [work, setWork] = useState<Work | null>(null);
  useBreadcrumbLabel(work?.title);
  // What this work calls its chapters. Nothing names them until it loads.
  const format = work?.format ?? "NOVEL";
  const { part, parts } = WORK_FORMAT_RULES[format];
  const nouns = partNouns(format);
  const [chapters, setChapters] = useState<Record<string, Chapter>>({});
  const [scenes, setScenes] = useState<Record<string, OutlineScene>>({});
  const outline = useOptimisticOrder<Outline>([]);
  const replaceOutline = outline.replace;
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [historyKey, setHistoryKey] = useState(0);

  const [publishing, setPublishing] = useState(false);

  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [addingChapter, setAddingChapter] = useState(false);
  const [newChapterTitle, setNewChapterTitle] = useState("");
  const [editingChapter, setEditingChapter] = useState<ChapterForm | null>(
    null,
  );
  const [sceneDraft, setSceneDraft] = useState<OpenSceneForm | null>(null);
  const [submittingScene, setSubmittingScene] = useState(false);

  // Each open form asks before its edits are lost: leaving the page, or
  // opening another chapter or scene in its place. Its unsaved values are
  // kept as a draft, so they outlive a reload and the navigation that
  // follows renaming the work.
  const formKey = (form: WorkForm) =>
    work ? workFormKey(project.id, work.id, form) : null;
  const discardForm = (form: WorkForm) => {
    const key = formKey(form);
    if (key) clearDraft(key);
  };
  const newChapterDirty = addingChapter && newChapterTitle.trim() !== "";
  useStoredDraft(formKey("new-chapter"), newChapterTitle, newChapterDirty);
  const [newChapterRestored, markNewChapterRestored] =
    useRestoredDraft(newChapterDirty);
  useUnsavedChangesGuard(newChapterDirty, () => {
    discardForm("new-chapter");
    setAddingChapter(false);
    setNewChapterTitle("");
  });
  const editedChapter = editingChapter
    ? chapters[editingChapter.id]
    : undefined;
  const loadWork = useLoadBySlug<Work>(`${base}/works`, params.workSlug);
  const chapterEdit = useRecordForm<ChapterForm | null, Chapter>({
    record: editedChapter ?? null,
    // Chapters are read with their work; for one that is gone, the save says so.
    read: async (last) =>
      (await loadWork()).chapters.find(({ id }) => id === last.id) ?? last,
    valuesOf: chapterFormValues,
    values: editingChapter,
    setValues: setEditingChapter,
    words: CHAPTER_WORDS,
  });
  const chapterDirty =
    editingChapter !== null &&
    (editingChapter.title !== chapterEdit.opened?.title ||
      editingChapter.notes !== chapterEdit.opened?.notes);
  useStoredDraft(
    formKey("chapter-form"),
    editingChapter,
    chapterDirty,
    chapterEdit.live ? chapterEdit.opened : undefined,
  );
  const [chapterRestored, markChapterRestored] = useRestoredDraft(chapterDirty);
  const leaveChapter = useUnsavedChangesGuard(chapterDirty, () => {
    discardForm("chapter-form");
    setEditingChapter(null);
  });
  const editedScene =
    sceneDraft?.target.kind === "edit"
      ? scenes[sceneDraft.target.sceneId]
      : undefined;
  const { pickers, dialog: pickerDialog } = useScenePickers(params.slug);
  const sceneEdit = useRecordForm<SceneFormValues, OutlineScene>({
    record: editedScene ?? null,
    read: ({ id }) => api<OutlineScene>(`${base}/scenes/${id}`),
    valuesOf: sceneFormValues,
    values: sceneDraft?.values ?? sceneFormValues(),
    setValues: (values) => setSceneDraft((prev) => prev && { ...prev, values }),
    words: sceneConflictWords(pickers),
    names: SCENE_NAMES,
  });
  const sceneOpened =
    sceneDraft?.target.kind === "edit" ? sceneEdit.opened : sceneFormValues();
  const sceneDirty =
    sceneDraft !== null &&
    JSON.stringify(sceneDraft.values) !== JSON.stringify(sceneOpened);
  useStoredDraft(
    formKey("scene-form"),
    sceneDraft,
    sceneDirty,
    sceneEdit.live ? sceneOpened : undefined,
  );
  const [sceneRestored, markSceneRestored] = useRestoredDraft(sceneDirty);
  const leaveScene = useUnsavedChangesGuard(sceneDirty, () => {
    discardForm("scene-form");
    setSceneDraft(null);
  });
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(
    null,
  );

  // While dragging, the outline as previewed; null otherwise.
  const [dragOutline, setDragOutline] = useState<Outline | null>(null);
  const [dragStart, setDragStart] = useState<Outline | null>(null);
  const sensors = useReorderSensors(
    (active, target) => kindOf(active) === kindOf(target),
  );
  const questsByPart = useQuestsByPart(params.slug, project.kind);

  const fetchWork = useCallback(async () => {
    const loaded = await loadWork();
    const sceneList = await api<OutlineScene[]>(
      `${base}/scenes?workId=${loaded.id}`,
    );
    return { loaded, sceneList };
  }, [base, loadWork]);

  const applyWork = useCallback(
    ({ loaded, sceneList }: { loaded: Work; sceneList: OutlineScene[] }) => {
      setWork(loaded);
      setChapters(Object.fromEntries(loaded.chapters.map((c) => [c.id, c])));
      setScenes(Object.fromEntries(sceneList.map((s) => [s.id, s])));
      replaceOutline(outlineFrom(loaded.chapters, sceneList));
      setLoadError(null);
    },
    [replaceOutline],
  );

  const live = useLivePage({
    ...(work && { record: { model: "Work" as const, id: work.id } }),
    shown: work && {
      loaded: { ...work, chapters: Object.values(chapters) },
      sceneList: Object.values(scenes),
    },
    load: fetchWork,
    show: (data) => {
      applyWork(data);
      setHistoryKey((k) => k + 1);
    },
    saved: work && { ...work },
    hold: dragStart !== null || outline.saving,
  });

  // The open forms count their changes from what they opened with.
  const openForms = useRef({
    chapter: chapterEdit.begin,
    scene: sceneEdit.begin,
  });

  // The work whose kept forms were reopened. Forms are restored on the first
  // load only: a later load (at a renamed work's new address, say) must not
  // close or replace a form the writer has open.
  const formsRestoredFor = useRef<string | null>(null);
  useEffect(() => {
    let stale = false;
    fetchWork()
      .then((data) => {
        if (stale) return;
        applyWork(data);
        if (formsRestoredFor.current === data.loaded.id) return;
        formsRestoredFor.current = data.loaded.id;
        const restored = restoreWorkForms(
          project.id,
          data.loaded,
          data.sceneList,
        );
        if (restored.newChapterTitle !== undefined) {
          setAddingChapter(true);
          setNewChapterTitle(restored.newChapterTitle);
          markNewChapterRestored();
        }
        const { chapterForm, sceneForm } = restored;
        const keyOf = (form: WorkForm) =>
          workFormKey(project.id, data.loaded.id, form);
        const chapter = data.loaded.chapters.find(
          ({ id }) => id === chapterForm?.id,
        );
        if (chapter) {
          markChapterRestored();
          openForms.current.chapter(chapter, keyOf("chapter-form"));
        }
        setEditingChapter(chapterForm ?? null);
        if (sceneForm) markSceneRestored();
        const target = sceneForm?.target;
        const scene =
          target?.kind === "edit"
            ? data.sceneList.find(({ id }) => id === target.sceneId)
            : undefined;
        if (scene) openForms.current.scene(scene, keyOf("scene-form"));
        setSceneDraft(sceneForm ?? null);
      })
      .catch((err: unknown) => {
        if (stale) return;
        if (err instanceof ApiError && err.status === 404) setNotFound(true);
        else
          setLoadError(
            err instanceof ApiError ? err.message : "Couldn't load this work",
          );
      })
      .finally(() => !stale && setLoading(false));
    return () => {
      stale = true;
    };
  }, [
    fetchWork,
    applyWork,
    attempt,
    markNewChapterRestored,
    markChapterRestored,
    markSceneRestored,
    project.id,
  ]);

  const shown = dragOutline ?? outline.order;
  const wordsIn = useCallback(
    (sceneIds: string[]) =>
      sceneIds.reduce((sum, id) => sum + (scenes[id]?.wordCount ?? 0), 0),
    [scenes],
  );
  const totals = useMemo(() => {
    const all = outline.order.flatMap((c) => c.sceneIds);
    return {
      words: wordsIn(all),
      scenes: all.length,
      final: all.filter((id) => scenes[id]?.draftStatus === "final").length,
    };
  }, [outline.order, scenes, wordsIn]);

  const nameOf = (key: UniqueIdentifier) => {
    const id = idOf(key);
    if (kindOf(key) === "chapter") {
      const index = outline.order.findIndex((c) => c.chapterId === id);
      return `${nouns.one} ${index + 1}, ${chapters[id]?.title ?? ""}`;
    }
    return `scene ${scenes[id]?.title ?? "Untitled scene"}`;
  };

  // ── Saving orders ──

  const saveChapterOrder = (next: Outline) =>
    outline.move(next, async () => {
      await api(`${base}/works/${work!.slug}/chapters/order`, {
        method: "PUT",
        body: JSON.stringify({ chapterIds: next.map((c) => c.chapterId) }),
      });
      setHistoryKey((k) => k + 1);
    });

  const saveSceneMove = (before: Outline, next: Outline, sceneId: string) => {
    const request = sceneOrderRequest(before, next, sceneId);
    if (!request) return;
    void outline.move(next, async () => {
      await api(`${base}/chapters/${request.chapterId}/scenes/order`, {
        method: "PUT",
        body: JSON.stringify({ sceneIds: request.sceneIds }),
      });
      setHistoryKey((k) => k + 1);
    });
  };

  const moveChapterBy = (chapterId: string, offset: -1 | 1) => {
    const ids = moveBy(
      outline.order.map((c) => c.chapterId),
      chapterId,
      offset,
    );
    void saveChapterOrder(
      ids.map((id) => outline.order.find((c) => c.chapterId === id)!),
    );
  };

  const moveSceneBy = (sceneId: string, offset: -1 | 1) => {
    const chapterId = chapterOf(outline.order, sceneId)!;
    const ids = outline.order.find((c) => c.chapterId === chapterId)!.sceneIds;
    const index = ids.indexOf(sceneId) + offset;
    saveSceneMove(
      outline.order,
      moveScene(outline.order, sceneId, chapterId, index),
      sceneId,
    );
  };

  const moveSceneTo = (sceneId: string, chapterId: string) => {
    const end = outline.order.find((c) => c.chapterId === chapterId)!.sceneIds
      .length;
    saveSceneMove(
      outline.order,
      moveScene(outline.order, sceneId, chapterId, end),
      sceneId,
    );
  };

  // ── Drag and drop ──

  const handleDragStart = ({ active }: DragStartEvent) => {
    setDragStart(outline.order);
    if (kindOf(active.id) === "scene") setDragOutline(outline.order);
  };

  const handleDragOver = ({ active, over }: DragOverEvent) => {
    if (!over || kindOf(active.id) !== "scene" || !dragOutline) return;
    const sceneId = idOf(active.id);
    const from = chapterOf(dragOutline, sceneId);
    const to =
      kindOf(over.id) === "chapter"
        ? idOf(over.id)
        : chapterOf(dragOutline, idOf(over.id));
    if (!to || to === from) return;
    // Entering another chapter: preview the scene there, at the hovered
    // scene's place or at the end when over the chapter itself.
    const target = dragOutline.find((c) => c.chapterId === to)!.sceneIds;
    const index =
      kindOf(over.id) === "scene"
        ? target.indexOf(idOf(over.id))
        : target.length;
    setDragOutline(moveScene(dragOutline, sceneId, to, index));
  };

  const endDrag = () => {
    setDragOutline(null);
    setDragStart(null);
  };

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    const before = dragStart ?? outline.order;
    if (kindOf(active.id) === "chapter") {
      endDrag();
      if (!over || over.id === active.id) return;
      const from = before.findIndex((c) => c.chapterId === idOf(active.id));
      const to = before.findIndex((c) => c.chapterId === idOf(over.id));
      if (from === -1 || to === -1) return;
      void saveChapterOrder(moveItem(before, from, to));
      return;
    }
    const preview = dragOutline ?? before;
    endDrag();
    if (!over) return;
    const sceneId = idOf(active.id);
    const chapterId = chapterOf(preview, sceneId)!;
    let next = preview;
    if (kindOf(over.id) === "scene" && over.id !== active.id) {
      const ids = preview.find((c) => c.chapterId === chapterId)!.sceneIds;
      const to = ids.indexOf(idOf(over.id));
      if (to !== -1) next = moveScene(preview, sceneId, chapterId, to);
    }
    saveSceneMove(before, next, sceneId);
  };

  // ── Work ──

  /**
   * Saves one section's fields. Rejects on failure so the section shows the
   * error and keeps its form open.
   */
  const patch = async (
    body: Partial<Pick<Work, "title" | "synopsis" | "status" | "format">>,
  ) => {
    if (!work) return;
    const updated = await live.save(body, (sent) =>
      api<Work>(`${base}/works/${work.slug}`, {
        method: "PATCH",
        body: JSON.stringify(sent),
      }),
    );
    setWork(updated);
    // The order history names the work's parts by its format.
    if (updated.format !== work.format) setHistoryKey((k) => k + 1);
    if (updated.slug !== work.slug) {
      router.replace(`${base}/works/${updated.slug}`);
    }
  };

  const handleDeleteWork = async () => {
    if (!work) return;
    await api(`${base}/works/${work.slug}`, { method: "DELETE" });
    clearRecordDrafts([work.id, ...Object.keys(scenes)]);
    router.push(`${base}/works`);
  };

  const togglePublish = async () => {
    if (!work) return;
    setPublishing(true);
    setError(null);
    try {
      const updated = await live.save(
        { publishManuscript: !work.publishManuscript },
        (sent) =>
          api<Work>(`${base}/works/${work.slug}`, {
            method: "PATCH",
            body: JSON.stringify(sent),
          }),
      );
      setWork(updated);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Couldn't change publishing",
      );
    } finally {
      setPublishing(false);
    }
  };

  // ── Chapters ──

  const handleAddChapter = async () => {
    if (!work || !newChapterTitle.trim()) return;
    setError(null);
    try {
      const chapter = await api<Chapter>(
        `${base}/works/${work.slug}/chapters`,
        {
          method: "POST",
          body: JSON.stringify({
            title: newChapterTitle.trim(),
            sequenceNumber: outline.order.length + 1,
          }),
        },
      );
      setChapters((prev) => ({ ...prev, [chapter.id]: chapter }));
      outline.replace((current) => [
        ...current,
        { chapterId: chapter.id, sceneIds: [] },
      ]);
      setNewChapterTitle("");
      setAddingChapter(false);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : `Couldn't add ${nouns.one}`,
      );
    }
  };

  const handleSaveChapter = async () => {
    if (!editingChapter) return;
    setError(null);
    try {
      await chapterEdit.save(async ({ values, checked }) => {
        const { id, title, notes } = values!;
        const updated = await api<Chapter>(`${base}/chapters/${id}`, {
          method: "PATCH",
          body: JSON.stringify(
            checked({ title: title.trim(), notes: notes.trim() || null }),
          ),
        });
        setChapters((prev) => ({ ...prev, [updated.id]: updated }));
        setEditingChapter(null);
      });
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : `Couldn't save ${nouns.one}`,
      );
    }
  };

  // ── Scenes ──

  const handleSubmitScene = async () => {
    if (!sceneDraft) return;
    setSubmittingScene(true);
    setError(null);
    try {
      if (sceneDraft.target.kind === "edit") {
        const saved = await sceneEdit.save(
          async ({ values, record, checked }) => {
            const updated = await api<OutlineScene>(
              `${base}/scenes/${record.id}`,
              {
                method: "PATCH",
                body: JSON.stringify(checked(sceneUpdateBody(values))),
              },
            );
            setScenes((prev) => ({ ...prev, [updated.id]: updated }));
          },
        );
        if (!saved) return;
      } else {
        const { chapterId } = sceneDraft.target;
        const count =
          outline.order.find((c) => c.chapterId === chapterId)?.sceneIds
            .length ?? 0;
        const created = await api<{ id: string }>(`${base}/scenes`, {
          method: "POST",
          body: JSON.stringify({
            chapterId,
            sequenceNumber: count + 1,
            ...sceneCreateBody(sceneDraft.values),
          }),
        });
        // The create response has no relations; read the scene back so the
        // row shows its character, location, and plotline names.
        const full = await api<OutlineScene>(`${base}/scenes/${created.id}`);
        setScenes((prev) => ({ ...prev, [full.id]: { ...full, chapterId } }));
        outline.replace((current) =>
          current.map((c) =>
            c.chapterId === chapterId
              ? { ...c, sceneIds: [...c.sceneIds, full.id] }
              : c,
          ),
        );
      }
      setSceneDraft(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't save scene");
    } finally {
      setSubmittingScene(false);
    }
  };

  // Deleting a chapter or scene removes the drafts of what it deleted: the
  // kept manuscript text of each scene, and an open scene form for one.
  const confirmDelete = async () => {
    if (!pendingDelete) return;
    const deleted = pendingDelete;
    const deletedScenes =
      deleted.kind === "scene"
        ? [deleted.id]
        : (outline.order.find((c) => c.chapterId === deleted.id)?.sceneIds ??
          []);
    if (deleted.kind === "chapter") {
      await api(`${base}/chapters/${deleted.id}`, { method: "DELETE" });
      outline.replace((current) =>
        current.filter((c) => c.chapterId !== deleted.id),
      );
    } else {
      await api(`${base}/scenes/${deleted.id}`, { method: "DELETE" });
      outline.replace((current) =>
        current.map((c) => ({
          ...c,
          sceneIds: c.sceneIds.filter((id) => id !== deleted.id),
        })),
      );
    }
    clearRecordDrafts(deletedScenes);
    // A row's own form replaces its menu, so only a scene form can be open
    // for what a delete removes: one for a scene of a deleted chapter.
    const target = sceneDraft?.target;
    if (
      target &&
      (target.kind === "edit"
        ? deletedScenes.includes(target.sceneId)
        : deleted.kind === "chapter" && target.chapterId === deleted.id)
    ) {
      discardForm("scene-form");
      setSceneDraft(null);
    }
  };

  // ── Render ──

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
        <p className="text-muted-foreground">Work not found</p>
      </div>
    );
  }
  if (loadError || !work) {
    return (
      <LoadFailure
        message={loadError ?? "Couldn't load this work"}
        onRetry={() => {
          setLoading(true);
          setAttempt((n) => n + 1);
        }}
      />
    );
  }

  const sceneHref = (id: string) => `${base}/works/${work.slug}/scenes/${id}`;
  const manuscriptHref = `${base}/works/${work.slug}/manuscript`;

  const sectionKey = (section: string) =>
    sectionDraftKey(project.id, work.id, section);

  const header = (
    <RecordHeader
      eyebrow="Work"
      title={work.title}
      titleLabel="Title"
      draftKey={sectionKey("title")}
      onSaveTitle={(title) => patch({ title })}
      deleteTitle={`Delete ${work.title}?`}
      deleteDescription={`This removes the work with all its ${nouns.many}, scenes, and manuscript text. You can restore it from the project history.`}
      deleteLabel="Delete work"
      onDelete={handleDeleteWork}
      meta={`${statusLabel(work.status)} · ${formatWords(totals.words)}`}
      error={error ?? outline.error}
      actions={
        <>
          <Link
            href={`${base}/works/${work.slug}/grid`}
            className={buttonVariants({ variant: "outline" })}
          >
            <Grid3x3 />
            Story grid
          </Link>
          <Link
            href={manuscriptHref}
            className={buttonVariants({ variant: "outline" })}
          >
            <BookOpen />
            Read manuscript
          </Link>
          {isAuthor && (
            <DownloadManuscriptButton
              projectSlug={params.slug}
              work={work}
              chapters={outline.order.flatMap(
                ({ chapterId }) => chapters[chapterId] ?? [],
              )}
            />
          )}
        </>
      }
    />
  );

  const chapterIds = shown.map((c) => chapterKey(c.chapterId));

  // An open form is part of a row, which goes when someone else deletes it.
  const sceneTarget = sceneDraft?.target;
  const sceneRowGone =
    sceneTarget !== undefined &&
    !shown.some((c) =>
      sceneTarget.kind === "edit"
        ? c.sceneIds.includes(sceneTarget.sceneId)
        : c.chapterId === sceneTarget.chapterId,
    );
  const chapterRowGone =
    editingChapter !== null &&
    !shown.some((c) => c.chapterId === editingChapter.id);

  return (
    <LiveRecordPage live={live} model="Work" id={work.id}>
      <EntityRecord
        header={header}
        rail={
          <WorkDetailsPanel
            work={work}
            facts={[
              [parts, outline.order.length],
              ["Scenes", totals.scenes],
              ["Final scenes", `${totals.final} of ${totals.scenes}`],
              ["Words", totals.words.toLocaleString("en-US")],
              ["Release order", work.releaseOrder],
              ["Chronological order", work.chronologicalOrder],
            ]}
            draftKey={sectionKey("details")}
            onSave={patch}
            publishing={publishing}
            onTogglePublish={togglePublish}
          />
        }
      >
        <RecordTextSection
          projectSlug={params.slug}
          title="Synopsis"
          icon={FileText}
          value={work.synopsis}
          text={{
            model: "Work",
            id: work.id,
            field: "synopsis",
            recordName: work.title,
            reload: async () => {
              // Only the text: the outline may be moving meanwhile.
              const { synopsis } = await loadWork();
              setWork((prev) => prev && { ...prev, synopsis });
            },
          }}
          draftKey={sectionKey("synopsis")}
          onSave={(synopsis) => patch({ synopsis })}
          rows={5}
          placeholder="A summary of the work"
        />

        <WorkspaceSection
          title={parts}
          icon={BookOpen}
          count={outline.order.length}
          action={
            <div className="flex items-center gap-2">
              {outline.saving && (
                <span className="eyebrow text-muted-foreground">
                  Saving order
                </span>
              )}
              {!addingChapter && !readOnly && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setAddingChapter(true)}
                >
                  <Plus />
                  Add {nouns.one}
                </Button>
              )}
            </div>
          }
        >
          {addingChapter && (
            <form
              className="mb-4 flex items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void handleAddChapter();
              }}
            >
              <Input
                aria-label={`New ${nouns.one} title`}
                value={newChapterTitle}
                onChange={(e) => setNewChapterTitle(e.target.value)}
                placeholder={`${part} title`}
                autoFocus
              />
              <Button type="submit" disabled={!newChapterTitle.trim()}>
                Add
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setAddingChapter(false);
                  setNewChapterTitle("");
                }}
              >
                Cancel
              </Button>
            </form>
          )}
          {addingChapter && newChapterRestored && (
            <RestoredDraftNote className="-mt-2 mb-4" />
          )}

          {chapterRowGone && chapterDirty && (
            <DeletedFormWords
              note={`Someone deleted the ${nouns.one} you were editing. Copy the words you need.`}
              words={[editingChapter.title, editingChapter.notes]}
              onClose={() => {
                discardForm("chapter-form");
                setEditingChapter(null);
              }}
            />
          )}
          {sceneRowGone && sceneDirty && (
            <DeletedFormWords
              note={
                sceneTarget.kind === "edit"
                  ? "Someone deleted the scene you were editing. Copy the words you need."
                  : `Someone deleted the ${nouns.one} you were adding a scene to. Copy the words you need.`
              }
              words={[
                sceneDraft.values.title,
                sceneDraft.values.description,
                sceneDraft.values.styleNotes,
              ]}
              onClose={() => {
                discardForm("scene-form");
                setSceneDraft(null);
              }}
            />
          )}

          {shown.length === 0 && !addingChapter ? (
            <div className="rounded-xl border border-dashed py-12 text-center">
              <p className="mb-1 font-medium">No {nouns.many} yet</p>
              <WhenWritable>
                <p className="mb-5 text-sm text-muted-foreground">
                  Add the first {nouns.one}, then add scenes to it and write
                  them here.
                </p>
                <Button onClick={() => setAddingChapter(true)}>
                  <Plus />
                  Add {nouns.one}
                </Button>
              </WhenWritable>
            </div>
          ) : (
            <DndContext
              sensors={sensors}
              collisionDetection={collisions}
              onDragStart={handleDragStart}
              onDragOver={handleDragOver}
              onDragEnd={handleDragEnd}
              onDragCancel={endDrag}
              accessibility={{
                announcements: reorderAnnouncements(nameOf),
                screenReaderInstructions: reorderInstructions,
              }}
            >
              <SortableContext
                items={chapterIds}
                strategy={verticalListSortingStrategy}
              >
                <ol className="divide-y rounded-xl border" aria-label={parts}>
                  {shown.map((entry, chapterIndex) => {
                    const chapter = chapters[entry.chapterId];
                    if (!chapter) return null;
                    const open = !collapsed.has(chapter.id);
                    const title = `${part} ${chapterIndex + 1}: ${chapter.title}`;
                    return (
                      <SortableRow
                        key={chapter.id}
                        id={chapterKey(chapter.id)}
                        className="first:rounded-t-xl last:rounded-b-xl"
                      >
                        {(handle) => (
                          <div>
                            {editingChapter?.id === chapter.id ? (
                              <LiveRecordForm model="Chapter" id={chapter.id}>
                                {() => (
                                  <form
                                    className="space-y-3 p-4"
                                    onSubmit={(e) => {
                                      e.preventDefault();
                                      void handleSaveChapter();
                                    }}
                                  >
                                    <div className="space-y-1.5">
                                      <Label htmlFor="chapter-title">
                                        Title
                                      </Label>
                                      <Input
                                        id="chapter-title"
                                        value={editingChapter.title}
                                        onChange={(e) =>
                                          setEditingChapter({
                                            ...editingChapter,
                                            title: e.target.value,
                                          })
                                        }
                                        autoFocus
                                      />
                                    </div>
                                    <div className="space-y-1.5">
                                      <Label htmlFor="chapter-notes">
                                        Notes
                                      </Label>
                                      <ReferenceTextarea
                                        id="chapter-notes"
                                        projectSlug={params.slug}
                                        value={editingChapter.notes}
                                        onValueChange={(notes) =>
                                          setEditingChapter({
                                            ...editingChapter,
                                            notes,
                                          })
                                        }
                                        rows={2}
                                        placeholder={`Private notes for this ${nouns.one}`}
                                      />
                                    </div>
                                    {chapterRestored && <RestoredDraftNote />}
                                    <EditConflicts
                                      conflicts={chapterEdit.conflicts}
                                    />
                                    <div className="flex gap-2">
                                      <Button
                                        type="submit"
                                        disabled={
                                          !editingChapter.title.trim() ||
                                          chapterEdit.conflicts.length > 0
                                        }
                                      >
                                        Save
                                      </Button>
                                      <Button
                                        type="button"
                                        variant="ghost"
                                        onClick={() => setEditingChapter(null)}
                                      >
                                        Cancel
                                      </Button>
                                    </div>
                                  </form>
                                )}
                              </LiveRecordForm>
                            ) : (
                              <div className="flex items-center gap-2 px-2 py-2.5 sm:px-3">
                                <DragHandle
                                  label={`Reorder ${title}`}
                                  handle={handle}
                                />
                                <button
                                  type="button"
                                  aria-expanded={open}
                                  aria-controls={`chapter-${chapter.id}-scenes`}
                                  onClick={() =>
                                    setCollapsed((prev) => {
                                      const next = new Set(prev);
                                      if (next.has(chapter.id)) {
                                        next.delete(chapter.id);
                                      } else {
                                        next.add(chapter.id);
                                      }
                                      return next;
                                    })
                                  }
                                  className="flex min-w-0 flex-1 items-center gap-2 rounded-md py-1 text-left"
                                >
                                  <ChevronRight
                                    aria-hidden
                                    className={cn(
                                      "size-4 shrink-0 text-muted-foreground transition-transform",
                                      open && "rotate-90",
                                    )}
                                  />
                                  <span className="shrink-0 text-muted-foreground">
                                    {part} {chapterIndex + 1}
                                  </span>
                                  <span className="truncate font-medium">
                                    {chapter.title}
                                  </span>
                                </button>
                                <span className="hidden shrink-0 font-mono text-xs text-muted-foreground sm:inline">
                                  {entry.sceneIds.length}{" "}
                                  {entry.sceneIds.length === 1
                                    ? "scene"
                                    : "scenes"}{" "}
                                  · {formatWords(wordsIn(entry.sceneIds))}
                                </span>
                                <RowMenu
                                  label={`Actions for ${title}`}
                                  onMoveUp={
                                    chapterIndex > 0
                                      ? () => moveChapterBy(chapter.id, -1)
                                      : undefined
                                  }
                                  onMoveDown={
                                    chapterIndex < shown.length - 1
                                      ? () => moveChapterBy(chapter.id, 1)
                                      : undefined
                                  }
                                >
                                  <DropdownMenuItem
                                    render={
                                      <Link
                                        href={`${manuscriptHref}?chapter=${chapter.id}`}
                                      />
                                    }
                                  >
                                    <BookOpen />
                                    Read {nouns.one}
                                  </DropdownMenuItem>
                                  <WhenWritable>
                                    <DropdownMenuItem
                                      onClick={() =>
                                        leaveChapter(() => {
                                          chapterEdit.begin(chapter);
                                          setEditingChapter(
                                            chapterFormValues(chapter),
                                          );
                                        })
                                      }
                                    >
                                      <Pencil />
                                      Edit {nouns.one}
                                    </DropdownMenuItem>
                                    <DropdownMenuItem
                                      variant="destructive"
                                      onClick={() =>
                                        setPendingDelete({
                                          kind: "chapter",
                                          id: chapter.id,
                                          name: chapter.title,
                                          scenes: entry.sceneIds.length,
                                        })
                                      }
                                    >
                                      <Trash2 />
                                      Delete {nouns.one}
                                    </DropdownMenuItem>
                                  </WhenWritable>
                                </RowMenu>
                              </div>
                            )}

                            {open && (
                              <div
                                id={`chapter-${chapter.id}-scenes`}
                                className="pb-3 pl-4 pr-2 sm:pl-12 sm:pr-3"
                              >
                                {chapter.notes &&
                                  editingChapter?.id !== chapter.id && (
                                    <p className="mb-2 text-sm text-muted-foreground">
                                      <InlineReferences
                                        projectSlug={params.slug}
                                        text={chapter.notes}
                                      />
                                    </p>
                                  )}
                                <SortableContext
                                  items={entry.sceneIds.map(sceneKey)}
                                  strategy={verticalListSortingStrategy}
                                >
                                  <ol
                                    className={cn(
                                      "divide-y rounded-lg border",
                                      entry.sceneIds.length === 0 && "hidden",
                                    )}
                                    aria-label={`Scenes in ${title}`}
                                  >
                                    {entry.sceneIds.map(
                                      (sceneId, sceneIndex) => {
                                        const scene = scenes[sceneId];
                                        if (!scene) return null;
                                        const name =
                                          scene.title ?? "Untitled scene";
                                        if (
                                          sceneDraft?.target.kind === "edit" &&
                                          sceneDraft.target.sceneId === scene.id
                                        ) {
                                          return (
                                            <li key={scene.id} className="p-4">
                                              {sceneRestored && (
                                                <RestoredDraftNote className="mb-3" />
                                              )}
                                              <LiveRecordForm
                                                model="Scene"
                                                id={scene.id}
                                              >
                                                {(others) => (
                                                  <>
                                                    {others}
                                                    <SceneForm
                                                      projectSlug={params.slug}
                                                      idPrefix={`scene-${scene.id}`}
                                                      values={sceneDraft.values}
                                                      onChange={(values) =>
                                                        setSceneDraft({
                                                          ...sceneDraft,
                                                          values,
                                                        })
                                                      }
                                                      pickers={pickers}
                                                      format={format}
                                                      onSubmit={
                                                        handleSubmitScene
                                                      }
                                                      onCancel={() =>
                                                        setSceneDraft(null)
                                                      }
                                                      submitLabel="Save scene"
                                                      submitting={
                                                        submittingScene
                                                      }
                                                      conflicts={
                                                        sceneEdit.conflicts
                                                      }
                                                    />
                                                  </>
                                                )}
                                              </LiveRecordForm>
                                            </li>
                                          );
                                        }
                                        return (
                                          <SceneRow
                                            key={scene.id}
                                            scene={scene}
                                            name={name}
                                            position={sceneIndex + 1}
                                            projectSlug={params.slug}
                                            href={sceneHref(scene.id)}
                                            onMoveUp={
                                              sceneIndex > 0
                                                ? () =>
                                                    moveSceneBy(scene.id, -1)
                                                : undefined
                                            }
                                            onMoveDown={
                                              sceneIndex <
                                              entry.sceneIds.length - 1
                                                ? () => moveSceneBy(scene.id, 1)
                                                : undefined
                                            }
                                            otherChapters={shown
                                              .map((c, i) => ({
                                                id: c.chapterId,
                                                label: `${part} ${i + 1}: ${chapters[c.chapterId]?.title ?? ""}`,
                                              }))
                                              .filter(
                                                (c) => c.id !== entry.chapterId,
                                              )}
                                            onMoveTo={(target) =>
                                              moveSceneTo(scene.id, target)
                                            }
                                            onEdit={() =>
                                              leaveScene(() => {
                                                sceneEdit.begin(scene);
                                                setSceneDraft({
                                                  target: {
                                                    kind: "edit",
                                                    sceneId: scene.id,
                                                  },
                                                  values:
                                                    sceneFormValues(scene),
                                                });
                                              })
                                            }
                                            onDelete={() =>
                                              setPendingDelete({
                                                kind: "scene",
                                                id: scene.id,
                                                name,
                                              })
                                            }
                                          />
                                        );
                                      },
                                    )}
                                  </ol>
                                </SortableContext>

                                {sceneDraft?.target.kind === "add" &&
                                sceneDraft.target.chapterId === chapter.id ? (
                                  <div className="mt-3 rounded-lg border border-dashed p-4">
                                    {sceneRestored && (
                                      <RestoredDraftNote className="mb-3" />
                                    )}
                                    <SceneForm
                                      projectSlug={params.slug}
                                      idPrefix={`new-scene-${chapter.id}`}
                                      values={sceneDraft.values}
                                      onChange={(values) =>
                                        setSceneDraft({ ...sceneDraft, values })
                                      }
                                      pickers={pickers}
                                      format={format}
                                      onSubmit={handleSubmitScene}
                                      onCancel={() => setSceneDraft(null)}
                                      submitLabel="Add scene"
                                      submitting={submittingScene}
                                    />
                                  </div>
                                ) : readOnly ? null : (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    className="mt-2 text-muted-foreground"
                                    onClick={() =>
                                      leaveScene(() =>
                                        setSceneDraft({
                                          target: {
                                            kind: "add",
                                            chapterId: chapter.id,
                                          },
                                          values: sceneFormValues(),
                                        }),
                                      )
                                    }
                                  >
                                    <Plus />
                                    Add scene
                                  </Button>
                                )}
                                <PartQuests
                                  projectSlug={params.slug}
                                  partTitle={title}
                                  quests={questsByPart.get(chapter.id)}
                                />
                              </div>
                            )}
                          </div>
                        )}
                      </SortableRow>
                    );
                  })}
                </ol>
              </SortableContext>
            </DndContext>
          )}
        </WorkspaceSection>

        <HistorySection
          projectSlug={params.slug}
          targetModel="WorkOutline"
          targetId={work.id}
          title="Order history"
          reloadKey={historyKey}
          onUndone={() =>
            void fetchWork()
              .then(applyWork)
              .catch(() =>
                setError("Undone. Reload the page to see the restored order."),
              )
          }
        />

        <ConfirmDeleteDialog
          open={pendingDelete !== null}
          onOpenChange={(open) => !open && setPendingDelete(null)}
          title={`Delete ${pendingDelete?.name ?? ""}?`}
          description={
            pendingDelete?.kind === "chapter"
              ? pendingDelete.scenes === 0
                ? `This removes the empty ${nouns.one}. You can restore it from the project history.`
                : `This removes the ${nouns.one} and its ${pendingDelete.scenes === 1 ? "scene" : `${pendingDelete.scenes} scenes`}, including their manuscript text. You can restore it from the project history.`
              : "This removes the scene and its manuscript text. You can restore it from the project history."
          }
          confirmLabel={
            pendingDelete?.kind === "chapter"
              ? `Delete ${nouns.one}`
              : "Delete scene"
          }
          onConfirm={confirmDelete}
        />
        {pickerDialog}
      </EntityRecord>
    </LiveRecordPage>
  );
}

/**
 * The rail panel of a work: its format and status, edited as one section with its Edit
 * button in the panel's header, then counts the outline determines, then the
 * manuscript's publishing switch, which saves as soon as it is pressed.
 */
function WorkDetailsPanel({
  work,
  facts,
  draftKey,
  onSave,
  publishing,
  onTogglePublish,
}: {
  work: Work;
  /** Read-only rows after the format and status, as label and value. */
  facts: [string, React.ReactNode][];
  /** From sectionDraftKey. */
  draftKey: string;
  /** Receives only the fields that changed. */
  onSave: (changed: Partial<WorkDetails>) => Promise<void>;
  publishing: boolean;
  onTogglePublish: () => void;
}) {
  const section = useSectionEdit<WorkDetails>({
    draftKey,
    initial: { status: work.status, format: work.format },
    meanwhile: wordsOf(
      { status: "Status", format: "Format" },
      {
        status: (value) => statusLabel(value as WorkStatus),
        format: (value) => WORK_FORMAT_RULES[value as WorkFormat].label,
      },
    ),
    onSave: ({ status, format }) =>
      onSave({
        ...(status !== work.status && { status }),
        ...(format !== work.format && { format }),
      }),
  });
  const factRow = (label: string, value: React.ReactNode) => (
    <div
      key={label}
      className="flex items-baseline justify-between gap-4 px-4 py-2.5"
    >
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right font-medium">{value}</dd>
    </div>
  );

  return (
    <SignalPanel
      label="Details"
      action={<SectionEditButton section={section} label="details" />}
    >
      <SmoothHeight view={section.editing}>
        {section.editing ? (
          <SectionForm section={section} className="space-y-4 p-4">
            <div className="space-y-1.5">
              <Label htmlFor="work-format">Format</Label>
              <Select
                value={section.values.format}
                onValueChange={(v) =>
                  v &&
                  section.setValues((current) => ({
                    ...current,
                    format: v as WorkFormat,
                  }))
                }
              >
                <SelectTrigger
                  id="work-format"
                  aria-describedby="work-format-note"
                  className="w-full"
                >
                  <SelectValue>
                    {WORK_FORMAT_RULES[section.values.format].label}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {WORK_FORMATS.map((format) => (
                    <SelectItem key={format} value={format}>
                      {WORK_FORMAT_RULES[format].label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p
                id="work-format-note"
                className="text-xs text-muted-foreground"
              >
                Changing the format changes what the{" "}
                {partNouns(work.format).many} are called. Your outline and
                writing stay as they are.
              </p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="work-status">Status</Label>
              <Select
                value={section.values.status}
                onValueChange={(v) =>
                  v &&
                  section.setValues((current) => ({
                    ...current,
                    status: v as WorkStatus,
                  }))
                }
              >
                <SelectTrigger id="work-status" className="w-full">
                  <SelectValue>
                    {statusLabel(section.values.status)}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {STATUSES.map((s) => (
                    <SelectItem key={s.value} value={s.value}>
                      {s.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </SectionForm>
        ) : (
          <dl className="divide-y text-sm">
            {factRow(
              "Format",
              <span className="inline-flex items-center gap-1.5">
                <WorkFormatIcon
                  format={work.format}
                  className="size-3.5 text-muted-foreground"
                />
                {WORK_FORMAT_RULES[work.format].label}
              </span>,
            )}
            {factRow("Status", statusLabel(work.status))}
            {facts.map(([label, value]) => factRow(label, value))}
          </dl>
        )}
      </SmoothHeight>
      <div className="space-y-3 border-t p-4">
        <p className="flex items-center gap-2 text-sm font-medium">
          {work.publishManuscript ? (
            <Globe aria-hidden className="size-4 text-signal" />
          ) : (
            <Lock aria-hidden className="size-4 text-muted-foreground" />
          )}
          {work.publishManuscript
            ? "Manuscript published"
            : "Manuscript private"}
        </p>
        <p className="text-xs text-muted-foreground">
          {work.publishManuscript
            ? "If this world is public, wiki readers can read the prose of every scene in this work."
            : `The public wiki shows ${partNouns(work.format).one} and scene titles and descriptions, never the prose.`}
        </p>
        <WhenWritable>
          <Button
            variant="outline"
            size="sm"
            onClick={onTogglePublish}
            disabled={publishing}
          >
            {publishing
              ? "Saving..."
              : work.publishManuscript
                ? "Make manuscript private"
                : "Publish manuscript"}
          </Button>
        </WhenWritable>
      </div>
    </SignalPanel>
  );
}

function SceneRow({
  scene,
  name,
  position,
  projectSlug,
  href,
  onMoveUp,
  onMoveDown,
  otherChapters,
  onMoveTo,
  onEdit,
  onDelete,
}: {
  scene: OutlineScene;
  name: string;
  position: number;
  projectSlug: string;
  href: string;
  onMoveUp?: () => void;
  onMoveDown?: () => void;
  otherChapters: { id: string; label: string }[];
  onMoveTo: (chapterId: string) => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const facts = [
    scene.characters.length > 0 &&
      castOf(scene)
        .map((c) => (c.isPov ? `${c.entity.name} (POV)` : c.entity.name))
        .join(", "),
    scene.locations.length > 0 && scene.locations.map((l) => l.name).join(", "),
    scene.plotlines.length > 0 && scene.plotlines.map((p) => p.name).join(", "),
    scene.timelineEvent?.name,
  ].filter((fact): fact is string => Boolean(fact));

  return (
    <SortableRow id={sceneKey(scene.id)}>
      {(handle) => (
        <div className="flex items-start gap-2 px-2 py-2.5">
          <DragHandle label={`Reorder scene ${name}`} handle={handle} />
          <div className="min-w-0 flex-1 pt-0.5">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <span className="font-mono text-xs text-muted-foreground">
                {position}.
              </span>
              <Link href={href} className="font-medium hover:underline">
                {name}
              </Link>
              <DraftStatusChip status={scene.draftStatus} />
            </div>
            {scene.description && (
              <p className="mt-0.5 line-clamp-2 text-sm text-muted-foreground">
                <InlineReferences
                  projectSlug={projectSlug}
                  text={scene.description}
                />
              </p>
            )}
            {facts.length > 0 && (
              <p className="mt-1 text-xs text-muted-foreground">
                {facts.join(" · ")}
              </p>
            )}
          </div>
          <span className="hidden shrink-0 pt-1 font-mono text-xs text-muted-foreground sm:inline">
            {formatWords(scene.wordCount)}
          </span>
          {/* The scene's name already links to it, so a read-only world
              has nothing left in the menu. */}
          <WhenWritable>
            <RowMenu
              label={`Actions for scene ${name}`}
              onMoveUp={onMoveUp}
              onMoveDown={onMoveDown}
            >
              {otherChapters.map((chapter) => (
                <DropdownMenuItem
                  key={chapter.id}
                  onClick={() => onMoveTo(chapter.id)}
                >
                  <ChevronRight />
                  <span className="truncate">Move to {chapter.label}</span>
                </DropdownMenuItem>
              ))}
              <DropdownMenuItem render={<Link href={href} />}>
                <PenLine />
                Write
              </DropdownMenuItem>
              <DropdownMenuItem onClick={onEdit}>
                <Pencil />
                Edit outline
              </DropdownMenuItem>
              <DropdownMenuItem variant="destructive" onClick={onDelete}>
                <Trash2 />
                Delete scene
              </DropdownMenuItem>
            </RowMenu>
          </WhenWritable>
        </div>
      )}
    </SortableRow>
  );
}
