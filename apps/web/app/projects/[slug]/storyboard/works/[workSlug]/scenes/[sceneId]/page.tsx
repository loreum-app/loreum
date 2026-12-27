"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useRouteParams } from "@/lib/use-route-params";
import Link from "next/link";
import { ageText, countWords } from "@loreum/references";
import {
  WORK_FORMAT_RULES,
  type SceneCastSuggestion,
  type SceneDraftStatus,
  type WorkFormat,
} from "@loreum/types";
import { Button } from "@loreum/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@loreum/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loreum/ui/select";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  History,
  PanelRightClose,
  PanelRightOpen,
} from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { useBreadcrumbLabel } from "@/lib/breadcrumb-labels";
import { DRAFT_STATUSES, formatWords } from "@/lib/storyboard";
import {
  confirmNavigation,
  useUnsavedChangesGuard,
} from "@/lib/unsaved-changes";
import { clearDraft, readDraft, writeDraft } from "@/lib/manuscript-draft";
import { isChangedMeanwhile, useLivePage } from "@/lib/live/live-page";
import { LiveRecordPage } from "@/components/live/live-record";
import { useAuth } from "@/lib/auth-context";
import {
  useProject,
  useWorldReadOnly,
  useWritesTogether,
} from "@/lib/project-context";
import { cn } from "@/lib/utils";
import {
  useTextPlace,
  WhyInForm,
} from "@/components/co-editing/edited-together";
import type { Ending } from "@/lib/co-editing/shared-text";
import type { TextTogetherProps } from "@/components/co-editing/text-together";
import { TogetherLoader } from "@/components/co-editing/together-loader";
import { WordsPanel } from "@/components/co-editing/words-panel";
import { HistorySection } from "@/components/history-section";
import { LoadFailure } from "@/components/load-failure";
import { InlineReferences } from "@/components/references/inline-references";
import { ProjectReferenceMarkdown } from "@/components/references/project-reference-markdown";
import { ReferenceTextarea } from "@/components/references/reference-textarea";
import { DraftStatusChip } from "@/components/storyboard/draft-status-chip";
import { SignalDot } from "@/components/signal-panel";
import { appHrefForEntity } from "@/lib/references";
import type { OutlineScene } from "@/components/storyboard/scene-form";

interface SceneDetail extends OutlineScene {
  castSuggestions?: SceneCastSuggestion[];
  content: string | null;
  contentHash: string;
  updatedAt: string;
  chapter: {
    id: string;
    title: string;
    sequenceNumber: number;
    work: { id: string; title: string; slug: string; format: WorkFormat };
  };
  previousScene: { id: string; title: string | null } | null;
  nextScene: { id: string; title: string | null } | null;
}

type SaveState =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "error"; message: string; conflict: boolean };

const OUTLINE_PANEL_KEY = "loreum:writing-outline-hidden";

/**
 * The writing view: one scene's prose in a wide editor, its outline beside
 * it, and the previous and next scenes of the work.
 *
 * Where authors write together (useWritesTogether), the text saves by itself
 * and the server merges what everyone types. Otherwise saving is explicit
 * (Save or Ctrl/Cmd+S, and before moving to another
 * scene), so each save is one entry in the project history that can be
 * undone. Unsaved text is kept in this browser until it is saved, and
 * leaving the page with unsaved changes asks first. A save is refused if the
 * scene's text changed elsewhere since it was loaded.
 */
