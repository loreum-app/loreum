"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Printer } from "lucide-react";
import type { WorldBible as WorldBiblePart, WorldKind } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { LoadFailure } from "@/components/load-failure";
import { api, ApiError } from "@/lib/api";
import { audienceLabel, useMembership } from "@/lib/members";
import { useProject } from "@/lib/project-context";
import {
  biblePath,
  picturesReady,
  sameChoices,
  type BibleChoices,
} from "@/lib/world-bible";
import { BibleDocument } from "./bible-document";
import { BibleOptions } from "./bible-options";

/** Whose copy a bible is, as its first page says. */
function statementOf(bible: WorldBiblePart, kind: WorldKind): string {
  if (bible.audience === "authors") {
    return "For the world's authors. This copy contains secrets.";
  }
  if (bible.audience === null) {
    return "What one person in the world can read. Secrets they don't know are left out.";
  }
  const readers = audienceLabel(kind);
  const until = bible.until ? ` The story stops at ${bible.until}.` : "";
  return bible.audience === "players"
    ? `For ${readers}. Secrets are left out.${until}`
    : `For the public. Secrets are left out.${until}`;
}

interface Shown {
  bible: WorldBiblePart;
  /** What it was made with, which the form may have moved on from. */
  choices: BibleChoices;
}

/** Chooses what a world bible holds, shows it, and prints it. */
export function WorldBible() {
  const { project } = useProject();
  const isPlayer = useMembership()?.role === "PLAYER";
  const [choices, setChoices] = useState<BibleChoices>({
    audience: isPlayer ? null : "players",
    pictures: "main",
    without: [],
  });
  const [shown, setShown] = useState<Shown | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [missing, setMissing] = useState(0);
  const pageRef = useRef<HTMLDivElement>(null);
  // Only the last request's answer is shown.
  const request = useRef(0);

  const load = useCallback(
    async (wanted: BibleChoices, part: number) => {
      const id = ++request.current;
      setLoading(true);
      setError(null);
      setMissing(0);
      try {
        const bible = await api<WorldBiblePart>(
          biblePath(project.slug, wanted, part),
        );
        if (id === request.current) setShown({ bible, choices: wanted });
      } catch (caught) {
        if (id !== request.current) return;
        setError(
          caught instanceof ApiError && caught.status === 429
            ? "Too many previews in a short time. Try again in a minute."
            : "Couldn't make the world bible.",
        );
      } finally {
        if (id === request.current) setLoading(false);
      }
    },
    [project.slug],
  );

  const first = useRef(choices);
  useEffect(() => {
    void load(first.current, 1);
  }, [load]);

  const print = async () => {
    if (!pageRef.current) return;
    setPreparing(true);
    const failed = await picturesReady(pageRef.current);
    setPreparing(false);
    setMissing(failed);
    window.print();
  };

  // A preview of other choices must not be printed as if it were of these.
  const outdated = shown !== null && !sameChoices(shown.choices, choices);
  const bible = shown?.bible;

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:py-10">
      <h1>World bible</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Print the world, or save it as a PDF from the print window.
      </p>
      <div className="mt-6">
        <BibleOptions
          kind={project.kind}
          available={bible?.available ?? []}
          choices={choices}
          onChange={setChoices}
        />
      </div>
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <Button
          variant={outdated ? "default" : "outline"}
          disabled={loading || !outdated}
          onClick={() => void load(choices, 1)}
        >
          Update preview
        </Button>
        <Button
          variant={outdated ? "outline" : "default"}
          disabled={
            loading || outdated || preparing || !bible || bible.total === 0
          }
          onClick={() => void print()}
        >
          <Printer aria-hidden />
          {preparing ? "Loading pictures..." : "Print or save as PDF"}
        </Button>
        <p role="status" className="text-sm text-muted-foreground">
          {loading
            ? "Making the preview..."
            : outdated
              ? "Update the preview to print these choices."
              : ""}
        </p>
      </div>
      {missing > 0 && (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {missing === 1
            ? "1 picture couldn't be loaded and is missing from the pages."
            : `${missing} pictures couldn't be loaded and are missing from the pages.`}
        </p>
      )}
      {error && (
        <LoadFailure
          message={error}
          onRetry={() => void load(choices, bible?.part ?? 1)}
        />
      )}
      {bible && shown && !error && (
        <div className={loading || outdated ? "opacity-60" : undefined}>
          {bible.parts > 1 && (
            <Parts
              bible={bible}
              disabled={loading || outdated}
              onOpen={(part) => void load(shown.choices, part)}
            />
          )}
          {bible.total === 0 ? (
            <p className="mt-8 text-sm text-muted-foreground">
              There is nothing to print with these choices.
            </p>
          ) : (
            <div ref={pageRef} className="mt-8">
              <BibleDocument
                bible={bible}
                pictures={shown.choices.pictures}
                statement={statementOf(bible, project.kind)}
                date={new Date().toLocaleDateString(undefined, {
                  dateStyle: "long",
                })}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Moves between the parts of a bible too large for one page. */
function Parts({
  bible,
  disabled,
  onOpen,
}: {
  bible: WorldBiblePart;
  disabled: boolean;
  onOpen: (part: number) => void;
}) {
  return (
    <div className="mt-6 flex flex-wrap items-center gap-3 rounded-lg border bg-card px-4 py-3">
      <p className="min-w-0 flex-[1_1_16rem] text-sm">
        These choices hold {bible.total.toLocaleString()} records, so the bible
        is split into {bible.parts} parts. Print each part on its own. A link to
        a record in another part shows as plain text.
      </p>
      <div className="flex items-center gap-2">
        <Button
          size="icon"
          variant="outline"
          aria-label="Previous part"
          disabled={disabled || bible.part === 1}
          onClick={() => onOpen(bible.part - 1)}
        >
          <ChevronLeft aria-hidden />
        </Button>
        <span className="text-sm whitespace-nowrap">
          Part {bible.part} of {bible.parts}
        </span>
        <Button
          size="icon"
          variant="outline"
          aria-label="Next part"
          disabled={disabled || bible.part === bible.parts}
          onClick={() => onOpen(bible.part + 1)}
        >
          <ChevronRight aria-hidden />
        </Button>
      </div>
    </div>
  );
}
