"use client";

import dynamic from "next/dynamic";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { List, Network } from "lucide-react";
import type { FamilyPerson, FamilyTreePayload } from "@loreum/types";
import { Combobox } from "@loreum/ui/combobox";
import { ToggleGroup, ToggleGroupItem } from "@loreum/ui/toggle-group";
import { LoadFailure } from "@/components/load-failure";
import { FamilyList } from "@/components/family-tree/family-list";
import {
  type FamilyEditing,
  PANEL_SHARE,
  PersonPanel,
} from "@/components/family-tree/person-panel";
import {
  type FamilyView,
  parseFamilyAddress,
  readFamilyQuery,
  subscribeToFamilyQuery,
  writeFamilyAddress,
} from "@/lib/family-tree/address";
import { lifeText } from "@/lib/family-tree/describe";
import { buildFamilyGraph, defaultPerson } from "@/lib/family-tree/graph";

const FamilyTreeCanvas = dynamic(
  () => import("@/components/family-tree/family-tree-canvas"),
  {
    ssr: false,
    loading: () => (
      <p className="py-24 text-center text-muted-foreground">Loading...</p>
    ),
  },
);

/** Wide enough for the tree to be the first view. */
const WIDE = "(min-width: 768px)";
const subscribeToWidth = (onChange: () => void) => {
  const media = window.matchMedia(WIDE);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
};
const readWidth = () => window.matchMedia(WIDE).matches;

/** Who an address leads to when nobody in the tree has its slug. */
type Lookup = { slug: string } & (
  | { status: "found"; person: FamilyPerson | null }
  | { status: "failed"; message: string }
);

/**
 * The family tree of a world, as a drawing or in words. The page around it
 * says who reads it; everything here comes from the payload that reader got.
 *
 * The person at the center and the view are in the address, which the server
 * can't see, so its HTML has the list around the default person.
 */
