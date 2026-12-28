"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import type {
  CollabPageKind,
  Project,
  WikiPlotlineArticle,
  WikiStoryboard,
  WikiWorkArticle,
} from "@loreum/types";
import { LoadFailure } from "@/components/load-failure";
import { ProjectReferenceMarkdown } from "@/components/references/project-reference-markdown";
import { SignalDot } from "@/components/signal-panel";
import { api, ApiError } from "@/lib/api";
import { useBreadcrumbLabel } from "@/lib/breadcrumb-labels";
import { useLivePage, useLoadBySlug } from "@/lib/live/live-page";
import { roleLabel } from "@/lib/members";
import { useProject } from "@/lib/project-context";
import { entityPath } from "@/lib/references";
import { useDecodedPathname, useRouteParams } from "@/lib/use-route-params";
import {
  StoryOverview,
  StoryPlotline,
  StoryWork,
  StoryWorkFacts,
  type StorySurface,
} from "./story-view";

/*
 * The storyboard for a world's players and readers, and for an author who
 * views the world as one: what the public wiki shows of the story, and
 * nothing to edit. The API has these pages under /storyboard/reader, and
 * answers that they don't exist while the world keeps its storyboard to the
 * authors.
 */

function workspaceSurface(projectSlug: string): StorySurface {
  const base = `/projects/${projectSlug}`;
  const plotline = (slug: string) => `${base}/storyboard/plotlines/${slug}`;
  const work = (slug: string) => `${base}/storyboard/works/${slug}`;
  return {
    text: (markdown, options) => (
      <ProjectReferenceMarkdown
        projectSlug={projectSlug}
        className={options?.className}
      >
        {markdown}
      </ProjectReferenceMarkdown>
    ),
    // An item's page opens under "items" whatever its own type is.
    entity: ({ type, slug }, label, className) => (
      <Link
        href={entityPath(projectSlug, type, null, slug)}
        className={className}
      >
        {label}
      </Link>
    ),
    plotline,
    plotPoint: (slug, id) => `${plotline(slug)}#point-${id}`,
    work,
    chapter: (slug, number) => `${work(slug)}#chapter-${number}`,
    scene: (slug, id) => `${work(slug)}#scene-${id}`,
    event: () => `${base}/timeline`,
  };
}

type Loaded<T> =
  | { state: "loading" | "missing" }
  | { state: "failed"; message: string }
  | { state: "shown"; page: T };

/** Loads a page, and again whenever what it shows has changed. */
function useStoryPage<T>(
  load: () => Promise<T>,
  livePage: (shown: T) => { kind: CollabPageKind; id?: string },
): { loaded: Loaded<T>; retry: () => void } {
  const { project, setProject } = useProject();
  const [loaded, setLoaded] = useState<Loaded<T>>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  const shown = loaded.state === "shown" ? loaded.page : null;

  useEffect(() => {
    let current = true;
    load().then(
      (page) => current && setLoaded({ state: "shown", page }),
      (error: unknown) => {
        if (!current) return;
        setLoaded(
          error instanceof ApiError && error.status === 404
            ? { state: "missing" }
            : {
                state: "failed",
                message:
                  error instanceof ApiError
                    ? error.message
                    : "Couldn't load the storyboard",
              },
        );
      },
    );
    return () => {
      current = false;
    };
  }, [load, attempt]);

  const { hidden, deleted } = useLivePage({
    ...(shown !== null && { page: livePage(shown) }),
    shown,
    load,
    show: (page) => setLoaded({ state: "shown", page }),
  });
  const missing = loaded.state === "missing" || hidden || deleted;

  // The setting may have changed since the world was loaded, and the
  // navigation goes by it.
  const { slug } = project;
  const settled = missing || shown !== null;
  useEffect(() => {
    if (!settled) return;
    let current = true;
    const know = (playersSeeStoryboard: boolean) =>
      current &&
      setProject((now) =>
        now.playersSeeStoryboard === playersSeeStoryboard
          ? now
          : { ...now, playersSeeStoryboard },
      );
    if (!missing) know(true);
    else {
      api<Project>(`/projects/${slug}`).then(
        (now) => know(now.playersSeeStoryboard),
        // The page says that there is nothing here either way.
        () => {},
      );
    }
    return () => {
      current = false;
    };
  }, [settled, missing, slug, setProject]);

  return {
    loaded: missing ? { state: "missing" } : loaded,
    retry: () => {
      setLoaded({ state: "loading" });
      setAttempt((n) => n + 1);
    },
  };
}

