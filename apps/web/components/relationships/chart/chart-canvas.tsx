"use client";

import "@xyflow/react/dist/base.css";
import "@/components/quests/canvas/quest-flow.css";
import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ImagePlus,
  Lock,
  Shapes,
} from "lucide-react";
import {
  Background,
  BackgroundVariant,
  BaseEdge,
  ConnectionMode,
  Handle,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useViewport,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
  type OnConnectEnd,
  type OnConnectStart,
  type OnEdgesChange,
  type OnNodesChange,
} from "@xyflow/react";
import {
  TREE_DIRECTIONS,
  TREE_LIMITS,
  type EntityListItem,
  type Relationship,
  type RelationshipMeaning,
  type TreeDirection,
  type TreeLevel,
} from "@loreum/types";
import { levelLineText, meaningText } from "@loreum/references";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@loreum/ui/dropdown-menu";
import { Button } from "@loreum/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@loreum/ui/toggle-group";
import { anchorAt, type ScreenPoint } from "@/components/quests/add-card-menu";
import {
  duration,
  FIT,
  FIT_EDGES,
  ZoomButtons,
} from "@/components/quests/canvas/view-buttons";
import { toolbarClass } from "@/components/quests/edit-buttons";
import {
  RecordPicture,
  useTypeLook,
} from "@/components/relationships/record-picture";
import { entityTypeLabel } from "@/lib/entity-label";
import { entityPath } from "@/lib/references";
import {
  CHART_CARD,
  drawnEnds,
  TREE_DIRECTION_LABELS,
  type ChartCard,
  type Places,
  type RelationshipChart,
} from "@/lib/relationship-chart";
import { linesOutside, shownLine } from "@/lib/tree-levels";
import { treeLines, type Side, type TreeLine } from "@/lib/tree-lines";
import { cn } from "@/lib/utils";

/**
 * The most cards the canvas draws all at once. In a larger tree it draws
 * those in view, so that moving around stays smooth, and the keyboard and
 * screen readers reach only them. The list has every card and line.
 */
const ALL_DRAWN_UP_TO = 500;

/** A drag shorter than this, in pixels, was a click. */
const SHORTEST_DRAG = 32;

/** The same for a level line, whose click opens it. */
const SHORTEST_LINE_DRAG = 4;

const DOTS: { side: Side; position: Position }[] = [
  { side: "top", position: Position.Top },
  { side: "right", position: Position.Right },
  { side: "bottom", position: Position.Bottom },
  { side: "left", position: Position.Left },
];

/** The side where a tree starts. Its dot adds what a card needs. */
const START_SIDE: Record<TreeDirection, Side> = {
  down: "top",
  up: "bottom",
  across: "left",
};

const ARROW_KEYS = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];

/** Where a card can be put: whole pixels, and not endlessly far away. */
const placeAt = (
  entityId: string,
  { x, y }: { x: number; y: number },
): MovedCard => {
  const within = (value: number) =>
    Math.max(
      -TREE_LIMITS.position,
      Math.min(TREE_LIMITS.position, Math.round(value)),
    );
  return { entityId, x: within(x), y: within(y) };
};

/** Where the top left corner of a card is shown now. */
export interface MovedCard {
  entityId: string;
  x: number;
  y: number;
}

/** A record whose icon or image someone is about to choose. */
export interface PictureChoice {
  entity: EntityListItem;
  choosing: "icon" | "image";
}

type RecordNodeType = Node<
  {
    card: ChartCard;
    /** Says the record's type, in a tree that has several. */
    showType: boolean;
    /** What it needs beyond the level lines it is past, such as "level 10". */
    needs: string | null;
    projectSlug: string;
    /** Null when nobody may change the record here. */
    onChoosePicture: ((choice: PictureChoice) => void) | null;
  },
  "record"
>;

