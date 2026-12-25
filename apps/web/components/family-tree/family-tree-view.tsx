"use client";

import dynamic from "next/dynamic";
import {
  useCallback,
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
  pathname,
  editing,
  toolbar,
  notice,
  empty,
}: {
  payload: FamilyTreePayload;
  personHref: (person: FamilyPerson) => string;
  /** The address of this page, without its query. */
  pathname: string;
  editing?: FamilyEditing;
  toolbar?: ReactNode;
  notice?: ReactNode;
  /** Shown when nobody has a family. */
  empty: ReactNode;
}) {
  const graph = useMemo(() => buildFamilyGraph(payload), [payload]);
  const query = useSyncExternalStore(
    subscribeToFamilyQuery,
    readFamilyQuery,
    () => "",
  );
  const wide = useSyncExternalStore(subscribeToWidth, readWidth, () => false);
  const address = parseFamilyAddress(query);
  const view: FamilyView = address.view ?? (wide ? "tree" : "list");
  const asked = graph.sorted.find(({ slug }) => slug === address.person);
  const fallback = useMemo(() => defaultPerson(graph), [graph]);
  const focus = asked?.id ?? fallback;

  const [chosen, setChosen] = useState<string | null>(null);
  // A change elsewhere can take the person out of the tree.
  const selected = chosen !== null && graph.people.has(chosen) ? chosen : null;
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
      {address.person !== null && !asked && focus !== null && (
        <p role="status" className="border-b px-4 py-2 text-sm">
          No family is recorded for that character. This is the family of{" "}
          {graph.people.get(focus)!.name}.
        </p>
      )}
      {focus === null ? (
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