/**
 * Brings the part of the page that its address names into view once the page
 * has loaded, which is too late for the browser to do it.
 */
function useScrollToPart(ready: boolean, part?: string) {
  const done = useRef(false);
  useEffect(() => {
    if (!ready || done.current) return;
    done.current = true;
    const id = part ?? window.location.hash.slice(1);
    if (id) document.getElementById(id)?.scrollIntoView();
  }, [ready, part]);
}

function StoryPage<T>({
  loaded,
  retry,
  missing,
  children,
}: {
  loaded: Loaded<T>;
  retry: () => void;
  /** What isn't here, such as "Work". */
  missing: string;
  children: (page: T) => React.ReactNode;
}) {
  const { project } = useProject();
  switch (loaded.state) {
    case "loading":
      return (
        <div className="flex items-center justify-center py-24">
          <p className="text-muted-foreground">Loading...</p>
        </div>
      );
    case "failed":
      return <LoadFailure message={loaded.message} onRetry={retry} />;
    case "missing":
      return (
        <div className="flex flex-col items-center justify-center gap-3 py-24 text-center">
          <p className="text-muted-foreground">
            {project.playersSeeStoryboard
              ? `${missing} not found`
              : `The storyboard isn't open to ${roleLabel(project.kind, "PLAYER").toLowerCase()}s in this world.`}
          </p>
          <Link
            href={
              project.playersSeeStoryboard
                ? `/projects/${project.slug}/storyboard`
                : `/projects/${project.slug}`
            }
            className="text-sm underline underline-offset-4"
          >
            {project.playersSeeStoryboard
              ? "Back to the storyboard"
              : "Back to the world"}
          </Link>
        </div>
      );
    case "shown":
      return (
        <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6 sm:py-10">
          {children(loaded.page)}
        </div>
      );
  }
}

function StoryHeader({
  eyebrow,
  title,
  children,
}: {
  eyebrow: string;
  title: string;
  children?: React.ReactNode;
}) {
  return (
    <header className="border-b pb-8">
      <p className="eyebrow flex items-center gap-2.5 text-muted-foreground">
        <SignalDot />
        {eyebrow}
      </p>
      <h1 className="mt-3 text-[clamp(1.9rem,3.4vw,2.6rem)] leading-[1.08] tracking-[-0.035em]">
        {title}
      </h1>
      {children}
    </header>
  );
}

const LEDE = "mt-4 max-w-3xl leading-relaxed text-muted-foreground";

const storyPath = (projectSlug: string) =>
  `/projects/${projectSlug}/storyboard/reader`;

/**
 * Loads a plotline or work by its slug. After an author renames it, the
 * storyboard says where it is now.
 */
function useLoadStoryRecord<T extends { id: string; slug: string }>(
  projectSlug: string,
  records: "plotlines" | "works",
  slug: string,
): () => Promise<T> {
  const list = useCallback(
    async () => (await api<WikiStoryboard>(storyPath(projectSlug)))[records],
    [projectSlug, records],
  );
  return useLoadBySlug<T>(`${storyPath(projectSlug)}/${records}`, slug, list);
}

function ReaderStoryboard({ projectSlug }: { projectSlug: string }) {
  const load = useCallback(
    () => api<WikiStoryboard>(storyPath(projectSlug)),
    [projectSlug],
  );
  const { loaded, retry } = useStoryPage(load, () => ({ kind: "Storyboard" }));
  const surface = useMemo(() => workspaceSurface(projectSlug), [projectSlug]);
  useScrollToPart(loaded.state === "shown");
  return (
    <StoryPage loaded={loaded} retry={retry} missing="Storyboard">
      {(storyboard) => (
        <>
          <StoryHeader eyebrow="Storyboard" title="Storyboard">
            <p className={LEDE}>
              The arcs that drive the story and the works that tell it.
            </p>
          </StoryHeader>
          <StoryOverview storyboard={storyboard} surface={surface} />
        </>
      )}
    </StoryPage>
  );
}

