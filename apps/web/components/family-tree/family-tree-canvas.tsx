"use client";

import "@xyflow/react/dist/base.css";
import "./family-tree.css";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import {
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useViewport,
  ViewportPortal,
} from "@xyflow/react";
import { CornerDownRight, Lock, Maximize, Minus, Plus } from "lucide-react";
import type { FamilyPerson } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { EntityThumb } from "@/components/wiki/entity-image";
import {
  childNote,
  describePerson,
  shortLifeText,
} from "@/lib/family-tree/describe";
import { childrenOf, type FamilyGraph } from "@/lib/family-tree/graph";
import {
  CARD_HEIGHT,
  CARD_WIDTH,
  closeBranch,
  initialBranches,
  layoutFamilyTree,
  openBranch,
  openNewRelatives,
  type OpenBranches,
  type TreeCard,
  type TreeLayout,
  type TreeLine,
} from "@/lib/family-tree/layout";
import { countOf } from "@/lib/family-tree/words";
import { cn } from "@/lib/utils";

const MIN_ZOOM = 0.15;
const MAX_ZOOM = 2;
/** Space kept clear around the tree when it is fitted to the window. */
const MARGIN = 56;

/** How long a view change takes: none for people who asked for less motion. */
const duration = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 250;

type Direction = "up" | "down";

export interface FamilyTreeCanvasProps {
  graph: FamilyGraph;
  /** The person the tree is drawn around. */
  focus: string;
  selected: string | null;
  /** How much of the canvas, from the bottom, a panel covers: 0 to 1. */
  covered: number;
  /** `opener` takes the focus back when what this opened is closed. */
  onSelect: (id: string, opener: HTMLElement) => void;
}

/** Whether closing this branch would take cards away. */
function canClose(
  graph: FamilyGraph,
  open: OpenBranches,
  card: TreeCard,
  direction: Direction,
): boolean {
  const { personId: id, repeat, row } = card;
  if (repeat || !open[direction].has(id)) return false;
  const [relatives, hidden] =
    direction === "up"
      ? [
          (graph.parentsOf.get(id)?.length ?? 0) +
            (graph.siblingsOf.get(id)?.length ?? 0),
          card.hiddenAbove,
        ]
      : [
          (graph.partnersOf.get(id)?.length ?? 0) +
            childrenOf(graph, id).length,
          card.hiddenBelow,
        ];
  // The relative this card was reached through stays.
  const kept = direction === "up" ? row > 0 : row < 0;
  return relatives - hidden > (kept ? 1 : 0);
}

/** The card an arrow key goes to: the nearest in the next row or place. */
function cardToward(
  layout: TreeLayout,
  from: TreeCard,
  key: string,
): TreeCard | undefined {
  if (key === "ArrowLeft" || key === "ArrowRight") {
    const side = key === "ArrowLeft" ? -1 : 1;
    return layout.cards
      .filter(({ row, x }) => row === from.row && (x - from.x) * side > 0)
      .sort((a, b) => Math.abs(a.x - from.x) - Math.abs(b.x - from.x))[0];
  }
  const next = from.row + (key === "ArrowUp" ? -1 : 1);
  const inRow = layout.cards
    .filter(({ row }) => row === next)
    .sort((a, b) => Math.abs(a.x - from.x) - Math.abs(b.x - from.x));
  // A relative first; someone else in that row when none is drawn there.
  const related = new Set(
    layout.lines
      .filter(({ personIds }) => personIds.includes(from.personId))
      .flatMap(({ personIds }) => personIds),
  );
  return inRow.find(({ personId }) => related.has(personId)) ?? inRow[0];
}

function pathOf(points: readonly [number, number][]): string {
  return points
    .map(([x, y], index) => `${index === 0 ? "M" : "L"}${x} ${y}`)
    .join(" ");
}

const DASHES = { solid: undefined, dashed: "6 5", dotted: "1 5" } as const;

