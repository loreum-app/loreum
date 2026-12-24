"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useRouteParams } from "@/lib/use-route-params";
import { useWorldReadOnly } from "@/lib/project-context";
import {
  partNouns,
  WORK_FORMAT_RULES,
  type SceneDraftStatus,
  type WorkFormat,
} from "@loreum/types";
import { ArrowLeft, PenLine } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { useBreadcrumbLabel } from "@/lib/breadcrumb-labels";
import { formatWords } from "@/lib/storyboard";
import { LoadFailure } from "@/components/load-failure";
import { ProjectReferenceMarkdown } from "@/components/references/project-reference-markdown";
import { SignalDot } from "@/components/signal-panel";
import { DraftStatusChip } from "@/components/storyboard/draft-status-chip";
import { countParts } from "@/components/storyboard/work-format";

interface Manuscript {
  id: string;
  title: string;
  slug: string;
  format: WorkFormat;
  wordCount: number;
  chapters: {
    id: string;
    title: string;
    sequenceNumber: number;
    wordCount: number;
    scenes: {
      id: string;
      title: string | null;
      sequenceNumber: number;
      draftStatus: SceneDraftStatus;
      wordCount: number;
      content: string | null;
    }[];
  }[];
}

export default function ManuscriptPage() {
  return (
    <Suspense fallback={null}>
      <ManuscriptView />
    </Suspense>
  );
}

/**
 * A work's scenes assembled into one continuous, read-only manuscript with
 * chapter headings and word counts; `?chapter=<id>` shows one chapter. The
 * work's format names the chapters.
 */
function ManuscriptView() {
  const params = useRouteParams<{ slug: string; workSlug: string }>();
  const chapterId = useSearchParams().get("chapter");
  const readOnly = useWorldReadOnly();
  const base = `/projects/${params.slug}/storyboard`;
  const [manuscript, setManuscript] = useState<Manuscript | null>(null);
  const [error, setError] = useState<{
    message: string;
    missing: boolean;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useBreadcrumbLabel(manuscript?.title, `${base}/works/${params.workSlug}`);

  useEffect(() => {
    let stale = false;
    const query = chapterId
      ? `?chapterId=${encodeURIComponent(chapterId)}`
      : "";
    api<Manuscript>(`${base}/works/${params.workSlug}/manuscript${query}`)
      .then((data) => {
        if (stale) return;
        setManuscript(data);
        setError(null);
      })
      .catch((err: unknown) => {
        if (stale) return;
        setError({
          message:
            err instanceof ApiError
              ? err.message
              : "Couldn't load the manuscript",
          missing: err instanceof ApiError && err.status === 404,
        });
      });
    return () => {
      stale = true;
    };
  }, [base, params.workSlug, chapterId, attempt]);

  if (error) {
    return error.missing ? (
      <div className="flex items-center justify-center py-24">
        <p className="text-muted-foreground">{error.message}</p>
      </div>
    ) : (
      <LoadFailure
        message={error.message}
        onRetry={() => setAttempt((n) => n + 1)}
      />
    );
  }
  if (!manuscript) {
    return (
      <div className="flex items-center justify-center py-24">
        <p className="text-muted-foreground">Loading...</p>
      </div>
    );
  }

  const workHref = `${base}/works/${manuscript.slug}`;
  const sceneCount = manuscript.chapters.reduce(
    (sum, c) => sum + c.scenes.length,
    0,
  );
  const { part } = WORK_FORMAT_RULES[manuscript.format];
  const nouns = partNouns(manuscript.format);
  const single = chapterId ? manuscript.chapters[0] : null;

  return (
    <article className="mx-auto max-w-[72ch] px-4 py-8 sm:py-12">
      <header className="border-b pb-8">
        <Link
          href={workHref}
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft aria-hidden className="size-3.5" />
          Back to the outline
        </Link>
        <p className="eyebrow mt-6 flex items-center gap-2.5 text-muted-foreground">
          <SignalDot />
          {single ? `${part} ${single.sequenceNumber}` : "Manuscript"}
        </p>
        <h1 className="mt-3 text-[clamp(1.9rem,3.4vw,2.6rem)] leading-[1.08] tracking-[-0.035em]">
          {single ? single.title : manuscript.title}
        </h1>
        <p className="mt-2 font-mono text-xs text-muted-foreground">
          {single && `${manuscript.title} · `}
          {formatWords(manuscript.wordCount)} · {sceneCount}{" "}
          {sceneCount === 1 ? "scene" : "scenes"}
          {!single &&
            ` · ${countParts(manuscript.format, manuscript.chapters.length)}`}
        </p>
        {single && (
          <Link
            href={`${base}/works/${manuscript.slug}/manuscript`}
            className="mt-3 inline-block text-sm text-muted-foreground underline hover:text-foreground"
          >
            Read the whole work
          </Link>
        )}
      </header>

      {manuscript.chapters.length === 0 && (
        <p className="mt-10 text-muted-foreground">
          This work has no {nouns.many} yet.
        </p>
      )}

      {manuscript.chapters.map((chapter) => (
        <section
          key={chapter.id}
          aria-labelledby={`chapter-${chapter.id}`}
          className="mt-12"
        >
          {!single && (
            <div className="mb-8">
              <p className="eyebrow text-muted-foreground">
                {part} {chapter.sequenceNumber} ·{" "}
                {formatWords(chapter.wordCount)}
              </p>
              <h2
                id={`chapter-${chapter.id}`}
                className="mt-2 text-2xl tracking-[-0.02em]"
              >
                {chapter.title}
              </h2>
            </div>
          )}
          {single && (
            <h2 id={`chapter-${chapter.id}`} className="sr-only">
              {chapter.title}
            </h2>
          )}
          {chapter.scenes.length === 0 && (
            <p className="text-muted-foreground">
              No scenes in this {nouns.one}.
            </p>
          )}
          {chapter.scenes.map((scene, i) => {
            const writeHref = `${base}/works/${manuscript.slug}/scenes/${scene.id}`;
            return (
              <div key={scene.id}>
                {i > 0 && (
                  <p
                    aria-hidden
                    className="my-10 text-center tracking-[0.6em] text-muted-foreground"
                  >
                    * * *
                  </p>
                )}
                <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  <h3 className="font-mono uppercase tracking-wide">
                    {scene.title ?? "Untitled scene"}
                  </h3>
                  <DraftStatusChip status={scene.draftStatus} />
                  <span className="font-mono">
                    {formatWords(scene.wordCount)}
                  </span>
                  {!readOnly && (
                    <Link
                      href={writeHref}
                      className="inline-flex items-center gap-1 hover:text-foreground"
                    >
                      <PenLine aria-hidden className="size-3" />
                      Write
                    </Link>
                  )}
                </div>
                {scene.content?.trim() ? (
                  <ProjectReferenceMarkdown
                    projectSlug={params.slug}
                    className="text-[1.0625rem]! leading-8!"
                  >
                    {scene.content}
                  </ProjectReferenceMarkdown>
                ) : (
                  <p className="text-muted-foreground">
                    No text yet.
                    {!readOnly && (
                      <>
                        {" "}
                        <Link href={writeHref} className="underline">
                          Write this scene
                        </Link>
                        .
                      </>
                    )}
                  </p>
                )}
              </div>
            );
          })}
        </section>
      ))}
    </article>
  );
}