function ReaderPlotline({
  projectSlug,
  plotlineSlug,
}: {
  projectSlug: string;
  plotlineSlug: string;
}) {
  const load = useLoadStoryRecord<WikiPlotlineArticle>(
    projectSlug,
    "plotlines",
    plotlineSlug,
  );
  const { loaded, retry } = useStoryPage(load, ({ id }) => ({
    kind: "Plotline",
    id,
  }));
  const surface = useMemo(() => workspaceSurface(projectSlug), [projectSlug]);
  useBreadcrumbLabel(loaded.state === "shown" ? loaded.page.name : undefined);
  useScrollToPart(loaded.state === "shown");
  return (
    <StoryPage loaded={loaded} retry={retry} missing="Plotline">
      {(plotline) => (
        <>
          <StoryHeader eyebrow="Plotline" title={plotline.name}>
            {plotline.description &&
              surface.text(plotline.description, { className: LEDE })}
            {plotline.thematicStatement && (
              <p className="mt-4 max-w-3xl border-l-2 border-signal/60 pl-3 italic text-muted-foreground">
                {plotline.thematicStatement}
              </p>
            )}
          </StoryHeader>
          <StoryPlotline plotline={plotline} surface={surface} />
        </>
      )}
    </StoryPage>
  );
}

function ReaderWork({
  projectSlug,
  workSlug,
  sceneId,
  manuscript,
}: {
  projectSlug: string;
  workSlug: string;
  /** Opens the page at this scene. */
  sceneId?: string;
  /** Opens the page at the work's published text. */
  manuscript: boolean;
}) {
  const load = useLoadStoryRecord<WikiWorkArticle>(
    projectSlug,
    "works",
    workSlug,
  );
  const { loaded, retry } = useStoryPage(load, ({ id }) => ({
    kind: "Work",
    id,
  }));
  const surface = useMemo(() => workspaceSurface(projectSlug), [projectSlug]);
  useBreadcrumbLabel(
    loaded.state === "shown" ? loaded.page.title : undefined,
    `/projects/${projectSlug}/storyboard/works/${workSlug}`,
  );
  const scene =
    loaded.state === "shown"
      ? loaded.page.chapters
          .flatMap((chapter) => chapter.scenes)
          .find(({ id }) => id === sceneId)
      : undefined;
  useBreadcrumbLabel(scene && (scene.title ?? `Scene ${scene.sequenceNumber}`));
  useScrollToPart(
    loaded.state === "shown",
    sceneId ? `scene-${sceneId}` : manuscript ? "manuscript" : undefined,
  );
  return (
    <StoryPage loaded={loaded} retry={retry} missing="Work">
      {(work) => (
        <>
          <StoryHeader eyebrow="Work" title={work.title}>
            {work.synopsis && surface.text(work.synopsis, { className: LEDE })}
            <StoryWorkFacts work={work} />
          </StoryHeader>
          <StoryWork work={work} surface={surface} />
        </>
      )}
    </StoryPage>
  );
}

/**
 * The reader's page at any storyboard address. A scene and a manuscript are
 * parts of their work's page. An address that only authors use, such as the
 * one for a new plotline, shows the storyboard.
 */
export function ReaderStory() {
  const { slug, plotlineSlug, workSlug, sceneId } = useRouteParams<{
    slug: string;
    plotlineSlug: string;
    workSlug: string;
    sceneId: string;
  }>();
  const manuscript = useDecodedPathname().endsWith("/manuscript");
  if (workSlug) {
    return (
      <ReaderWork
        key={`${workSlug}/${sceneId ?? ""}`}
        projectSlug={slug}
        workSlug={workSlug}
        sceneId={sceneId}
        manuscript={manuscript}
      />
    );
  }
  if (plotlineSlug) {
    return (
      <ReaderPlotline
        key={plotlineSlug}
        projectSlug={slug}
        plotlineSlug={plotlineSlug}
      />
    );
  }
  return <ReaderStoryboard projectSlug={slug} />;
}
