"use client";

import "@xyflow/react/dist/base.css";
import "@/components/quests/canvas/quest-flow.css";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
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
} from "@xyflow/react";
import {
  RELATIONSHIP_MEANINGS,
  type Relationship,
  type RelationshipMeaning,
} from "@loreum/types";
import { meaningText } from "@loreum/references";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@loreum/ui/dropdown-menu";
import { ToggleGroup, ToggleGroupItem } from "@loreum/ui/toggle-group";
import { EntityTypeIcon } from "@/components/entity-type-icon";
import { anchorAt, type ScreenPoint } from "@/components/quests/add-card-menu";
import {
  duration,
  FIT,
  ZoomButtons,
} from "@/components/quests/canvas/view-buttons";
import { toolbarClass } from "@/components/quests/edit-buttons";
import { SecretBadge } from "@/components/secret-controls";
import {
  ENTITY_TYPE_ICONS,
  type CustomTypeLook,
} from "@/components/wiki/entity-image";
import { useCustomTypes } from "@/lib/custom-types-context";
import { entityTypeLabel } from "@/lib/entity-label";
import { entityPath } from "@/lib/references";
import {
  CHART_CARD,
  chartLayout,
  drawnEnds,
  TREE_DIRECTION_LABELS,
  TREE_DIRECTIONS,
  type ChartCard,
  type RelationshipChart,
  type TreeDirection,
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
const START_SIDE: Record<TreeDirection, Side> = { down: "top", across: "left" };

type RecordNodeType = Node<
  {
    card: ChartCard;
    look: CustomTypeLook | null;
    projectSlug: string;
    readOnly: boolean;
  },
  "record"
>;

const RecordNode = memo(function RecordNode({
  data: { card, look, projectSlug, readOnly },
}: NodeProps<RecordNodeType>) {
  const { entity, outside } = card;
  const BuiltInIcon = ENTITY_TYPE_ICONS[entity.type];
  return (
    <div
      style={CHART_CARD}
      className={cn(
        "flex items-center gap-2.5 rounded-xl border bg-card px-3.5",
        outside && "border-dashed",
      )}
    >
      {look ? (
        <EntityTypeIcon icon={look.icon} color={look.color} />
      ) : (
        <BuiltInIcon aria-hidden className="size-4 shrink-0" />
      )}
      <div className="min-w-0 flex-1">
        <Link
          href={entityPath(
            projectSlug,
            entity.type,
            entity.item?.itemType?.slug ?? null,
            entity.slug,
          )}
          title={entity.name}
          className="nodrag nopan block truncate text-sm font-medium hover:underline focus-visible:outline-2 focus-visible:outline-ring"
        >
          {entity.name}
        </Link>
        <p className="truncate text-xs text-muted-foreground">
          {entityTypeLabel(entity)}
        </p>
      </div>
      {entity.secret && <SecretBadge />}
      {DOTS.map(({ side, position }) => (
        <Handle
          key={side}
          id={side}
          type="source"
          position={position}
          isConnectable={!readOnly}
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

/** A new record to make, which `card` needs or which needs `card`. */
export interface NewCard {
  card: ChartCard;
  newIs: "needed" | "needing";
}

export interface ChartCanvasProps {
  projectSlug: string;
  /** What the page calls the tree. */
  label: string;
  chart: RelationshipChart;
  direction: TreeDirection;
  /** The ids of cards to bring into view, once the tree has them. */
  reveal: readonly string[] | null;
  readOnly: boolean;
  onOpenLine: (relationship: Relationship) => void;
  onDirectionChange: (direction: TreeDirection) => void;
  onAddLine: (line: NewLine) => void;
  onAddCard: (card: NewCard) => void;
}

function Canvas({
  projectSlug,
  label,
  chart,
  direction,
  reveal,
  readOnly,
  onOpenLine,
  onDirectionChange,
  onAddLine,
  onAddCard,
}: ChartCanvasProps) {
  const flow = useReactFlow();
  const { types } = useCustomTypes();
  /** The two cards a line was drawn between, in tree order, and where it ended. */
  const [drawn, setDrawn] = useState<{
    left: ChartCard;
    right: ChartCard;
    point: ScreenPoint;
  } | null>(null);

  const large = chart.cards.length > ALL_DRAWN_UP_TO;
  const cards = useMemo(
    () => new Map(chart.cards.map((card) => [card.entity.id, card])),
    [chart],
  );
  const places = useMemo(
    () => chartLayout(chart, direction),
    [chart, direction],
  );
  const nodes = useMemo(
    () =>
      chart.cards.map((card): RecordNodeType => ({
        id: card.entity.id,
        type: "record",
        position: places.get(card.entity.id)!,
        data: {
          card,
          look:
            types?.find((type) => type.id === card.entity.item?.itemType?.id) ??
            null,
          projectSlug,
          readOnly,
        },
        ...CHART_CARD,
      })),
    [chart, places, types, projectSlug, readOnly],
  );
  const edges = useMemo(() => {
    const lines = treeLines(chart, places, direction);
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
  }, [chart, places, direction]);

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
        onAddCard({ card: from, newIs: towardsStart ? "needed" : "needing" });
      }
      return;
    }
    const to = cards.get(target);
    if (!to || from === to) return;
    setDrawn({
      ...(towardsStart ? { left: to, right: from } : { left: from, right: to }),
      point: { x: point.clientX, y: point.clientY },
    });
  };

  const fit = useCallback(
    () => void flow.fitView({ ...FIT, duration: duration() }),
    [flow],
  );

  // Fitting waits for the render that shows the cards in their new places.
  const fitted = useRef(direction);
  useEffect(() => {
    if (fitted.current === direction) return;
    fitted.current = direction;
    fit();
  }, [direction, fit]);

  // Moves the view only when one of the cards isn't already all visible.
  const container = useRef<HTMLDivElement>(null);
  const latestPlaces = useRef(places);
  useEffect(() => {
    latestPlaces.current = places;
  });
  const revealable = reveal?.every((id) => places.has(id)) ? reveal : null;
  useEffect(() => {
    const box = container.current?.getBoundingClientRect();
    if (!revealable || !box) return;
    const { x, y, zoom } = flow.getViewport();
    const visible = revealable.every((id) => {
      const place = latestPlaces.current.get(id)!;
      const left = place.x * zoom + x;
      const top = place.y * zoom + y;
      return (
        left >= 0 &&
        top >= 0 &&
        left + CHART_CARD.width * zoom <= box.width &&
        top + CHART_CARD.height * zoom <= box.height - 84
      );
    });
    if (visible) return;
    void flow.fitView({
      ...FIT,
      nodes: revealable.map((id) => ({ id })),
      maxZoom: zoom,
      duration: duration(),
    });
  }, [revealable, flow]);

  /** The relationship a drawn line stands for, as the tree draws each kind. */
  const lineFor = (meaning: RelationshipMeaning): NewLine | null =>
    drawn &&
    (meaning === "needs"
      ? { meaning, source: drawn.right, target: drawn.left }
      : { meaning, source: drawn.left, target: drawn.right });

  return (
    <div ref={container} className="relative size-full overflow-hidden">
      <ReactFlow
        className="quest-flow"
        aria-label={label}
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onEdgesChange={handleEdgesChange}
        connectionMode={ConnectionMode.Loose}
        onConnectStart={handleConnectStart}
        onConnectEnd={handleConnectEnd}
        isValidConnection={({ source, target }) => source !== target}
        nodesDraggable={false}
        nodesFocusable={false}
        nodesConnectable={!readOnly}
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
          {RELATIONSHIP_MEANINGS.map((meaning) => {
            const line = lineFor(meaning);
            if (!line) return null;
            const exists = chart.lines.some(
              (rel) =>
                rel.meaning === meaning &&
                rel.sourceEntityId === line.source.entity.id &&
                rel.targetEntityId === line.target.entity.id,
            );
            return (
              <DropdownMenuItem
                key={meaning}
                disabled={exists}
                onClick={() => onAddLine(line)}
              >
                {meaningText(
                  meaning,
                  line.source.entity.name,
                  line.target.entity.name,
                )}
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuContent>
      </DropdownMenu>
      <div className="pointer-events-none absolute inset-x-4 bottom-4 flex flex-wrap items-center justify-between gap-2 xl:inset-x-9 xl:bottom-5">
        <div role="toolbar" aria-label="View" className={toolbarClass}>
          <ZoomButtons fitLabel="Fit the whole tree" onFit={fit} />
          <span aria-hidden className="mx-1.5 h-5 w-px bg-border" />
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
        </div>
        <div className="space-y-1.5 rounded-xl border bg-card px-3.5 py-2.5 text-xs text-muted-foreground">
          <ul className="flex gap-4">
            <LegendLine text="leads to what needs it" />
            <LegendLine text="is strong against" dashed />
          </ul>
          {!readOnly && (
            <p>
              Drag from a card&apos;s dot to another card, or to an empty space
              to add one.
            </p>
          )}
          {large && (
            <p>
              Only the cards in view are drawn. The list has all{" "}
              {chart.cards.length.toLocaleString("en")}.
            </p>
          )}
        </div>
      </div>
    </div>
  );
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
