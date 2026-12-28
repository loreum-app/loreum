"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ChevronLeft, ChevronRight, Printer } from "lucide-react";
import type { WorldBible as WorldBiblePart, WorldKind } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { LoadFailure } from "@/components/load-failure";
import { api, ApiError } from "@/lib/api";
import { audienceLabel, useMembership } from "@/lib/members";
import { useProject } from "@/lib/project-context";
import {
  biblePath,
  loadPictures,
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
  /** WorldBible.contents of the first part opened, which the others must match. */
  contents: string;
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
  const [error, setError] = useState<{
    message: string;
    /** What was asked for. */
    wanted: BibleChoices;
    part: number;
    contents?: string;
  } | null>(null);
  /** How many pictures have loaded while a print is prepared. */
  const [preparing, setPreparing] = useState<{
    loaded: number;
    total: number;
  } | null>(null);
  const [missing, setMissing] = useState(0);
  const pageRef = useRef<HTMLDivElement>(null);
  // Only the last request's answer is shown.
  const request = useRef(0);
  const printing = useRef<AbortController | null>(null);
  useEffect(() => () => printing.current?.abort(), []);

  const load = useCallback(
    async (wanted: BibleChoices, part: number, contents?: string) => {
      const id = ++request.current;
      setLoading(true);
      setError(null);
      setMissing(0);
      try {
        const bible = await api<WorldBiblePart>(
          biblePath(project.slug, wanted, part),
        );
        if (id === request.current) {
          setShown({
            bible,
            choices: wanted,
            contents: contents ?? bible.contents,
          });
        }
      } catch (caught) {
        if (id !== request.current) return;
        setError({
          message:
            caught instanceof ApiError && caught.status === 429
              ? "Too many previews in a short time. Try again in a minute."
              : "Couldn't make the world bible.",
          wanted,
          part,
          contents,
        });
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
    const attempt = new AbortController();
    printing.current = attempt;
    setMissing(0);
    setPreparing({ loaded: 0, total: 0 });
    const failed = await loadPictures(pageRef.current, {
      onProgress: (loaded, total) => setPreparing({ loaded, total }),
      signal: attempt.signal,
    });
    if (attempt.signal.aborted) return;
    setPreparing(null);
    setMissing(failed);
    if (failed === 0) window.print();
  };

  // A preview of other choices must not be printed as if it were of these.
  const outdated = shown !== null && !sameChoices(shown.choices, choices);
  const bible = shown?.bible;
  // Parts are cut by position, so one made after a change doesn't fit the rest.
  const changed = shown !== null && shown.bible.contents !== shown.contents;
  const busy = loading || preparing !== null;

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
          disabled={busy || !outdated}
          onClick={() => void load(choices, 1)}
        >
          Update preview
        </Button>
        <Button
          variant={outdated ? "outline" : "default"}
          disabled={busy || outdated || changed || !bible || bible.total === 0}
          onClick={() => void print()}
        >
          <Printer aria-hidden />
          Print or save as PDF
        </Button>
        <p role="status" className="text-sm text-muted-foreground">
          {loading
            ? "Making the preview..."
            : outdated
              ? "Update the preview to print these choices."
              : preparing
                ? preparing.total > 0
                  ? `Loading pictures, ${preparing.loaded} of ${preparing.total}...`
                  : "Loading pictures..."
                : ""}
        </p>
      </div>
      {missing > 0 && (
        <Question
          text={
            missing === 1
              ? "1 picture couldn't be loaded, so nothing was printed."
              : `${missing} pictures couldn't be loaded, so nothing was printed.`
          }
        >
          <Button disabled={busy} onClick={() => void print()}>
            Try again
          </Button>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => window.print()}
          >
            Print without {missing === 1 ? "it" : "them"}
          </Button>
        </Question>
      )}
      {changed && !outdated && !error && (
        <Question text="The world changed after you opened the first part, so a record could be missing or be in two parts. Start again, and print every part anew.">
          <Button disabled={busy} onClick={() => void load(shown.choices, 1)}>
            Start again
          </Button>
        </Question>
      )}
      {error && (
        <LoadFailure
          message={error.message}
          onRetry={() =>
            void (sameChoices(error.wanted, choices)
              ? load(choices, error.part, error.contents)
              : load(choices, 1))
          }
        />
      )}
      {bible && shown && !error && (
        <div className={loading || outdated ? "opacity-60" : undefined}>
          {bible.parts > 1 && (
            <Parts
              bible={bible}
              disabled={busy || outdated || changed}
              onOpen={(part) => void load(shown.choices, part, shown.contents)}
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

/** Something to decide before a print can go on. */
function Question({ text, children }: { text: string; children: ReactNode }) {
  return (
    <div className="mt-4 rounded-lg border border-destructive/50 px-4 py-3">
      <p role="alert" className="text-sm">
        {text}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">{children}</div>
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