const RecordNode = memo(function RecordNode({
  data: { card, showType, needs, projectSlug, onChoosePicture },
  selected,
}: NodeProps<RecordNodeType>) {
  const { entity, outside } = card;
  const { color } = useTypeLook(entity);
  return (
    <div
      style={CHART_CARD}
      className={cn(
        "relative flex flex-col items-center rounded-xl border bg-card px-2 pt-3.5 text-center",
        outside && "border-dashed",
        selected && "border-signal ring-1 ring-signal",
      )}
    >
      {color && (
        <span
          aria-hidden
          className="absolute inset-x-5 top-0 h-[3px] rounded-b-full"
          style={{ background: color }}
        />
      )}
      <RecordPicture entity={entity} size="lg" />
      <div className="mt-1.5 flex w-full min-w-0 flex-1 flex-col items-center justify-center pb-1.5">
        <Link
          href={entityPath(
            projectSlug,
            entity.type,
            entity.item?.itemType?.slug ?? null,
            entity.slug,
          )}
          title={entity.name}
          // The card can be dragged by its name, and the name isn't a drag of
          // the link itself.
          draggable={false}
          className={cn(
            "nopan w-full text-[13px] font-medium leading-4 wrap-anywhere hover:underline focus-visible:outline-2 focus-visible:outline-ring",
            showType || needs ? "line-clamp-2" : "line-clamp-3",
          )}
        >
          {entity.name}
        </Link>
        {needs ? (
          <p
            title={`Needs ${needs}`}
            className="w-full truncate text-[11px] leading-4 text-signal-text"
          >
            Needs {needs}
          </p>
        ) : (
          showType && (
            <p className="w-full truncate text-[11px] leading-4 text-muted-foreground">
              {entityTypeLabel(entity)}
            </p>
          )
        )}
      </div>
      {entity.secret && (
        <span
          title="Secret"
          className="absolute left-2.5 top-2.5 text-muted-foreground"
        >
          <Lock aria-hidden className="size-3.5" />
          <span className="sr-only">Secret</span>
        </span>
      )}
      {onChoosePicture && (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={`Picture of ${entity.name}`}
                className="tree-picture nodrag nopan absolute right-1.5 top-1.5 text-muted-foreground"
              />
            }
          >
            <ImagePlus />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-40">
            <DropdownMenuItem
              onClick={() => onChoosePicture({ entity, choosing: "icon" })}
            >
              <Shapes />
              Choose icon
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => onChoosePicture({ entity, choosing: "image" })}
            >
              <ImagePlus />
              Choose image
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {DOTS.map(({ side, position }) => (
        <Handle
          key={side}
          id={side}
          type="source"
          position={position}
          isConnectable={onChoosePicture !== null}
          className="quest-path-start tree-dot"
        />
      ))}
    </div>
  );
});

type TreeLineEdge = Edge<{ line: TreeLine; dashed: boolean }, "line">;

const LineEdge = memo(function LineEdge({
  data,
  selected,
}: EdgeProps<TreeLineEdge>) {
  if (!data) return null;
  const color = selected ? "var(--signal)" : "var(--muted-foreground)";
  return (
    <>
      <BaseEdge
        path={data.line.path}
        interactionWidth={20}
        style={{
          stroke: color,
          strokeWidth: selected ? 2 : 1.5,
          strokeDasharray: data.dashed ? "6 5" : undefined,
        }}
      />
      <path d={data.line.arrow} fill={color} />
    </>
  );
});

const nodeTypes = { record: RecordNode };
const edgeTypes = { line: LineEdge };

/** A relationship to make, read from its source to its target. */
export interface NewLine {
  meaning: RelationshipMeaning;
  source: ChartCard;
  target: ChartCard;
}

/**
 * A new record to make, which `card` needs or which needs `card`, and where
 * the top left corner of its card goes.
 */
export interface NewCard {
  card: ChartCard;
  newIs: "needed" | "needing";
  x: number;
  y: number;
}

/** The arrow points to the cards that need the level. */
const ONWARD: Record<TreeDirection, typeof ArrowDown> = {
  down: ArrowDown,
  up: ArrowUp,
  across: ArrowRight,
};

/** What an arrow key does to a line in each direction: on, or back. */
const LINE_KEYS: Record<TreeDirection, Record<string, 1 | -1>> = {
  down: { ArrowDown: 1, ArrowUp: -1 },
  up: { ArrowUp: 1, ArrowDown: -1 },
  across: { ArrowRight: 1, ArrowLeft: -1 },
};

/** The most room that a view of the whole tree keeps for lines outside it. */
const MOST_LINE_ROOM = 160;
/** Half of a label, which is in the middle of a line down the screen. */
const HALF_LABEL = 40;

