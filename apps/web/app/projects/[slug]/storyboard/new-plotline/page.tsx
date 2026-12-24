"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  BUILT_IN_PLOT_STRUCTURES,
  type BuiltInPlotStructure,
  type PlotStructure,
} from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import { SignalDot } from "@/components/signal-panel";
import { StructureBeats } from "@/components/storyboard/structure-beats";
import { useStoryboardNotices } from "@/components/storyboard/storyboard-notices";
import {
  createPlotline,
  newPlotlineHref,
  plotlineHref,
  structuresHref,
  useOwnStructures,
} from "@/lib/plotlines/structures";
import { useWorldReadOnly } from "@/lib/project-context";
import { failureMessage } from "@/lib/quests/api";
import { useUnsavedChangesGuard } from "@/lib/unsaved-changes";
import { useRouteParams } from "@/lib/use-route-params";

const BLANK = "";

const optionId = (structure: BuiltInPlotStructure | PlotStructure) =>
  "key" in structure ? structure.key : structure.id;

const plotPoints = (count: number) =>
  `${count} ${count === 1 ? "plot point" : "plot points"}`;

export default function NewPlotlinePage() {
  const { slug } = useRouteParams<{ slug: string }>();
  const router = useRouter();
  const searchParams = useSearchParams();
  const readOnly = useWorldReadOnly();
  const { offerUndo } = useStoryboardNotices();
  const { own, error: ownError, retry } = useOwnStructures(slug);
  const [name, setName] = useState("");
  const [picked, setPicked] = useState(
    () => searchParams.get("structure") ?? BLANK,
  );
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Off from the click on Create, so nothing asks about a saved name.
  useUnsavedChangesGuard(name.trim() !== "" && !creating);

  const structures = [...BUILT_IN_PLOT_STRUCTURES, ...(own ?? [])];
  const structure = structures.find((s) => optionId(s) === picked);
  // A structure named in the address is still loading, or its list failed.
  const waiting = picked !== BLANK && !structure && own === null;

  if (readOnly) {
    return (
      <div className="flex justify-center py-24">
        <p className="text-muted-foreground">
          You can&apos;t add plotlines to this world.
        </p>
      </div>
    );
  }

  const create = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!name.trim() || creating || waiting) return;
    setCreating(true);
    setError(null);
    try {
      const { data: plotline, historyEntryId } = await createPlotline(slug, {
        name: name.trim(),
        ...(structure &&
          ("key" in structure
            ? { builtInStructure: structure.key }
            : { structureId: structure.id })),
      });
      if (structure && historyEntryId) {
        offerUndo({
          message: `Created ${plotline.name} with ${plotPoints(structure.beats.length)}.`,
          historyEntryId,
          leaveTo: newPlotlineHref(slug),
        });
      }
      router.push(plotlineHref(slug, plotline.slug));
    } catch (err) {
      setError(failureMessage(err, "create the plotline"));
      setCreating(false);
    }
  };

  const option = (value: string, title: string, detail: string) => (
    <label
      key={value}
      className="flex cursor-pointer gap-2.5 rounded-lg border bg-card px-3 py-2.5 text-sm transition-colors hover:border-foreground/20 has-[:checked]:border-primary has-[:checked]:ring-1 has-[:checked]:ring-primary has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring"
    >
      <input
        type="radio"
        name="structure"
        value={value}
        className="mt-0.5 size-4 shrink-0 accent-primary"
        checked={(structure ? optionId(structure) : BLANK) === value}
        onChange={() => setPicked(value)}
      />
      <span className="min-w-0">
        <span className="block font-medium [overflow-wrap:anywhere]">
          {title}
        </span>
        <span className="block text-muted-foreground">{detail}</span>
      </span>
    </label>
  );

  return (
    <form
      onSubmit={create}
      className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10"
    >
      <p className="eyebrow flex items-center gap-2.5 text-muted-foreground">
        <SignalDot />
        Storyboard
      </p>
      <h1 className="mt-3 text-[clamp(1.9rem,3.4vw,2.6rem)] leading-[1.08] tracking-[-0.035em]">
        New plotline
      </h1>

      <div className="mt-6 max-w-md space-y-2">
        <Label htmlFor="plotline-name">Name</Label>
        <Input
          id="plotline-name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="The missing bell"
          autoFocus
        />
      </div>

      <div className="mt-6 grid items-start gap-6 lg:grid-cols-[18rem_minmax(0,1fr)]">
        <div>
          <fieldset className="space-y-2">
            <legend className="mb-2 text-sm font-medium">Start from</legend>
            <p className="pb-1 text-sm text-muted-foreground">
              A structure is an outline that many stories follow. It fills in
              the plot points, and you replace them with what happens in yours.
            </p>
            {option(BLANK, "Blank", "Add your own plot points.")}
            {structures.map((s) =>
              option(optionId(s), s.name, plotPoints(s.beats.length)),
            )}
          </fieldset>
          {ownError ? (
            <p role="alert" className="mt-3 text-sm text-destructive">
              Couldn&apos;t load your own structures. {ownError}{" "}
              <button type="button" className="underline" onClick={retry}>
                Try again
              </button>
            </p>
          ) : (
            own &&
            own.length > 0 && (
              <Link
                href={structuresHref(slug)}
                className="mt-3 inline-block text-sm text-muted-foreground hover:text-foreground hover:underline"
              >
                Edit your structures
              </Link>
            )
          )}
        </div>

        <section
          aria-label="What it starts with"
          className="rounded-xl border bg-card p-5"
        >
          {structure ? (
            <>
              <h2 className="text-lg font-semibold tracking-[-0.02em] [overflow-wrap:anywhere]">
                {structure.name}
              </h2>
              {structure.description && (
                <p className="mt-1.5 max-w-[65ch] text-sm whitespace-pre-line text-muted-foreground">
                  {structure.description}
                </p>
              )}
              <div className="mt-4">
                <StructureBeats beats={structure.beats} />
              </div>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              {waiting && !ownError
                ? "Loading..."
                : "The plotline starts empty."}
            </p>
          )}
        </section>
      </div>

      {error && (
        <p role="alert" className="mt-4 text-sm text-destructive">
          {error}
        </p>
      )}
      <Button
        type="submit"
        className="mt-6"
        disabled={creating || waiting || !name.trim()}
      >
        {creating ? "Creating..." : "Create plotline"}
      </Button>
    </form>
  );
}