function Lines({
  layout,
  highlighted,
}: {
  layout: TreeLayout;
  highlighted: string | null;
}) {
  // The highlighted lines are drawn last, over the others.
  const isLit = (line: TreeLine) =>
    highlighted !== null && line.personIds.includes(highlighted);
  const lines = [...layout.lines].sort(
    (a, b) => Number(isLit(a)) - Number(isLit(b)),
  );
  return (
    <svg
      aria-hidden
      width={layout.width}
      height={layout.height}
      className="pointer-events-none absolute top-0 left-0 overflow-visible"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {lines.map((line) => (
        <g
          key={line.key}
          data-line={line.kind}
          className={
            isLit(line) ? "stroke-signal" : "stroke-muted-foreground/70"
          }
        >
          {line.paths.map(({ points, style }, index) =>
            line.kind === "partner" ? (
              // Two thin lines: a wide one with its middle painted over.
              <g key={index} strokeDasharray={DASHES[style]}>
                <path d={pathOf(points)} strokeWidth={5} />
                <path
                  d={pathOf(points)}
                  strokeWidth={2.5}
                  strokeDasharray="none"
                  className="stroke-background"
                />
              </g>
            ) : (
              <path
                key={index}
                d={pathOf(points)}
                strokeWidth={style === "dotted" ? 2.5 : 1.5}
                strokeDasharray={DASHES[style]}
              />
            ),
          )}
        </g>
      ))}
    </svg>
  );
}

function BranchButton({
  name,
  direction,
  hidden,
  closable,
  onClick,
}: {
  name: string;
  direction: Direction;
  hidden: number;
  closable: boolean;
  onClick: () => void;
}) {
  if (hidden === 0 && !closable) return null;
  const relatives =
    direction === "up" ? "parents and siblings" : "partners and children";
  return (
    <button
      type="button"
      // The keyboard opens and closes with plus and minus on the card.
      tabIndex={-1}
      aria-label={
        hidden > 0
          ? `Show ${countOf(hidden, "more relative")} of ${name}: ${relatives}`
          : `Hide the ${relatives} of ${name}`
      }
      onClick={onClick}
      className={cn(
        "absolute left-1/2 z-10 flex h-5 min-w-5 -translate-x-1/2 items-center justify-center gap-0.5 rounded-full border bg-background px-1 text-xs tabular-nums text-muted-foreground hover:border-signal hover:text-foreground",
        "pointer-coarse:after:absolute pointer-coarse:after:-inset-2.5 pointer-coarse:after:content-['']",
        direction === "up" ? "-top-3.5" : "-bottom-3.5",
        // Closing is for the card in use, so the tree isn't full of buttons.
        hidden === 0 &&
          "opacity-0 group-focus-within/card:opacity-100 group-hover/card:opacity-100 pointer-coarse:opacity-100",
      )}
    >
      {hidden > 0 ? (
        <>
          <Plus className="size-3" />
          {hidden}
        </>
      ) : (
        <Minus className="size-3" />
      )}
    </button>
  );
}

function PersonCard({
  person,
  label,
  note,
  isFocus,
  selected,
  tabStop,
  onFocus,
  onClick,
}: {
  person: FamilyPerson;
  label: string;
  note: string | null;
  isFocus: boolean;
  selected: boolean;
  tabStop: boolean;
  onFocus: () => void;
  onClick: (element: HTMLElement) => void;
}) {
  const details = [shortLifeText(person), note].filter((text) => text !== null);
  return (
    <button
      type="button"
      aria-label={label}
      aria-current={isFocus || undefined}
      aria-pressed={selected}
      tabIndex={tabStop ? 0 : -1}
      onFocus={onFocus}
      onClick={(event) => onClick(event.currentTarget)}
      className={cn(
        "flex size-full items-center gap-2.5 rounded-xl border bg-card px-2.5 text-left outline-none hover:border-signal focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
        isFocus && "border-2 border-foreground",
        selected && "border-signal ring-1 ring-signal",
      )}
    >
      <EntityThumb
        imageUrl={person.imageUrl}
        imageCrop={person.imageCrop}
        type="CHARACTER"
      />
      <span className="min-w-0 flex-1">
        <span
          title={person.name}
          className="line-clamp-2 text-[13px] leading-tight font-medium [overflow-wrap:anywhere]"
        >
          {person.name}
        </span>
        {details.length > 0 && (
          <span
            title={details.join(" · ")}
            className="mt-0.5 block truncate text-[11px] text-muted-foreground"
          >
            {details.join(" · ")}
          </span>
        )}
      </span>
      {person.secret && (
        <Lock
          aria-label="Secret"
          className="size-3 shrink-0 text-muted-foreground"
        />
      )}
    </button>
  );
}

