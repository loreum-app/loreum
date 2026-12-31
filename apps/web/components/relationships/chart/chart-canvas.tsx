"use client";

import "@xyflow/react/dist/base.css";
import "@/components/quests/canvas/quest-flow.css";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ImagePlus, Lock, Shapes } from "lucide-react";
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
  type Entity,
  type Relationship,
  type RelationshipMeaning,
  type TreeDirection,
} from "@loreum/types";
import { meaningText } from "@loreum/references";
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
  entity: Entity;
  choosing: "icon" | "image";
}

type RecordNodeType = Node<
  {
    card: ChartCard;
    /** Says the record's type, in a tree that has several. */
    showType: boolean;
    projectSlug: string;
    /** Null when nobody may change the record here. */
    onChoosePicture: ((choice: PictureChoice) => void) | null;
  },
  "record"
>;

const RecordNode = memo(function RecordNode({
  data: { card, showType, projectSlug, onChoosePicture },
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
            showType ? "line-clamp-2" : "line-clamp-3",
          )}
        >
          {entity.name}
        </Link>
        {showType && (
          <p className="w-full truncate text-[11px] leading-4 text-muted-foreground">
            {entityTypeLabel(entity)}
          </p>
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

export interface ChartCanvasProps {
  projectSlug: string;
  /** What the page calls the tree. */
  label: string;
  chart: RelationshipChart;
  direction: TreeDirection;
  /** Where each card is, in whole pixels. */
  places: Places;
  /** Whether an author has arranged the tree, so that it can be tidied up. */
  canTidy: boolean;
  readOnly: boolean;
  onOpenLine: (relationship: Relationship) => void;
  onMoveCards: (moved: MovedCard[]) => void;
  onTidyUp: () => void;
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
  canTidy,
  readOnly,
  onOpenLine,
  onMoveCards,
  onTidyUp,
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
          projectSlug,
          onChoosePicture: readOnly ? null : onChoosePicture,
        },
        selected: selected.has(card.entity.id),
        ariaLabel: card.entity.name,
        ...CHART_CARD,
      })),
    [chart, places, selected, showType, projectSlug, readOnly, onChoosePicture],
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

  const fit = useCallback(
    () => void flow.fitView({ ...FIT, duration: duration() }),
    [flow],
  );

  // Fitting waits for the render that shows the cards in their new places.
  const [tidied, setTidied] = useState(0);
  const fitted = useRef({ direction, tidied });
  useEffect(() => {
    const before = fitted.current;
    if (before.direction === direction && before.tidied === tidied) return;
    fitted.current = { direction, tidied };
    fit();
  }, [direction, tidied, fit]);

  return (
    <div className="relative size-full overflow-hidden">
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
        fitViewOptions={FIT}
        attributionPosition="top-right"
      >
        <Background
          variant={BackgroundVariant.Lines}
          gap={36}
          color="var(--grid-line)"
        />
      </ReactFlow>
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
      <div className="pointer-events-none absolute inset-x-4 bottom-4 flex flex-wrap items-center justify-between gap-2 xl:inset-x-9 xl:bottom-5">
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
        <div className="space-y-1.5 rounded-xl border bg-card px-3.5 py-2.5 text-xs text-muted-foreground">
          <ul className="flex gap-4">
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