/** Around the toolbar and the legend, which wrap onto two rows when narrow. */
const BAR_MARGIN = 24;

/** Shows every card, and the level lines close before and after them. */
function fitWithLines(
  places: Places,
  levels: readonly TreeLevel[],
  direction: TreeDirection,
  barHeight: number,
) {
  const across = direction === "across";
  const { before, after } = linesOutside(
    [...places.values()].map(({ x, y }) => (across ? x : y)),
    levels,
    direction,
  );
  const room = (reach: number) =>
    reach > 0 ? Math.min(MOST_LINE_ROOM, reach + (across ? HALF_LABEL : 0)) : 0;
  const { top, right, left } = FIT_EDGES;
  const bottom = Math.max(FIT_EDGES.bottom, barHeight + BAR_MARGIN);
  return {
    maxZoom: FIT.maxZoom,
    padding: {
      top: `${top + (across ? 0 : room(before))}px`,
      right: `${right + (across ? room(after) : 0)}px`,
      bottom: `${bottom + (across ? 0 : room(after))}px`,
      left: `${left + (across ? room(before) : 0)}px`,
    },
  } as const;
}

/**
 * A level line across the whole view, with its label at the edge. It is drawn
 * over the canvas and moves with it. While someone drags it, it is shown where
 * it would rest.
 */
function LevelLine({
  line,
  direction,
  placeFor,
  onMove,
  onStep,
  onOpen,
}: {
  line: TreeLevel;
  direction: TreeDirection;
  placeFor: (line: TreeLevel, wanted: number) => number;
  /** Null when nobody may change the line here. */
  onMove: ((line: TreeLevel, wanted: number) => void) | null;
  onStep: (line: TreeLevel, way: 1 | -1) => void;
  onOpen: (line: TreeLevel) => void;
}) {
  const flow = useReactFlow();
  const { x, y, zoom } = useViewport();
  const [wanted, setWanted] = useState<number | null>(null);
  const press = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const across = direction === "across";
  const forward = wanted === null ? line.forward : placeFor(line, wanted);
  const at = shownLine(forward, direction) * zoom + (across ? x : y);
  const text = levelLineText(line);
  const Onward = ONWARD[direction];

  const pointedAt = (event: React.PointerEvent) => {
    const point = flow.screenToFlowPosition({
      x: event.clientX,
      y: event.clientY,
    });
    return shownLine(across ? point.x : point.y, direction);
  };
  const canMove = onMove !== null;
  const keysHelp = useId();
  const drag = onMove && {
    onPointerDown: (event: React.PointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      press.current = { x: event.clientX, y: event.clientY, moved: false };
    },
    onPointerMove: (event: React.PointerEvent<HTMLElement>) => {
      const from = press.current;
      if (!from) return;
      const far = Math.hypot(event.clientX - from.x, event.clientY - from.y);
      if (!from.moved && far < SHORTEST_LINE_DRAG) return;
      from.moved = true;
      setWanted(pointedAt(event));
    },
    onPointerUp: (event: React.PointerEvent<HTMLElement>) => {
      if (press.current?.moved) onMove(line, pointedAt(event));
      setWanted(null);
    },
    onPointerCancel: () => {
      press.current = null;
      setWanted(null);
    },
  };
  const label = (
    <>
      {text}
      <Onward aria-hidden className="size-3" />
    </>
  );
  const labelClass =
    "absolute flex max-w-48 items-center gap-1 whitespace-nowrap rounded-md border border-signal bg-card px-2 py-0.5 text-xs font-medium";
  const labelPlace = across
    ? // Below the notices.
      "left-1/2 top-16 -translate-x-1/2"
    : "left-3 top-1/2 -translate-y-1/2 xl:left-9";
  return (
    <div
      className={cn(
        "absolute",
        across ? "inset-y-0 w-0" : "inset-x-0 h-0",
        wanted !== null && "z-10",
      )}
      style={across ? { left: at } : { top: at }}
    >
      <div
        {...drag}
        onClick={() => {
          press.current = null;
        }}
        data-testid="level-line"
        className={cn(
          "absolute touch-none",
          across ? "inset-y-0 -left-1.5 w-3" : "inset-x-0 -top-1.5 h-3",
          canMove &&
            (across
              ? "pointer-events-auto cursor-ew-resize"
              : "pointer-events-auto cursor-ns-resize"),
        )}
      >
        <span
          className={cn(
            "absolute bg-signal",
            across
              ? "inset-y-0 left-1/2 w-0.5 -translate-x-1/2"
              : "inset-x-0 top-1/2 h-0.5 -translate-y-1/2",
            wanted === null && "opacity-60",
          )}
        />
      </div>
      {canMove && (
        <span id={keysHelp} hidden>
          The {across ? "left and right" : "up and down"} arrow keys move it.
        </span>
      )}
      {canMove ? (
        <button
          type="button"
          {...drag}
          aria-label={`${text}, edit`}
          aria-describedby={keysHelp}
          aria-keyshortcuts={Object.keys(LINE_KEYS[direction]).join(" ")}
          title={text}
          className={cn(
            labelClass,
            labelPlace,
            "pointer-events-auto touch-none hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring",
          )}
          onClick={() => {
            // Letting go of a drag also ends in a click.
            if (!press.current?.moved) onOpen(line);
            press.current = null;
          }}
          onKeyDown={(event) => {
            const way = LINE_KEYS[direction][event.key];
            if (!way) return;
            event.preventDefault();
            onStep(line, way);
          }}
        >
          {label}
        </button>
      ) : (
        <span title={text} className={cn(labelClass, labelPlace)}>
          {label}
        </span>
      )}
    </div>
  );
}