function RepeatCard({
  person,
  tabStop,
  onFocus,
  onClick,
}: {
  person: FamilyPerson;
  tabStop: boolean;
  onFocus: () => void;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={`${person.name}, also shown elsewhere. Go to the other card`}
      tabIndex={tabStop ? 0 : -1}
      onFocus={onFocus}
      onClick={onClick}
      className="flex size-full items-center gap-2.5 rounded-xl border border-dashed bg-background px-3 text-left outline-none hover:border-signal focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
    >
      <CornerDownRight className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0">
        <span title={person.name} className="block truncate text-[13px]">
          {person.name}
        </span>
        <span className="block text-[11px] text-muted-foreground">
          Also shown elsewhere
        </span>
      </span>
    </button>
  );
}

function Tree({
  graph,
  focus,
  selected,
  covered,
  onSelect,
}: FamilyTreeCanvasProps) {
  const flow = useReactFlow();
  const container = useRef<HTMLDivElement>(null);
  const keysId = useId();
  const [open, setOpen] = useState(() => initialBranches(graph, focus));
  const [shownGraph, setShownGraph] = useState(graph);
  if (shownGraph !== graph) {
    setShownGraph(graph);
    setOpen(openNewRelatives(shownGraph, graph, open));
  }
  const layout = useMemo(
    () => layoutFamilyTree(graph, focus, open),
    [graph, focus, open],
  );
  const cards = useMemo(
    () => new Map(layout.cards.map((card) => [card.key, card])),
    [layout],
  );
  /** The one card Tab stops at; the arrow keys go to the others. */
  const [current, setCurrent] = useState(focus);
  const tabStop = cards.has(current) ? current : focus;

  /** Puts a point of the tree in the middle of the window. */
  const center = useCallback(
    (x: number, y: number, zoom: number, time: number) => {
      const box = container.current?.getBoundingClientRect();
      if (!box) return;
      void flow.setViewport(
        { zoom, x: box.width / 2 - x * zoom, y: box.height / 2 - y * zoom },
        { duration: time },
      );
    },
    [flow],
  );
  const fit = useCallback(
    (least: number, time: number): boolean => {
      const box = container.current?.getBoundingClientRect();
      if (!box) return false;
      const zoom = Math.min(
        1,
        (box.width - 2 * MARGIN) / layout.width,
        (box.height - 2 * MARGIN) / layout.height,
      );
      if (zoom < least) return false;
      center(layout.width / 2, layout.height / 2, zoom, time);
      return true;
    },
    [layout, center],
  );

  // Starts with the whole tree when its names can be read at that size, and
  // otherwise with the person in the middle.
  const placed = useRef(false);
  const place = () => {
    if (placed.current) return;
    placed.current = true;
    const card = cards.get(focus)!;
    if (fit(0.7, 0)) return;
    const zoom = 0.85;
    const height = container.current?.getBoundingClientRect().height ?? 0;
    center(
      card.x + CARD_WIDTH / 2,
      layout.height * zoom + 2 * MARGIN <= height
        ? layout.height / 2
        : card.y + CARD_HEIGHT / 2,
      zoom,
      0,
    );
  };

  /**
   * Opening a branch moves the other cards aside. The card that was used
   * stays where it is on the screen.
   */
  const anchor = useRef<TreeCard | null>(null);
  useLayoutEffect(() => {
    const before = anchor.current;
    const after = before && cards.get(before.key);
    anchor.current = null;
    if (!before || !after) return;
    const { x, y, zoom } = flow.getViewport();
    void flow.setViewport({
      zoom,
      x: x + (before.x - after.x) * zoom,
      y: y + (before.y - after.y) * zoom,
    });
  }, [cards, flow]);

  const change = (
    card: TreeCard,
    update: (open: OpenBranches) => OpenBranches,
  ) => {
    anchor.current = card;
    setOpen(update);
  };
  const toggle = (card: TreeCard, direction: Direction) => {
    const hidden = direction === "up" ? card.hiddenAbove : card.hiddenBelow;
    change(card, (now) =>
      hidden > 0
        ? openBranch(now, card.personId, direction)
        : closeBranch(graph, now, card.personId, direction),
    );
  };

  /** Moves the view only when the card isn't already all visible. */
  const reveal = (card: TreeCard) => {
    const box = container.current?.getBoundingClientRect();
    if (!box) return;
    const height = box.height * (1 - covered);
    const { x, y, zoom } = flow.getViewport();
    const [left, top] = [card.x * zoom + x, card.y * zoom + y];
    const inView =
      left >= 0 &&
      top >= 0 &&
      left + CARD_WIDTH * zoom <= box.width &&
      top + CARD_HEIGHT * zoom <= height;
    if (inView) return;
    const near = Math.max(zoom, 0.6);
    center(
      card.x + CARD_WIDTH / 2,
      card.y + CARD_HEIGHT / 2 + (box.height - height) / 2 / near,
      near,
      duration(),
    );
  };

  const goTo = (card: TreeCard) => {
    setCurrent(card.key);
    container.current
      ?.querySelector<HTMLElement>(
        `[data-card="${CSS.escape(card.key)}"] > button`,
      )
      ?.focus({ preventScroll: true });
    reveal(card);
  };

  // The panel that opens for a person can cover their card.
  const latest = useRef({ cards, reveal });
  useEffect(() => {
    latest.current = { cards, reveal };
  });
  useEffect(() => {
    const card =
      selected === null ? undefined : latest.current.cards.get(selected);
    if (card) latest.current.reveal(card);
  }, [selected]);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const element = (event.target as Element).closest<HTMLElement>(
      "[data-card]",
    );
    const card = cards.get(element?.dataset.card ?? "");
    if (!card) return;
    const { key } = event;
    if (key.startsWith("Arrow")) {
      const next = cardToward(layout, card, key);
      event.preventDefault();
      if (next) goTo(next);
    } else if (key === "Home") {
      event.preventDefault();
      goTo(cards.get(focus)!);
    } else if (key === "+" || key === "=") {
      event.preventDefault();
      const hidden = [
        ...(card.hiddenAbove > 0 ? (["up"] as const) : []),
        ...(card.hiddenBelow > 0 ? (["down"] as const) : []),
      ];
      if (hidden.length === 0) return;
      change(card, (now) =>
        hidden.reduce(
          (next, direction) => openBranch(next, card.personId, direction),
          now,
        ),
      );
    } else if (key === "-") {
      event.preventDefault();
      const shown = (["down", "up"] as const).filter((direction) =>
        canClose(graph, open, card, direction),
      );
      if (shown.length === 0) return;
      change(card, (now) =>
        shown.reduce(
          (next, direction) =>
            closeBranch(graph, next, card.personId, direction),
          now,
        ),
      );
    }
  };

  const name = graph.people.get(focus)!.name;
  return (
    <div ref={container} className="relative size-full overflow-hidden">
      <p id={keysId} className="sr-only">
        The arrow keys go from card to card. Enter opens a person. Plus shows
        their hidden relatives, minus hides them, and Home goes back to {name}.
        The list view has the same people in words.
      </p>
      <ReactFlow
        className="family-flow"
        aria-label={`Family tree of ${name}`}
        aria-describedby={keysId}
        nodes={[]}
        edges={[]}
        nodesFocusable={false}
        elementsSelectable={false}
        disableKeyboardA11y
        deleteKeyCode={null}
        selectionKeyCode={null}
        panActivationKeyCode={null}
        zoomOnDoubleClick={false}
        minZoom={MIN_ZOOM}
        maxZoom={MAX_ZOOM}
        onInit={place}
        attributionPosition="top-right"
      >
        <ViewportPortal>
          <div
            role="group"
            aria-label={`Family tree of ${name}`}
            aria-describedby={keysId}
            onKeyDown={onKeyDown}
          >
            <Lines layout={layout} highlighted={selected} />
            {layout.cards.map((card) => {
              const person = graph.people.get(card.personId)!;
              const own = cards.get(card.personId);
              return (
                <div
                  key={card.key}
                  data-card={card.key}
                  className="group/card pointer-events-auto absolute"
                  style={{
                    width: CARD_WIDTH,
                    height: CARD_HEIGHT,
                    left: card.x,
                    top: card.y,
                  }}
                >
                  {card.repeat ? (
                    <RepeatCard
                      person={person}
                      tabStop={card.key === tabStop}
                      onFocus={() => setCurrent(card.key)}
                      onClick={() => own && goTo(own)}
                    />
                  ) : (
                    <>
                      <PersonCard
                        person={person}
                        label={describePerson(graph, person.id)}
                        note={childNote(graph, person.id)}
                        isFocus={person.id === focus}
                        selected={person.id === selected}
                        tabStop={card.key === tabStop}
                        onFocus={() => setCurrent(card.key)}
                        onClick={(element) => onSelect(person.id, element)}
                      />
                      {(["up", "down"] as const).map((direction) => (
                        <BranchButton
                          key={direction}
                          name={person.name}
                          direction={direction}
                          hidden={
                            direction === "up"
                              ? card.hiddenAbove
                              : card.hiddenBelow
                          }
                          closable={canClose(graph, open, card, direction)}
                          onClick={() => toggle(card, direction)}
                        />
                      ))}
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </ViewportPortal>
      </ReactFlow>
      <div className="pointer-events-none absolute inset-x-3 bottom-3 flex flex-wrap items-end justify-between gap-2">
        <div
          role="toolbar"
          aria-label="Zoom"
          className="pointer-events-auto flex items-center gap-0.5 rounded-xl border bg-card p-1"
        >
          <ZoomButtons onFit={() => fit(0, duration())} />
        </div>
        <Key layout={layout} />
      </div>
    </div>
  );
}

function ZoomButtons({ onFit }: { onFit: () => void }) {
  const flow = useReactFlow();
  const { zoom } = useViewport();
  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        className="pointer-coarse:size-11"
        aria-label="Zoom out"
        onClick={() => void flow.zoomOut({ duration: duration() })}
      >
        <Minus />
      </Button>
      <span className="w-[42px] text-center text-[13px] tabular-nums">
        {Math.round(zoom * 100)}%
      </span>
      <Button
        variant="ghost"
        size="icon"
        className="pointer-coarse:size-11"
        aria-label="Zoom in"
        onClick={() => void flow.zoomIn({ duration: duration() })}
      >
        <Plus />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className="pointer-coarse:size-11"
        aria-label="Fit the whole tree"
        onClick={onFit}
      >
        <Maximize />
      </Button>
    </>
  );
}

/** What the lines mean, for the kinds that this tree draws. */
function Key({ layout }: { layout: TreeLayout }) {
  const drawn = new Set(
    layout.lines.flatMap(({ kind, paths }) =>
      paths.map(({ style }) => `${kind} ${style}`),
    ),
  );
  const entries = [
    ["partner solid", "Partners"],
    ["partner dashed", "Partnership that ended"],
    ["family solid", "Child by birth"],
    ["family dashed", "Adopted, step, foster, or other"],
    ["siblings dotted", "Siblings, no parents recorded"],
  ].filter(([line]) => drawn.has(line!));
  if (entries.length < 2) return null;
  return (
    <ul
      aria-label="What the lines mean"
      className="flex flex-wrap gap-x-4 gap-y-1 rounded-lg bg-background/90 px-2 py-1 text-xs text-muted-foreground max-sm:hidden"
    >
      {entries.map(([line, label]) => (
        <li key={line} className="flex items-center gap-1.5">
          <svg
            aria-hidden
            width="26"
            height="8"
            className="stroke-muted-foreground"
            strokeDasharray={DASHES[line!.split(" ")[1] as keyof typeof DASHES]}
          >
            {line!.startsWith("partner") ? (
              <>
                <path d="M1 2.5H25" strokeWidth={1.25} />
                <path d="M1 5.5H25" strokeWidth={1.25} />
              </>
            ) : (
              <path
                d="M1 4H25"
                strokeWidth={line === "siblings dotted" ? 2.5 : 1.5}
              />
            )}
          </svg>
          {label}
        </li>
      ))}
    </ul>
  );
}

/**
 * The drawn tree. Loaded on demand, since only this needs the library that
 * pans and zooms. Every card is an ordinary element inside the library's
 * viewport, so the whole tree is there for the keyboard and for screen
 * readers, wherever the view is.
 */
export default function FamilyTreeCanvas(props: FamilyTreeCanvasProps) {
  return (
    <ReactFlowProvider>
      {/* Another person at the center is another tree. */}
      <Tree key={props.focus} {...props} />
    </ReactFlowProvider>
  );
}
