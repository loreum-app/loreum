"use client";

import Link from "next/link";
import { useState } from "react";
import { CircleAlert, CircleCheck, CircleHelp, Route } from "lucide-react";
import type {
  StoryCheckResult,
  StoryProblem,
  StoryProblemKind,
} from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { QuestsTabs } from "@/components/quests/quests-tabs";
import { EmptyList } from "@/components/storyboard/rows";
import { SignalDot } from "@/components/signal-panel";
import { useProject, useWorldReadOnly } from "@/lib/project-context";
import {
  checkStory,
  conversationHref,
  factHref,
  failureMessage,
  placeHref,
} from "@/lib/quests/api";
import { counted } from "@/lib/quests/list";
import { useReadsStories } from "@/lib/quests/use-reads-stories";

/** What each kind of problem is called, in the order they are listed. */
const KINDS: { kind: StoryProblemKind; label: string }[] = [
  { kind: "unreachable", label: "Never reached" },
  { kind: "never-true", label: "Conditions that can't be met" },
  { kind: "dead-end", label: "Dead ends" },
  { kind: "stuck", label: "Every way on can be closed" },
  { kind: "loop", label: "Loops with no way out" },
  { kind: "never-changed", label: "Facts that nothing changes" },
  { kind: "never-checked", label: "Facts that nothing checks" },
];

/** The page to fix a problem on, and what the link to it says. */
function whereToFix(
  projectSlug: string,
  place: StoryProblem["place"],
): { href: string; text: string } {
  switch (place.kind) {
    case "quest":
      return {
        href: placeHref(projectSlug, {
          kind: "quest",
          slug: place.slug,
          part: { id: place.pathId ?? place.nodeId },
        }),
        text: `Open in ${place.name}`,
      };
    case "conversation":
      return {
        href:
          place.lineId === null
            ? conversationHref(projectSlug, place.slug)
            : placeHref(projectSlug, {
                kind: "conversation",
                slug: place.slug,
                part: { id: place.lineId },
              }),
        text: `Open in ${place.name}`,
      };
    case "fact":
      return { href: factHref(projectSlug, place.id), text: "Open the fact" };
  }
}

function ProblemGroup({
  projectSlug,
  title,
  hint,
  icon: Icon,
  problems,
}: {
  projectSlug: string;
  title: string;
  hint: string;
  icon: typeof CircleAlert;
  problems: readonly StoryProblem[];
}) {
  if (problems.length === 0) return null;
  return (
    <section aria-label={title}>
      <h2 className="flex items-center gap-2 text-base">
        <Icon aria-hidden className="size-4 text-muted-foreground" />
        {title}{" "}
        <span className="font-sans text-[13px] font-normal tracking-normal text-muted-foreground">
          {problems.length}
        </span>
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">{hint}</p>
      <div className="mt-4 space-y-5">
        {KINDS.map(({ kind, label }) => {
          const ofKind = problems.filter((problem) => problem.kind === kind);
          if (ofKind.length === 0) return null;
          return (
            <div key={kind}>
              <h3 className="mb-2 font-sans text-[13px] font-medium tracking-normal">
                {label}
              </h3>
              <ul className="divide-y overflow-hidden rounded-xl border bg-card">
                {ofKind.map((problem, index) => {
                  const { href, text } = whereToFix(projectSlug, problem.place);
                  return (
                    <li
                      key={index}
                      className="flex flex-col gap-x-6 gap-y-1.5 px-[18px] py-3 text-sm sm:flex-row sm:items-baseline sm:justify-between"
                    >
                      <p className="min-w-0 break-words">{problem.message}</p>
                      <Link
                        href={href}
                        className="max-w-60 shrink-0 text-[13px] break-words text-link underline underline-offset-2 hover:text-foreground"
                      >
                        {text}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </div>
    </section>
  );
}

const CUT_SHORT: Record<NonNullable<StoryCheckResult["cutShort"]>, string> = {
  story:
    "This world's story is too large to check in full, so there may be problems this list doesn't show.",
  problems:
    "There are more problems than this list holds. Fix some of these and check again.",
};

function Result({
  projectSlug,
  result,
}: {
  projectSlug: string;
  result: StoryCheckResult;
}) {
  const { problems, questCount, conversationCount, cutShort } = result;
  const checked = `${counted(questCount, "quest")} and ${counted(conversationCount, "conversation")}`;
  return (
    <div className="space-y-8">
      {cutShort && (
        <p
          role="note"
          className="rounded-xl border bg-muted/50 px-4 py-3 text-sm"
        >
          {CUT_SHORT[cutShort]}
        </p>
      )}
      <p role="status" className="flex items-center gap-2 text-sm">
        {problems.length === 0 && !cutShort && (
          <CircleCheck aria-hidden className="size-4 text-muted-foreground" />
        )}
        {problems.length === 0
          ? `No problems found in ${checked}.`
          : `Checked ${checked}.`}
      </p>
      <ProblemGroup
        projectSlug={projectSlug}
        title="Problems"
        hint="The story breaks here, or part of it can never be seen."
        icon={CircleAlert}
        problems={problems.filter((problem) => problem.certain)}
      />
      <ProblemGroup
        projectSlug={projectSlug}
        title="Possible problems"
        hint="These may be what you intend, or depend on something outside the story, such as a dice roll or the game's own code."
        icon={CircleHelp}
        problems={problems.filter((problem) => !problem.certain)}
      />
    </div>
  );
}

/** Looks for problems in the world's quests and conversations when asked. */
export function StoryCheckerSection() {
  const { project } = useProject();
  const readOnly = useWorldReadOnly();
  const mayRead = useReadsStories();
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<StoryCheckResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const projectSlug = project.slug;

  if (!mayRead) {
    return (
      <p className="py-24 text-center text-muted-foreground">
        There is no story checker here.
      </p>
    );
  }

  const check = async () => {
    setChecking(true);
    setError(null);
    try {
      setResult(await checkStory(projectSlug));
    } catch (failure) {
      setError(failureMessage(failure, "check the story"));
    } finally {
      setChecking(false);
    }
  };
  const button = (
    <Button onClick={() => void check()} disabled={checking}>
      {checking ? "Checking..." : result ? "Check again" : "Check the story"}
    </Button>
  );

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
      <header className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="eyebrow flex items-center gap-2.5 text-muted-foreground">
            <SignalDot />
            Quests
          </p>
          <h1 className="mt-3 text-[clamp(1.9rem,3.4vw,2.6rem)] leading-[1.08] tracking-[-0.035em]">
            Story checker
          </h1>
          <p className="mt-1.5 text-muted-foreground">
            Finds places where the story can break. It changes nothing.
          </p>
        </div>
        {result && !readOnly && button}
      </header>
      <QuestsTabs projectSlug={projectSlug} tab="checker" />
      <div className="mt-7 space-y-5">
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {readOnly ? (
          <p className="text-sm text-muted-foreground">
            Only people who can edit this world can check its story.
          </p>
        ) : result ? (
          <Result projectSlug={projectSlug} result={result} />
        ) : (
          <EmptyList
            icon={Route}
            title="Check your quests and conversations"
            hint="The checker looks for steps and lines nobody can reach, dead ends, conditions that can never be met, loops with no way out, and story facts that are never checked or never changed."
            action={button}
          />
        )}
      </div>
    </div>
  );
}