export interface ChartCanvasProps {
  projectSlug: string;
  /** What the page calls the tree. */
  label: string;
  chart: RelationshipChart;
  direction: TreeDirection;
  /** Where each card is, in whole pixels. */
  places: Places;
  levels: readonly TreeLevel[];
  /** Where a level line goes that someone puts at `wanted`. */
  linePlaceFor: (line: TreeLevel, wanted: number) => number;
  /** An arrow key moves a line on (1) or back (-1) along the tree. */
  onStepLevel: (line: TreeLevel, way: 1 | -1) => void;
  /**
   * What cards need beyond the level lines they are past, by id, such as
   * "level 10". Must keep its identity between renders.
   */
  needs: ReadonlyMap<string, string>;
  /** Whether an author has arranged the tree, so that it can be tidied up. */
  canTidy: boolean;
  readOnly: boolean;
  onOpenLine: (relationship: Relationship) => void;
  onMoveCards: (moved: MovedCard[]) => void;
  onTidyUp: () => void;
  /** Whether the tree can have one more level line. */
  canAddLevel: boolean;
  /** Draws a level line near the middle of what is in view. */
  onAddLevel: (wanted: number) => void;
  onOpenLevel: (line: TreeLevel) => void;
  onMoveLevel: (line: TreeLevel, wanted: number) => void;
  onDirectionChange: (direction: TreeDirection) => void;
  onAddLine: (line: NewLine) => void;
  onAddCard: (card: NewCard) => void;
  /** Must keep its identity between renders, or every card draws again. */
  onChoosePicture: (choice: PictureChoice) => void;
}