export default function WriteScenePage() {
  const params = useRouteParams<{
    slug: string;
    workSlug: string;
    sceneId: string;
  }>();
  const router = useRouter();
  const { project } = useProject();
  // A read-only world shows the scene's text to read, without the editor,
  // Save, the status picker, or cast additions.
  const readOnly = useWorldReadOnly();
  const writesTogether = useWritesTogether();
  // The scene whose text can't be written together, so it has Save.
  const [inForm, setInForm] = useState<{
    sceneId: string;
    because?: Ending;
  } | null>(null);
  const together = writesTogether && inForm?.sceneId !== params.sceneId;
  const [togetherWords, setTogetherWords] = useState<number | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const base = `/projects/${params.slug}/storyboard`;

  const [scene, setScene] = useState<SceneDetail | null>(null);
  useBreadcrumbLabel(
    // Another scene's title stays loaded while the next one is fetched.
    scene?.id === params.sceneId ? (scene.title ?? "Untitled scene") : "Scene",
  );
  useBreadcrumbLabel(
    scene?.chapter.work.title,
    `${base}/works/${params.workSlug}`,
  );
  const [castError, setCastError] = useState<string | null>(null);
  /** Suggestions being added, whose buttons wait for the server. */
  const [adding, setAdding] = useState<ReadonlySet<string>>(new Set());
  // Why the scene in the URL failed to load, if it did. Keyed by id, so
  // moving to another scene never shows the previous one's failure.
  const [failure, setFailure] = useState<{
    sceneId: string;
    notFound: boolean;
    message: string;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);

  const [text, setText] = useState("");
  const [savedText, setSavedText] = useState("");
  const [baseHash, setBaseHash] = useState("");
  const [saveState, setSaveState] = useState<SaveState>({ kind: "idle" });
  const [statusError, setStatusError] = useState<string | null>(null);
  const [recovered, setRecovered] = useState<{
    text: string;
    at: string;
    stale: boolean;
  } | null>(null);
  // Read once on mount; the panel renders only after the scene loads, so
  // the server's render never depends on it.
  const [outlineHidden, setOutlineHidden] = useState(() => {
    try {
      return window.localStorage.getItem(OUTLINE_PANEL_KEY) === "true";
    } catch {
      return false;
    }
  });

  const dirty = text !== savedText;

  const toggleOutline = () => {
    setOutlineHidden((hidden) => {
      try {
        window.localStorage.setItem(OUTLINE_PANEL_KEY, String(!hidden));
      } catch {
        // Not remembered when storage is blocked.
      }
      return !hidden;
    });
  };

  const loadScene = useCallback(
    () => api<SceneDetail>(`${base}/scenes/${params.sceneId}`),
    [base, params.sceneId],
  );
  const showText = useCallback((loaded: SceneDetail) => {
    const content = loaded.content ?? "";
    setText(content);
    setSavedText(content);
    setBaseHash(loaded.contentHash);
  }, []);

  // What the page asked about a scene can arrive when it shows another one.
  const openScene = useRef(params.sceneId);
  useEffect(() => {
    openScene.current = params.sceneId;
  }, [params.sceneId]);

  const live = useLivePage({
    ...(scene && { record: { model: "Scene" as const, id: scene.id } }),
    shown: scene?.id === params.sceneId ? scene : null,
    load: loadScene,
    show: (loaded) => {
      if (loaded.id !== openScene.current) return;
      setScene(loaded);
      // Typed text stays, and its save is refused: it was typed over the
      // text the scene had before.
      if (!dirty) showText(loaded);
    },
    saved: scene && { ...scene },
  });
  const { beginEditing } = live;
  useEffect(() => {
    if (dirty) return beginEditing();
  }, [dirty, beginEditing]);

  useEffect(() => {
    let stale = false;
    loadScene()
      .then((loaded) => {
        if (stale) return;
        const content = loaded.content ?? "";
        setScene(loaded);
        showText(loaded);
        setSaveState({ kind: "idle" });
        setFailure(null);
        const draft = readDraft(loaded.id);
        if (draft && draft.text !== content) {
          setRecovered({
            text: draft.text,
            at: draft.at,
            stale: draft.baseHash !== loaded.contentHash,
          });
        } else {
          setRecovered(null);
          if (draft) clearDraft(loaded.id);
        }
      })
      .catch((err: unknown) => {
        if (stale) return;
        setFailure({
          sceneId: params.sceneId,
          notFound: err instanceof ApiError && err.status === 404,
          message:
            err instanceof ApiError ? err.message : "Couldn't load this scene",
        });
      });
    return () => {
      stale = true;
    };
  }, [loadScene, showText, params.sceneId, attempt]);

  // Keep unsaved text in this browser, a moment after typing stops, and
  // forget it once the text matches the saved text again. `kept` is the
  // scene whose draft this editor wrote: a draft found on load stays until
  // the writer restores or discards it.
  const kept = useRef<string | null>(null);
  useEffect(() => {
    if (!scene) return;
    if (!dirty) {
      if (kept.current === scene.id) {
        clearDraft(scene.id);
        kept.current = null;
      }
      return;
    }
    const timer = window.setTimeout(() => {
      writeDraft(scene.id, {
        text,
        baseHash,
        at: new Date().toISOString(),
        projectId: project.id,
      });
      kept.current = scene.id;
    }, 400);
    return () => window.clearTimeout(timer);
  }, [scene, dirty, text, baseHash, project.id]);

  // Leaving the page asks first; Discard drops the text kept in this browser.
  useUnsavedChangesGuard(dirty, () => {
    if (scene) clearDraft(scene.id);
  });

  const save = useCallback(async (): Promise<boolean> => {
    if (!scene) return false;
    if (!dirty) return true;
    setSaveState({ kind: "saving" });
    const sent = text;
    try {
      const updated = await api<SceneDetail>(`${base}/scenes/${scene.id}`, {
        method: "PATCH",
        body: JSON.stringify({ content: sent, baseContentHash: baseHash }),
      });
      clearDraft(scene.id);
      if (scene.id !== openScene.current) return true;
      setSavedText(sent);
      setBaseHash(updated.contentHash);
      setScene((prev) =>
        prev
          ? {
              ...prev,
              wordCount: updated.wordCount,
              // The saved text can link someone new, or no longer link them.
              castSuggestions: updated.castSuggestions,
            }
          : prev,
      );
      setSaveState({ kind: "idle" });
      setRecovered(null);
      return true;
    } catch (err) {
      if (scene.id !== openScene.current) return false;
      setSaveState({
        kind: "error",
        message:
          err instanceof ApiError ? err.message : "Couldn't save. Try again.",
        conflict: err instanceof ApiError && err.status === 409,
      });
      return false;
    }
  }, [scene, dirty, text, base, baseHash]);

  // Ctrl/Cmd+S saves instead of opening the browser's save dialog.
  const saveRef = useRef(save);
  useEffect(() => {
    saveRef.current = save;
  }, [save]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void saveRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  /** Loads what a save of the text written together may have changed. */
  const reloadText = useCallback(async () => {
    const loaded = await loadScene();
    if (loaded.id !== openScene.current) return;
    showText(loaded);
    setScene((prev) =>
      prev?.id === loaded.id
        ? {
            ...prev,
            wordCount: loaded.wordCount,
            castSuggestions: loaded.castSuggestions,
          }
        : prev,
    );
  }, [loadScene, showText]);

  // Set once the text is saved. The effect runs after the render in which its
  // guard went, so it asks only about words that no save covers.
  const [destination, setDestination] = useState<{ href: string } | null>(null);
  useEffect(() => {
    if (destination) confirmNavigation(() => router.push(destination.href));
  }, [destination, router]);
  const goTo = async (sceneId: string) => {
    if (await save()) {
      setDestination({
        href: `${base}/works/${params.workSlug}/scenes/${sceneId}`,
      });
    }
  };

  const changeStatus = async (draftStatus: SceneDraftStatus) => {
    if (!scene) return;
    const previous = scene.draftStatus;
    setScene({ ...scene, draftStatus });
    setStatusError(null);
    try {
      await live.save({ draftStatus }, (sent) =>
        api(`${base}/scenes/${scene.id}`, {
          method: "PATCH",
          body: JSON.stringify(sent),
        }),
      );
    } catch (err) {
      // After someone else's change the page shows their status already.
      if (!isChangedMeanwhile(err))
        setScene((prev) => (prev ? { ...prev, draftStatus: previous } : prev));
      setStatusError(
        err instanceof ApiError ? err.message : "Couldn't change the status",
      );
    }
  };

  const failed = failure?.sceneId === params.sceneId ? failure : null;
  if (failed?.notFound || live.hidden) {
    return (
      <div className="flex items-center justify-center py-24">
        <p className="text-muted-foreground">Scene not found</p>
      </div>
    );
  }
  if (failed) {
    return (
      <LoadFailure
        message={failed.message}
        onRetry={() => setAttempt((n) => n + 1)}
      />
    );
  }
  if (!scene || scene.id !== params.sceneId) {
    return (
      <div className="flex items-center justify-center py-24">
        <p className="text-muted-foreground">Loading...</p>
      </div>
    );
  }

  const work = scene.chapter.work;
  const workHref = `${base}/works/${work.slug}`;
  const title = scene.title ?? "Untitled scene";
  const liveWords =
    together && togetherWords !== null ? togetherWords : countWords(text);
  const povs = scene.characters.filter((c) => c.isPov);
  const others = scene.characters.filter((c) => !c.isPov);

  async function addToCast(suggestion: SceneCastSuggestion) {
    if (!scene) return;
    setCastError(null);
    setAdding((prev) => new Set(prev).add(suggestion.id));
    try {
      // Add-only: the server merges it into the stored cast, so another add
      // or an MCP edit made since this page loaded is kept.
      const updated = await api<SceneDetail>(`${base}/scenes/${scene.id}`, {
        method: "PATCH",
        body: JSON.stringify({ addCharacterSlugs: [suggestion.slug] }),
      });
      setScene((prev) =>
        prev
          ? {
              ...prev,
              characters: updated.characters,
              castSuggestions: updated.castSuggestions,
            }
          : prev,
      );
    } catch (err) {
      setCastError(
        err instanceof ApiError ? err.message : "Couldn't add to the cast.",
      );
    } finally {
      setAdding((prev) => {
        const next = new Set(prev);
        next.delete(suggestion.id);
        return next;
      });
    }
  }

  const saveLabel =
    saveState.kind === "saving"
      ? "Saving..."
      : dirty
        ? "Unsaved changes"
        : "All changes saved";

  return (
    <LiveRecordPage live={live} model="Scene" id={scene.id}>
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        <div className="sticky top-0 z-20 -mx-4 border-b bg-background/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <Link
                href={workHref}
                className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
              >
                <ArrowLeft aria-hidden className="size-3.5" />
                {work.title}
              </Link>
              <p className="eyebrow mt-1 flex items-center gap-2 text-muted-foreground">
                <SignalDot />
                {WORK_FORMAT_RULES[work.format].part}{" "}
                {scene.chapter.sequenceNumber} · {scene.chapter.title}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span
                className="font-mono text-xs text-muted-foreground"
                // Others' typing changes it too when the text is shared.
                aria-live={together ? undefined : "polite"}
              >
                {formatWords(liveWords)}
              </span>
              {readOnly ? (
                <DraftStatusChip status={scene.draftStatus} />
              ) : (
                <>
                  <Select
                    items={DRAFT_STATUSES}
                    value={scene.draftStatus}
                    onValueChange={(v) =>
                      v && changeStatus(v as SceneDraftStatus)
                    }
                  >
                    <SelectTrigger aria-label="Draft status" className="w-32">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {DRAFT_STATUSES.map((s) => (
                        <SelectItem key={s.value} value={s.value}>
                          {s.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {together ? (
                    <Button
                      variant="outline"
                      onClick={() => setHistoryOpen(true)}
                    >
                      <History />
                      History
                    </Button>
                  ) : (
                    <>
                      <span
                        className="hidden text-xs text-muted-foreground md:inline"
                        aria-live="polite"
                      >
                        {saveLabel}
                      </span>
                      <Button
                        onClick={() => void save()}
                        disabled={!dirty || saveState.kind === "saving"}
                      >
                        Save
                      </Button>
                    </>
                  )}
                </>
              )}
              <Button
                variant="ghost"
                size="icon"
                onClick={toggleOutline}
                aria-label={outlineHidden ? "Show outline" : "Hide outline"}
                aria-pressed={!outlineHidden}
              >
                {outlineHidden ? <PanelRightOpen /> : <PanelRightClose />}
              </Button>
            </div>
          </div>
        </div>

        {(saveState.kind === "error" || statusError) && (
          <div
            role="alert"
            className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/40 px-4 py-3 text-sm"
          >
            <span className="text-destructive">
              {saveState.kind === "error" ? saveState.message : statusError}
            </span>
            {saveState.kind === "error" && saveState.conflict && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setAttempt((n) => n + 1)}
              >
                Reload scene
              </Button>
            )}
          </div>
        )}

        {recovered && together && (
          <div className="mt-4">
            <WordsPanel
              message={`You typed here on ${new Date(recovered.at).toLocaleString()}, before Loreum saved texts by itself, and this was never saved. Copy what you need into the text. This browser keeps it until you dismiss it or sign out.`}
              words={recovered.text}
              onDismiss={() => {
                clearDraft(scene.id);
                setRecovered(null);
              }}
            />
          </div>
        )}

        {recovered && !readOnly && !together && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm">
            <span>
              This browser kept unsaved text for this scene from{" "}
              {new Date(recovered.at).toLocaleString()}.
              {recovered.stale &&
                " The saved scene changed after that, so restoring replaces the newer text when you save."}
            </span>
            <span className="flex gap-2">
              <Button
                size="sm"
                onClick={() => {
                  // The restored text is this editor's draft now, so editing
                  // it back to the saved text forgets it.
                  kept.current = scene.id;
                  setText(recovered.text);
                  setRecovered(null);
                }}
              >
                Restore unsaved text
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  clearDraft(scene.id);
                  setRecovered(null);
                }}
              >
                Discard it
              </Button>
            </span>
          </div>
        )}

        <div
          className={
            outlineHidden
              ? "mt-8"
              : "mt-8 grid gap-10 lg:grid-cols-[minmax(0,1fr)_18rem]"
          }
        >
          <div className="mx-auto w-full max-w-[72ch]">
            <h1 className="text-[clamp(1.6rem,3vw,2.2rem)] leading-tight tracking-[-0.03em]">
              {title}
            </h1>
            {readOnly ? (
              <div className="mt-6">
                {text.trim() ? (
                  <ProjectReferenceMarkdown
                    projectSlug={params.slug}
                    className="text-[1.0625rem]! leading-8!"
                  >
                    {text}
                  </ProjectReferenceMarkdown>
                ) : (
                  <p className="text-muted-foreground">No text yet.</p>
                )}
              </div>
            ) : together ? (
              <div className="mt-6">
                <SceneTextTogether
                  key={scene.id}
                  scene={scene}
                  onWordCount={setTogetherWords}
                  onSaved={() => void reloadText().catch(() => {})}
                  onUseForm={(because) => {
                    // The form opens with the text as it is now.
                    void reloadText()
                      .catch(() => {})
                      .then(() => setInForm({ sceneId: scene.id, because }));
                  }}
                />
              </div>
            ) : (
              <div className="mt-6">
                {inForm?.sceneId === scene.id && (
                  <WhyInForm because={inForm.because} />
                )}
                <ReferenceTextarea
                  projectSlug={params.slug}
                  aria-label={manuscriptLabel(title)}
                  value={text}
                  onValueChange={setText}
                  rows={MANUSCRIPT_ROWS}
                  placeholder={MANUSCRIPT_PLACEHOLDER}
                  className={MANUSCRIPT_CLASSES}
                />
              </div>
            )}
            <nav
              aria-label="Scenes"
              className="mt-10 flex items-center justify-between gap-4 border-t pt-6"
            >
              {scene.previousScene ? (
                <Button
                  variant="ghost"
                  onClick={() => void goTo(scene.previousScene!.id)}
                >
                  <ChevronLeft />
                  <span className="truncate">
                    {scene.previousScene.title ?? "Untitled scene"}
                  </span>
                </Button>
              ) : (
                <span />
              )}
              {scene.nextScene ? (
                <Button
                  variant="ghost"
                  onClick={() => void goTo(scene.nextScene!.id)}
                >
                  <span className="truncate">
                    {scene.nextScene.title ?? "Untitled scene"}
                  </span>
                  <ChevronRight />
                </Button>
              ) : (
                <span />
              )}
            </nav>
          </div>

          {!outlineHidden && (
            <aside aria-label="Scene outline" className="text-sm">
              <div className="space-y-5 lg:sticky lg:top-24">
                <div>
                  <p className="eyebrow text-muted-foreground">Outline</p>
                  {scene.description ? (
                    <p className="mt-2 leading-relaxed">
                      <InlineReferences
                        projectSlug={params.slug}
                        text={scene.description}
                      />
                    </p>
                  ) : (
                    <p className="mt-2 text-muted-foreground">
                      No description yet.
                    </p>
                  )}
                </div>
                <dl className="divide-y rounded-xl border">
                  <OutlineFact label="POV">
                    {povs.length
                      ? povs.map((c, i) => (
                          <span key={c.entityId}>
                            {i > 0 && ", "}
                            <Link
                              className="hover:underline"
                              href={appHrefForEntity(params.slug, c.entity)}
                            >
                              {c.entity.displayName ?? c.entity.name}
                            </Link>
                            {c.entity.age && (
                              <span className="font-normal text-muted-foreground">
                                {" "}
                                ({ageText(c.entity.age)})
                              </span>
                            )}
                          </span>
                        ))
                      : null}
                  </OutlineFact>
                  <OutlineFact
                    label={
                      scene.locations.length > 1 ? "Locations" : "Location"
                    }
                  >
                    {scene.locations.length ? (
                      <LinkList
                        items={scene.locations.map((l) => ({
                          key: l.id,
                          name: l.name,
                          href: `/projects/${params.slug}/entities/locations/${l.slug}`,
                        }))}
                      />
                    ) : null}
                  </OutlineFact>
                  <OutlineFact label="Characters">
                    {others.length
                      ? others.map((c, i) => (
                          <span key={c.entityId}>
                            {i > 0 && ", "}
                            <Link
                              className="hover:underline"
                              href={appHrefForEntity(params.slug, c.entity)}
                            >
                              {c.entity.displayName ?? c.entity.name}
                            </Link>
                            {c.entity.age && (
                              <span className="font-normal text-muted-foreground">
                                {" "}
                                ({ageText(c.entity.age)})
                              </span>
                            )}
                          </span>
                        ))
                      : null}
                  </OutlineFact>
                  {!readOnly && scene.castSuggestions?.length ? (
                    <OutlineFact label="Mentioned in the text">
                      <span className="flex flex-wrap justify-end gap-1">
                        {scene.castSuggestions.map((s) => (
                          <Button
                            key={s.id}
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={adding.has(s.id)}
                            onClick={() => void addToCast(s)}
                          >
                            {adding.has(s.id)
                              ? `Adding ${s.name}...`
                              : `Add ${s.name}`}
                          </Button>
                        ))}
                      </span>
                      {castError ? (
                        <span role="alert" className="text-destructive block">
                          {castError}
                        </span>
                      ) : null}
                    </OutlineFact>
                  ) : null}
                  <OutlineFact
                    label={
                      scene.plotlines.length > 1 ? "Plotlines" : "Plotline"
                    }
                  >
                    {scene.plotlines.length ? (
                      <LinkList
                        items={scene.plotlines.map((p) => ({
                          key: p.id,
                          name: p.name,
                          href: `${base}/plotlines/${p.slug}`,
                        }))}
                      />
                    ) : null}
                  </OutlineFact>
                  <OutlineFact label="Timeline event">
                    {scene.timelineEvent?.name ?? null}
                  </OutlineFact>
                  <OutlineFact label="Saved words">
                    {scene.wordCount.toLocaleString("en-US")}
                  </OutlineFact>
                </dl>
                {scene.styleNotes && (
                  <div>
                    <p className="eyebrow text-muted-foreground">Style notes</p>
                    <p className="mt-2 leading-relaxed text-muted-foreground">
                      <InlineReferences
                        projectSlug={params.slug}
                        text={scene.styleNotes}
                      />
                    </p>
                  </div>
                )}
                {!readOnly && (
                  <p className="text-xs text-muted-foreground">
                    Edit the outline from the{" "}
                    <Link href={workHref} className="underline">
                      work page
                    </Link>
                    .
                  </p>
                )}
              </div>
            </aside>
          )}
        </div>

        <Dialog open={historyOpen} onOpenChange={setHistoryOpen}>
          <DialogContent className="max-h-[85svh] overflow-y-auto sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle>{title}</DialogTitle>
            </DialogHeader>
            <HistorySection
              projectSlug={params.slug}
              targetModel="Scene"
              targetId={scene.id}
              emptyMessage="No changes yet."
              onUndone={() => void reloadText().catch(() => {})}
            />
          </DialogContent>
        </Dialog>
      </div>
    </LiveRecordPage>
  );
}