export function FamilyTreeView({
  payload,
  personHref,
  findPerson,
  pathname,
  editing,
  toolbar,
  notice,
  empty,
}: {
  payload: FamilyTreePayload;
  personHref: (person: FamilyPerson) => string;
  /**
   * The character a slug leads to, such as one they had before a rename, or
   * null when the reader has none there. Keep it the same between renders.
   */
  findPerson: (slug: string) => Promise<FamilyPerson | null>;
  /** The address of this page, without its query. */
  pathname: string;
  editing?: FamilyEditing;
  toolbar?: ReactNode;
  notice?: ReactNode;
  /** Shown when nobody has a family. */
  empty: ReactNode;
}) {
  const query = useSyncExternalStore(
    subscribeToFamilyQuery,
    readFamilyQuery,
    () => "",
  );
  const wide = useSyncExternalStore(subscribeToWidth, readWidth, () => false);
  const address = parseFamilyAddress(query);
  const view: FamilyView = address.view ?? (wide ? "tree" : "list");

  const known = payload.people.find(({ slug }) => slug === address.person);
  const unknownSlug = known ? null : address.person;
  // Undefined until something is selected or closed.
  const [chosen, setChosen] = useState<string | null | undefined>(undefined);
  const [lookup, setLookup] = useState<Lookup | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (unknownSlug === null) return;
    let stale = false;
    findPerson(unknownSlug).then(
      (person) => {
        if (stale) return;
        setLookup({ slug: unknownSlug, status: "found", person });
        setChosen(undefined);
      },
      (error: unknown) => {
        if (stale) return;
        const message = error instanceof Error ? error.message : String(error);
        setLookup({ slug: unknownSlug, status: "failed", message });
      },
    );
    return () => {
      stale = true;
    };
  }, [unknownSlug, findPerson, attempt]);
  // Null while it loads. Another family would be a wrong answer until then.
  const answer =
    unknownSlug !== null && lookup?.slug === unknownSlug ? lookup : null;
  const found = answer?.status === "found" ? answer.person : null;
  const asked =
    known ?? (found && payload.people.find(({ id }) => id === found.id));
  // Authors start a family from someone who has none yet.
  const newcomer = editing && found && !asked ? found : null;

  const graph = useMemo(
    () =>
      buildFamilyGraph(
        newcomer
          ? { ...payload, people: [...payload.people, newcomer] }
          : payload,
      ),
    [payload, newcomer],
  );
  const fallback = useMemo(() => defaultPerson(graph), [graph]);
  const waiting = unknownSlug !== null && answer?.status !== "found";
  const focus = waiting ? null : ((asked ?? newcomer)?.id ?? fallback);

  const opened = chosen === undefined ? (newcomer?.id ?? null) : chosen;
  // A change elsewhere can take the person out of the tree.
  const selected = opened !== null && graph.people.has(opened) ? opened : null;
  const opener = useRef<HTMLElement | null>(null);
  const root = useRef<HTMLDivElement>(null);

  const select = useCallback((id: string, element: HTMLElement) => {
    opener.current = element;
    setChosen(id);
  }, []);
  const close = () => {
    setChosen(null);
    // The card or row that opened the panel, or the page when it is gone.
    const target = opener.current?.isConnected ? opener.current : root.current;
    target?.focus({ preventScroll: true });
  };

  const options = useMemo(
    () =>
      graph.sorted.map((person) => ({
        value: person.id,
        label: person.name,
        sublabel: lifeText(person) ?? undefined,
      })),
    [graph],
  );
  const centerOn = (id: string) =>
    writeFamilyAddress({ person: graph.people.get(id)!.slug });

  return (
    <div ref={root} tabIndex={-1} className="flex h-full flex-col outline-none">
      <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2">
        <h1 className="mr-auto min-w-0 truncate text-lg font-medium">
          {focus === null
            ? "Family tree"
            : `Family of ${graph.people.get(focus)!.name}`}
        </h1>
        {focus !== null && (
          <>
            <div className="w-56 max-sm:order-last max-sm:w-full">
              <Combobox
                options={options}
                // Finds someone to put at the center, whom the heading names.
                value=""
                onValueChange={centerOn}
                placeholder="Find a person"
                searchPlaceholder="Search the families..."
                emptyMessage="No one in a family matches."
                className="pointer-coarse:h-11"
              />
            </div>
            <ToggleGroup
              aria-label="View"
              variant="outline"
              spacing={0}
              value={[view]}
              onValueChange={(value: string[]) => {
                const next = value[0];
                // A pressed item stays pressed; the group never empties.
                if (next === "tree" || next === "list") {
                  writeFamilyAddress({ view: next });
                }
              }}
            >
              <ToggleGroupItem value="tree" className="pointer-coarse:h-11">
                <Network />
                <span className="max-sm:sr-only">Tree</span>
              </ToggleGroupItem>
              <ToggleGroupItem value="list" className="pointer-coarse:h-11">
                <List />
                <span className="max-sm:sr-only">List</span>
              </ToggleGroupItem>
            </ToggleGroup>
          </>
        )}
        {toolbar}
      </div>
      {notice}
      {answer?.status === "found" && !asked && !newcomer && focus !== null && (
        <p role="status" className="border-b px-4 py-2 text-sm">
          No family is recorded for that character. This is the family of{" "}
          {graph.people.get(focus)!.name}.
        </p>
      )}
      {waiting ? (
        answer === null ? (
          <p className="py-24 text-center text-muted-foreground">Loading...</p>
        ) : (
          <LoadFailure
            message={`That character's family couldn't load. ${answer.message}`}
            onRetry={() => {
              setLookup(null);
              setAttempt((count) => count + 1);
            }}
          />
        )
      ) : focus === null ? (
        <div className="min-h-0 flex-1 overflow-y-auto">{empty}</div>
      ) : (
        <div className="relative flex min-h-0 flex-1">
          <div
            className={
              view === "list"
                ? "min-w-0 flex-1 overflow-y-auto"
                : "min-w-0 flex-1"
            }
          >
            {view === "list" ? (
              <FamilyList
                graph={graph}
                focus={focus}
                selected={selected}
                personHref={personHref}
                centerHref={(person) =>
                  `${pathname}?${new URLSearchParams({ person: person.slug, view: "list" })}`
                }
                onCenter={centerOn}
                onSelect={select}
              />
            ) : (
              <FamilyTreeCanvas
                graph={graph}
                focus={focus}
                selected={selected}
                covered={wide || selected === null ? 0 : PANEL_SHARE}
                onSelect={select}
              />
            )}
          </div>
          {selected !== null && (
            <PersonPanel
              graph={graph}
              personId={selected}
              isFocus={selected === focus}
              href={personHref(graph.people.get(selected)!)}
              editing={editing}
              onSelect={setChosen}
              onCenter={() => centerOn(selected)}
              onClose={close}
            />
          )}
        </div>
      )}
    </div>
  );
}