function Canvas({
  projectSlug,
  label,
  chart,
  direction,
  places: savedPlaces,
  levels,
  linePlaceFor,
  needs,
  canTidy,
  readOnly,
  onOpenLine,
  onMoveCards,
  onTidyUp,
  canAddLevel,
  onAddLevel,
  onOpenLevel,
  onMoveLevel,
  onStepLevel,
  onDirectionChange,
  onAddLine,
  onAddCard,
  onChoosePicture,
}: ChartCanvasProps) {
  const flow = useReactFlow();
  /** The lines that a drawn one can stand for, and where it ended. */
  const [drawn, setDrawn] = useState<{
    lines: NewLine[];
    point: ScreenPoint;
  } | null>(null);
  /** Where cards are while someone moves them, until the move is saved. */
  const [moving, setMoving] = useState<Places>(new Map());
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());

  const large = chart.cards.length > ALL_DRAWN_UP_TO;
  const cards = useMemo(
    () => new Map(chart.cards.map((card) => [card.entity.id, card])),
    [chart],
  );
  const places = useMemo(
    () =>
      moving.size === 0 ? savedPlaces : new Map([...savedPlaces, ...moving]),
    [savedPlaces, moving],
  );
  const showType = useMemo(
    () => new Set(chart.cards.map((c) => entityTypeLabel(c.entity))).size > 1,
    [chart],
  );
  const nodes = useMemo(
    () =>
      chart.cards.map((card): RecordNodeType => ({
        id: card.entity.id,
        type: "record",
        position: places.get(card.entity.id)!,
        data: {
          card,
          showType,
          needs: needs.get(card.entity.id) ?? null,
          projectSlug,
          onChoosePicture: readOnly ? null : onChoosePicture,
        },
        selected: selected.has(card.entity.id),
        ariaLabel: card.entity.name,
        ...CHART_CARD,
      })),
    [
      chart,
      places,
      selected,
      showType,
      needs,
      projectSlug,
      readOnly,
      onChoosePicture,
    ],
  );
  const savedLines = useMemo(
    () => treeLines(chart, savedPlaces, direction),
    [chart, savedPlaces, direction],
  );
  // While a card moves, only its own lines find their way again. That keeps
  // the drag smooth in a large tree; the others follow when it is let go.
  const lines = useMemo(() => {
    if (moving.size === 0) return savedLines;
    const own = chart.lines.filter(
      (rel) => moving.has(rel.sourceEntityId) || moving.has(rel.targetEntityId),
    );
    return new Map([
      ...savedLines,
      ...treeLines({ ...chart, lines: own }, places, direction),
    ]);
  }, [chart, savedLines, places, moving, direction]);
  const edges = useMemo(() => {
    return chart.lines.map((rel): TreeLineEdge => {
      const { from, to } = drawnEnds(rel);
      const line = lines.get(rel.id)!;
      return {
        id: rel.id,
        type: "line",
        source: from,
        sourceHandle: line.from,
        target: to,
        targetHandle: line.to,
        data: { line, dashed: rel.meaning === "strong_against" },
        ariaLabel: meaningText(
          rel.meaning!,
          rel.sourceEntity.name,
          rel.targetEntity.name,
        ),
      };
    });
  }, [chart, lines]);

  const handleNodesChange: OnNodesChange<RecordNodeType> = (changes) => {
    const moves = changes
      .getByType("position")
      .flatMap(({ id, position }) =>
        position ? [[id, position] as const] : [],
      );
    if (moves.length > 0) setMoving((now) => new Map([...now, ...moves]));
    const picked = changes.getByType("select");
    if (picked.length > 0) {
      setSelected((now) => {
        const next = new Set(now);
        for (const { id, selected: isSelected } of picked) {
          if (isSelected) next.add(id);
          else next.delete(id);
        }
        return next;
      });
    }
  };

  /** Saves where the moved cards are now, as one change. */
  const saveMoves = useCallback(
    (cards: { id: string; position: { x: number; y: number } }[]) => {
      const moved = cards
        .map(({ id, position }) => placeAt(id, position))
        .filter(({ entityId, x, y }) => {
          const saved = savedPlaces.get(entityId);
          return saved && (saved.x !== x || saved.y !== y);
        });
      if (moved.length > 0) onMoveCards(moved);
      // The tree has the new places now. Keeping these would show them again
      // if the save failed.
      setMoving(new Map());
    },
    [savedPlaces, onMoveCards],
  );

  // Arrow keys move the selected cards; letting go saves the move.
  useEffect(() => {
    if (moving.size === 0) return;
    const onKeyUp = (event: KeyboardEvent) => {
      if (!ARROW_KEYS.includes(event.key)) return;
      saveMoves(Array.from(moving, ([id, position]) => ({ id, position })));
    };
    window.addEventListener("keyup", onKeyUp);
    return () => window.removeEventListener("keyup", onKeyUp);
  }, [moving, saveMoves]);

  const handleEdgesChange: OnEdgesChange<TreeLineEdge> = (changes) => {
    const picked = changes
      .getByType("select")
      .filter((change) => change.selected)
      .at(-1);
    const line = chart.lines.find((rel) => rel.id === picked?.id);
    if (line) onOpenLine(line);
  };

  const pointOf = (event: MouseEvent | TouchEvent) =>
    "changedTouches" in event ? event.changedTouches[0] : event;
  const dragStart = useRef<ScreenPoint | null>(null);
  const handleConnectStart: OnConnectStart = (event) => {
    const point = pointOf(event);
    dragStart.current = point ? { x: point.clientX, y: point.clientY } : null;
  };

  // A line can end anywhere on a card, not only on a dot. One that ends on
  // empty space adds the record it leads to.
  const handleConnectEnd: OnConnectEnd = (event, connection) => {
    const point = pointOf(event);
    const start = dragStart.current;
    if (!point || !start || !connection.fromHandle) return;
    const { nodeId, id: side } = connection.fromHandle;
    const under = document.elementFromPoint(point.clientX, point.clientY);
    const target =
      connection.toNode?.id ??
      under?.closest(".react-flow__node")?.getAttribute("data-id");
    const from = cards.get(nodeId);
    if (!from) return;
    // From the side where the tree starts, a line leads to what a card needs.
    const towardsStart = side === START_SIDE[direction];
    if (!target) {
      const length = Math.hypot(
        point.clientX - start.x,
        point.clientY - start.y,
      );
      if (length >= SHORTEST_DRAG && under?.closest(".quest-flow")) {
        const { x, y } = flow.screenToFlowPosition({
          x: point.clientX,
          y: point.clientY,
        });
        const at = placeAt(nodeId, {
          x: x - CHART_CARD.width / 2,
          y: y - CHART_CARD.height / 2,
        });
        onAddCard({
          card: from,
          newIs: towardsStart ? "needed" : "needing",
          x: at.x,
          y: at.y,
        });
      }
      return;
    }
    const to = cards.get(target);
    if (!to || from === to) return;
    // The card nearer the start of the tree, and then the one after it.
    const [first, next] = towardsStart ? [to, from] : [from, to];
    setDrawn({
      lines: [
        { meaning: "needs", source: next, target: first },
        { meaning: "needs", source: first, target: next },
        { meaning: "strong_against", source: first, target: next },
        { meaning: "strong_against", source: next, target: first },
      ],
      point: { x: point.clientX, y: point.clientY },
    });
  };

  const bar = useRef<HTMLDivElement>(null);
  const [barHeight, setBarHeight] = useState(0);
  useLayoutEffect(() => {
    const measure = () => setBarHeight(bar.current!.offsetHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(bar.current!);
    return () => observer.disconnect();
  }, []);
  const fitOptions = useMemo(
    () => fitWithLines(places, levels, direction, barHeight),
    [places, levels, direction, barHeight],
  );
  const fit = () => void flow.fitView({ ...fitOptions, duration: duration() });

  // Fitting waits for the render that shows the cards in their new places.
  const [tidied, setTidied] = useState(0);
  const fitted = useRef({ direction, tidied });
  useEffect(() => {
    const before = fitted.current;
    if (before.direction === direction && before.tidied === tidied) return;
    fitted.current = { direction, tidied };
    void flow.fitView({ ...fitOptions, duration: duration() });
  }, [direction, tidied, flow, fitOptions]);

  const canvas = useRef<HTMLDivElement>(null);
  const addLevel = () => {
    const { left, top, width, height } =
      canvas.current!.getBoundingClientRect();
    const { x, y } = flow.screenToFlowPosition({
      x: left + width / 2,
      y: top + height / 2,
    });
    onAddLevel(shownLine(direction === "across" ? x : y, direction));
  };

  return (
    <div ref={canvas} className="relative size-full overflow-hidden">
      <ReactFlow
        className="quest-flow"
        aria-label={label}
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={handleNodesChange}
        onNodeDragStop={(_event, _node, moved) => saveMoves(moved)}
        onSelectionDragStop={(_event, moved) => saveMoves(moved)}
        onEdgesChange={handleEdgesChange}
        connectionMode={ConnectionMode.Loose}
        onConnectStart={handleConnectStart}
        onConnectEnd={handleConnectEnd}
        isValidConnection={({ source, target }) => source !== target}
        nodesDraggable={!readOnly}
        nodesFocusable={!readOnly}
        nodesConnectable={!readOnly}
        // A shaky click on a card's name still opens it.
        nodeDragThreshold={4}
        // A line pulled past the edge would move the tree forever.
        autoPanOnConnect={false}
        elementsSelectable={!readOnly}
        edgesFocusable={!readOnly}
        deleteKeyCode={null}
        onlyRenderVisibleElements={large}
        zoomOnDoubleClick={false}
        minZoom={0.1}
        maxZoom={2}
        fitView
        fitViewOptions={fitOptions}
        attributionPosition="top-right"
      >
        <Background
          variant={BackgroundVariant.Lines}
          gap={36}
          color="var(--grid-line)"
        />
      </ReactFlow>
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        {levels.map((line) => (
          <LevelLine
            key={line.id}
            line={line}
            direction={direction}
            placeFor={linePlaceFor}
            onMove={readOnly ? null : onMoveLevel}
            onStep={onStepLevel}
            onOpen={onOpenLevel}
          />
        ))}
      </div>
      <DropdownMenu
        open={drawn !== null}
        onOpenChange={(open) => !open && setDrawn(null)}
      >
        <DropdownMenuContent
          aria-label="What the line means"
          anchor={anchorAt(drawn?.point ?? { x: 0, y: 0 })}
          className="w-auto max-w-80"
        >
          {drawn?.lines.map((line) => {
            const { meaning, source, target } = line;
            const exists = chart.lines.some(
              (rel) =>
                rel.meaning === meaning &&
                rel.sourceEntityId === source.entity.id &&
                rel.targetEntityId === target.entity.id,
            );
            return (
              <DropdownMenuItem
                key={`${meaning} ${source.entity.id}`}
                disabled={exists}
                onClick={() => onAddLine(line)}
              >
                {meaningText(meaning, source.entity.name, target.entity.name)}
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuContent>
      </DropdownMenu>
      <div
        ref={bar}
        className="pointer-events-none absolute inset-x-4 bottom-4 flex flex-wrap items-center justify-between gap-2 xl:inset-x-9 xl:bottom-5"
      >
        <div role="toolbar" aria-label="View" className={toolbarClass}>
          <ZoomButtons fitLabel="Fit the whole tree" onFit={fit} />
          {!readOnly && (
            <>
              <Separator />
              <Button
                variant="ghost"
                disabled={!canTidy}
                onClick={() => {
                  onTidyUp();
                  setTidied((count) => count + 1);
                }}
              >
                Tidy up
              </Button>
              <Button
                variant="ghost"
                disabled={!canAddLevel}
                onClick={addLevel}
              >
                Add level line
              </Button>
              <Separator />
              <ToggleGroup
                aria-label="Direction"
                spacing={0}
                value={[direction]}
                onValueChange={([next]) => {
                  if (next) onDirectionChange(next as TreeDirection);
                }}
              >
                {TREE_DIRECTIONS.map((value) => (
                  <ToggleGroupItem key={value} value={value}>
                    {TREE_DIRECTION_LABELS[value]}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </>
          )}
        </div>
        <div className="max-w-fit flex-1 basis-60 space-y-1.5 rounded-xl border bg-card px-3.5 py-2.5 text-xs text-muted-foreground">
          <ul className="flex flex-wrap gap-x-4 gap-y-1">
            <LegendLine text="leads to what needs it" />
            <LegendLine text="is strong against" dashed />
          </ul>
          {!readOnly && (
            <p>Drag from a dot to a card, or to empty space to add one.</p>
          )}
          {large && (
            <p>
              See all {chart.cards.length.toLocaleString("en")} at once in the
              list.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

function Separator() {
  return <span aria-hidden className="mx-1 h-[18px] w-px bg-border" />;
}

function LegendLine({ text, dashed }: { text: string; dashed?: boolean }) {
  return (
    <li className="flex items-center gap-2">
      <svg aria-hidden width="30" height="8" viewBox="0 0 30 8">
        <path
          d="M0 4H23"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeDasharray={dashed ? "6 5" : undefined}
        />
        <path d="M23 0L30 4L23 8Z" fill="currentColor" />
      </svg>
      {text}
    </li>
  );
}

/** The tree as a flowchart. Loaded on demand, since only this needs the library. */
export default function ChartCanvas(props: ChartCanvasProps) {
  return (
    <ReactFlowProvider>
      <Canvas {...props} />
    </ReactFlowProvider>
  );
}
