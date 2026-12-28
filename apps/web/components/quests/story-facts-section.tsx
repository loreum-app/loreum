"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ListChecks, MoreHorizontal, Plus, Search } from "lucide-react";
import { factValueText, operatorWords } from "@loreum/references";
import type {
  StoryFact,
  StoryFactConditionUse,
  StoryFactOutcomeUse,
} from "@loreum/types";
import { Button } from "@loreum/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@loreum/ui/dropdown-menu";
import { Input } from "@loreum/ui/input";
import { LoadFailure } from "@/components/load-failure";
import {
  DeleteFactDialog,
  FactDialog,
  MergeFactDialog,
} from "@/components/quests/fact-dialogs";
import { QuestChip } from "@/components/quests/quest-rows";
import { QuestsTabs } from "@/components/quests/quests-tabs";
import { EmptyList } from "@/components/storyboard/rows";
import { ListHeader } from "@/components/workspace/entity-list";
import { useProject, useWorldReadOnly } from "@/lib/project-context";
import {
  failureMessage,
  isMissing,
  listStoryFacts,
  partToOpen,
  placeHref,
} from "@/lib/quests/api";
import { FACT_TYPE_LABELS } from "@/lib/quests/story-facts";
import { useReadsStories } from "@/lib/quests/use-reads-stories";
import { cn } from "@/lib/utils";

type FactPlace = StoryFactConditionUse | StoryFactOutcomeUse;

/** What a place needs the fact to be, or does to it. */
function whatItDoes(fact: StoryFact, { operator, value }: FactPlace): string {
  if (fact.type === "BOOLEAN") return value === true ? "yes" : "no";
  const shown = fact.type === "TEXT" ? `“${value}”` : factValueText(value);
  return `${operatorWords(operator)} ${shown}`;
}

/** How many places a list shows before the reader asks for the rest. */
const SHOWN_PLACES = 5;