const MANUSCRIPT_ROWS = 24;
const MANUSCRIPT_PLACEHOLDER =
  "Start writing. Type [[ to link a character, place, or event.";
const MANUSCRIPT_CLASSES =
  "min-h-[60vh] resize-y border-0 bg-transparent px-0 text-[1.0625rem] leading-8 shadow-none focus-visible:ring-0 dark:bg-transparent";

const manuscriptLabel = (title: string) => `Manuscript of ${title}`;

function SceneTextTogether({
  scene,
  ...props
}: Pick<TextTogetherProps, "onWordCount" | "onSaved" | "onUseForm"> & {
  scene: SceneDetail;
}) {
  const title = scene.title ?? "Untitled scene";
  const place = useTextPlace(
    { model: "Scene", id: scene.id, field: "content", recordName: title },
    "manuscript",
  );
  const userId = useAuth().user?.id;
  if (!userId) return null;
  return (
    <TogetherLoader
      {...props}
      place={place}
      userId={userId}
      label={manuscriptLabel(title)}
      rows={MANUSCRIPT_ROWS}
      placeholder={MANUSCRIPT_PLACEHOLDER}
      className={MANUSCRIPT_CLASSES}
    />
  );
}

function OutlineFact({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-baseline justify-between gap-4 px-3 py-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right font-medium">
        {children ?? <span className="text-muted-foreground">None</span>}
      </dd>
    </div>
  );
}

/** Links separated by commas, for an outline fact with several values. */
function LinkList({
  items,
}: {
  items: { key: string; name: string; href: string }[];
}) {
  return (
    <>
      {items.map((item, i) => (
        <span key={item.key}>
          {i > 0 && ", "}
          <Link className="hover:underline" href={item.href}>
            {item.name}
          </Link>
        </span>
      ))}
    </>
  );
}
