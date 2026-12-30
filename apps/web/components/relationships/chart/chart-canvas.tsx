"use client";

import "@xyflow/react/dist/base.css";
import "@/components/quests/canvas/quest-flow.css";
import { memo, useCallback, useMemo, useState } from "react";
import Link from "next/link";
import {
  Background,
  BackgroundVariant,
  Handle,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Node,
  type NodeProps,
  type OnConnectEnd,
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
import { EntityTypeIcon } from "@/components/entity-type-icon";
import { anchorAt, type ScreenPoint } from "@/components/quests/add-card-menu";
import {
  PathEdge,
  type PathEdgeType,
} from "@/components/quests/canvas/path-edge";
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
import { CARD_GAP } from "@/lib/quests/flow";
import { useCustomTypes } from "@/lib/custom-types-context";
import { entityTypeLabel } from "@/lib/entity-label";
import { entityPath } from "@/lib/references";
import {
  CHART_CARD,
  chartLayout,
  drawnEnds,
  type ChartCard,
  type RelationshipChart,
} from "@/lib/relationship-chart";
import { cn } from "@/lib/utils";

/**
 * The most cards the canvas draws all at once. In a larger chart it draws
 * those in view, so that moving around stays smooth, and the keyboard and
 * screen readers reach only them. The list has every card and line.
 */
const ALL_DRAWN_UP_TO = 500;

/** From a card's middle to the middle of the gap between two rows. */
const BACK_LANE = (CHART_CARD.height + CARD_GAP) / 2;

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
          className="nodrag nopan block w-fit max-w-full truncate text-sm font-medium hover:underline focus-visible:outline-2 focus-visible:outline-ring"
        >
          {entity.name}
        </Link>
        <p className="truncate text-xs text-muted-foreground">
          {entityTypeLabel(entity)}
        </p>
      </div>
      {entity.secret && <SecretBadge />}
      <Handle
        type="target"
        position={Position.Left}
        isConnectable={!readOnly}
        className="quest-path-start"
      />
      <Handle
        type="source"
        position={Position.Right}
        isConnectable={!readOnly}
        className="quest-path-start"
      />
    </div>
  );
});

const nodeTypes = { record: RecordNode };
const edgeTypes = { path: PathEdge };

/** A relationship to make, read from its source to its target. */
export interface NewLine {
  meaning: RelationshipMeaning;
  source: ChartCard;
  target: ChartCard;
}

export interface ChartCanvasProps {
  projectSlug: string;
  chart: RelationshipChart;
  readOnly: boolean;
  onOpenLine: (relationship: Relationship) => void;
  onAddLine: (line: NewLine) => void;
}

function Canvas({
  projectSlug,
  chart,
  readOnly,
  onOpenLine,
  onAddLine,
}: ChartCanvasProps) {
  const flow = useReactFlow();
  const { types } = useCustomTypes();
  /** The card a line was drawn from, the one it ended on, and where. */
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
  const nodes = useMemo(() => {
    const places = chartLayout(chart);
    return chart.cards.map((card): RecordNodeType => ({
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
    }));
  }, [chart, types, projectSlug, readOnly]);
  const edges = useMemo(
    () =>
      chart.lines.map((rel): PathEdgeType => {
        const { from, to } = drawnEnds(rel);
        return {
          id: rel.id,
          type: "path",
          source: from,
          target: to,
          data: {
            open: false,
            dashed: rel.meaning === "strong_against",
            lane: BACK_LANE,
          },
          ariaLabel: meaningText(
            rel.meaning!,
            rel.sourceEntity.name,
            rel.targetEntity.name,
          ),
        };
      }),
    [chart],
  );

  const handleEdgesChange: OnEdgesChange<PathEdgeType> = (changes) => {
    const picked = changes
      .getByType("select")
      .filter((change) => change.selected)
      .at(-1);
    const line = chart.lines.find((rel) => rel.id === picked?.id);
    if (line) onOpenLine(line);
  };

  // A line can end anywhere on a card, not only on its connection point.
  const handleConnectEnd: OnConnectEnd = (event, connection) => {
    const point = "changedTouches" in event ? event.changedTouches[0] : event;
    if (!point || !connection.fromHandle) return;
    const { nodeId, type } = connection.fromHandle;
    const under = document
      .elementFromPoint(point.clientX, point.clientY)
      ?.closest(".react-flow__node")
      ?.getAttribute("data-id");
    const from = cards.get(nodeId);
    const to = cards.get(connection.toNode?.id ?? under ?? "");
    if (!from || !to || from === to) return;
    setDrawn({
      ...(type === "source"
        ? { left: from, right: to }
        : { left: to, right: from }),
      point: { x: point.clientX, y: point.clientY },
    });
  };

  const fit = useCallback(
    () => void flow.fitView({ ...FIT, duration: duration() }),
    [flow],
  );

  /** The relationship a drawn line stands for, as the chart draws each kind. */
  const lineFor = (meaning: RelationshipMeaning): NewLine | null =>
    drawn &&
    (meaning === "needs"
      ? { meaning, source: drawn.right, target: drawn.left }
      : { meaning, source: drawn.left, target: drawn.right });

  return (
    <div className="relative size-full overflow-hidden">
      <ReactFlow
        className="quest-flow"
        aria-label="Chart"
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onEdgesChange={handleEdgesChange}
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
          <ZoomButtons fitLabel="Fit the whole chart" onFit={fit} />
        </div>
        <div className="space-y-1.5 rounded-xl border bg-card px-3.5 py-2.5 text-xs text-muted-foreground">
          <ul className="flex gap-4">
            <LegendLine text="leads to what needs it" />
            <LegendLine text="is strong against" dashed />
          </ul>
          {!readOnly && (
            <p>
              Drag from the dot on a card&apos;s edge to another card to draw a
              line.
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

/** The chart as a flowchart. Loaded on demand, since only this needs the library. */
export default function ChartCanvas(props: ChartCanvasProps) {
  return (
    <ReactFlowProvider>
      <Canvas {...props} />
    </ReactFlowProvider>
  );
}