function PlaceList({
  projectSlug,
  fact,
  label,
  places,
  none,
}: {
  projectSlug: string;
  fact: StoryFact;
  label: string;
  places: readonly FactPlace[];
  none: string;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? places : places.slice(0, SHOWN_PLACES);
  return (
    <div className="min-w-0 text-[13px]">
      <h3 className="font-sans text-[13px] font-medium tracking-normal">
        {label}
      </h3>
      {places.length === 0 ? (
        <p className="mt-1 text-muted-foreground">{none}</p>
      ) : (
        <ul className="mt-1 space-y-1">
          {shown.map((place, index) => (
            <li key={`${place.part.id}-${index}`} className="break-words">
              <Link
                href={placeHref(projectSlug, place)}
                className="text-link underline underline-offset-2 hover:text-foreground"
              >
                {place.part.text || "Untitled"}
              </Link>{" "}
              <span className="text-muted-foreground">
                in {place.name}: {whatItDoes(fact, place)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {shown.length < places.length && (
        <Button
          variant="link"
          size="sm"
          className="mt-0.5 h-auto px-0"
          onClick={() => setAll(true)}
        >
          Show all {places.length}
        </Button>
      )}
    </div>
  );
}

function FactPlaces({
  projectSlug,
  fact,
}: {
  projectSlug: string;
  fact: StoryFact;
}) {
  return (
    <>
      <PlaceList
        projectSlug={projectSlug}
        fact={fact}
        label="Changed in"
        places={fact.changedBy}
        none="Nowhere yet"
      />
      <PlaceList
        projectSlug={projectSlug}
        fact={fact}
        label="Checked in"
        places={fact.checkedBy}
        none="Nowhere yet"
      />
    </>
  );
}

function startWords({ type, startValue }: StoryFact): string {
  if (type === "BOOLEAN") return startValue ? "Starts at yes" : "Starts at no";
  return startValue === ""
    ? "Starts empty"
    : `Starts at ${type === "TEXT" ? `“${startValue}”` : factValueText(startValue)}`;
}

type Action = "edit" | "merge" | "delete";

function FactRow({
  projectSlug,
  fact,
  linked,
  onAction,
}: {
  projectSlug: string;
  fact: StoryFact;
  /** The page's address names this fact. */
  linked: boolean;
  /** Left out for people who can't edit. */
  onAction?: (action: Action) => void;
}) {
  const row = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (linked) row.current?.scrollIntoView({ block: "center" });
  }, [linked]);
  return (
    <li
      ref={row}
      aria-label={fact.name}
      className={cn(
        "relative grid gap-x-6 gap-y-3 px-[18px] py-4 text-sm lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_28px]",
        linked && "bg-muted/50",
      )}
    >
      <div className="min-w-0 pr-9 lg:pr-0">
        <h2 className="font-display text-base font-semibold tracking-[-0.01em] break-words">
          {fact.name}
        </h2>
        <p className="mt-1.5 flex flex-wrap gap-1.5">
          <QuestChip>{FACT_TYPE_LABELS[fact.type]}</QuestChip>
          <QuestChip className="max-w-full shrink break-words">
            {startWords(fact)}
          </QuestChip>
        </p>
        {fact.description && (
          <p className="mt-2 break-words whitespace-pre-line text-muted-foreground">
            {fact.description}
          </p>
        )}
      </div>
      <FactPlaces projectSlug={projectSlug} fact={fact} />
      {onAction && (
        <div className="max-lg:absolute max-lg:top-3.5 max-lg:right-3">
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={`Actions for “${fact.name}”`}
                  className="text-muted-foreground"
                />
              }
            >
              <MoreHorizontal />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuItem onClick={() => onAction("edit")}>
                Edit
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => onAction("merge")}>
                Merge into another fact
              </DropdownMenuItem>
              <DropdownMenuItem
                variant="destructive"
                onClick={() => onAction("delete")}
              >
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
    </li>
  );
}

type Load =
  | { status: "loading" }
  | { status: "missing" }
  | { status: "failed"; message: string }
  | { status: "ready"; facts: StoryFact[] };

/** Every fact the world's quests and conversations check and change. */
export function StoryFactsSection() {
  const { project } = useProject();
  const readOnly = useWorldReadOnly();
  const mayRead = useReadsStories();
  const projectSlug = project.slug;
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [query, setQuery] = useState("");
  const [linkedId] = useState(partToOpen);
  const [open, setOpen] = useState<
    { action: "create" } | { action: Action; fact: StoryFact } | null
  >(null);

  const reload = useCallback(
    () =>
      listStoryFacts(projectSlug).then(
        (facts): Load => ({ status: "ready", facts }),
        (error: unknown): Load =>
          isMissing(error)
            ? { status: "missing" }
            : {
                status: "failed",
                message: failureMessage(error, "load the story facts"),
              },
      ),
    [projectSlug],
  );
  useEffect(() => {
    if (!mayRead) return;
    let current = true;
    void reload().then((next) => current && setLoad(next));
    return () => {
      current = false;
    };
  }, [reload, mayRead]);

  if (!mayRead || load.status === "missing") {
    return (
      <p className="py-24 text-center text-muted-foreground">
        There are no story facts to show here.
      </p>
    );
  }
  if (load.status === "loading") {
    return (
      <p className="py-24 text-center text-muted-foreground">Loading...</p>
    );
  }
  if (load.status === "failed") {
    return (
      <LoadFailure
        message={load.message}
        onRetry={() => {
          setLoad({ status: "loading" });
          void reload().then(setLoad);
        }}
      />
    );
  }

  const { facts } = load;
  const wanted = query.trim().toLowerCase();
  const visible = facts.filter(({ name, description }) =>
    `${name}\n${description ?? ""}`.toLowerCase().includes(wanted),
  );
  const close = () => setOpen(null);
  const saved = () => {
    close();
    void reload().then(setLoad);
  };
  const create = (
    <Button onClick={() => setOpen({ action: "create" })}>
      <Plus />
      New fact
    </Button>
  );

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
      <ListHeader
        eyebrow="Quests"
        title="Story facts"
        description="What the story remembers, and every quest and conversation that checks or changes it."
        count={facts.length}
        actions={readOnly || facts.length === 0 ? undefined : create}
      />
      <QuestsTabs projectSlug={projectSlug} tab="facts" />
      <div className="mt-7">
        {facts.length === 0 ? (
          <EmptyList
            icon={ListChecks}
            title="No story facts yet"
            hint="A story fact is something the story remembers, such as whether the player has the vault key or how much a companion approves of them. You can also add one while writing a quest or conversation."
            action={readOnly ? undefined : create}
          />
        ) : (
          <>
            <div className="relative mb-4 max-w-sm">
              <Search
                aria-hidden
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                type="search"
                aria-label="Filter story facts"
                placeholder="Filter story facts..."
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                className="pl-9"
              />
            </div>
            {visible.length === 0 ? (
              <p className="py-10 text-center text-sm text-muted-foreground">
                No story facts match.
              </p>
            ) : (
              <ul className="divide-y overflow-hidden rounded-xl border bg-card">
                {visible.map((fact) => (
                  <FactRow
                    key={fact.id}
                    projectSlug={projectSlug}
                    fact={fact}
                    linked={fact.id === linkedId}
                    onAction={
                      readOnly
                        ? undefined
                        : (action) => setOpen({ action, fact })
                    }
                  />
                ))}
              </ul>
            )}
          </>
        )}
      </div>
      {(open?.action === "create" || open?.action === "edit") && (
        <FactDialog
          projectSlug={projectSlug}
          fact={open.action === "edit" ? open.fact : null}
          onClose={close}
          onSaved={saved}
        />
      )}
      {open?.action === "merge" && (
        <MergeFactDialog
          projectSlug={projectSlug}
          fact={open.fact}
          facts={facts}
          onClose={close}
          onMerged={saved}
        />
      )}
      {open?.action === "delete" && (
        <DeleteFactDialog
          projectSlug={projectSlug}
          fact={open.fact}
          places={
            <div className="space-y-3">
              <FactPlaces projectSlug={projectSlug} fact={open.fact} />
            </div>
          }
          onClose={close}
          onDeleted={saved}
        />
      )}
    </div>
  );
}
