"use client";

import "@xyflow/react/dist/base.css";
import "./quest-flow.css";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Background,
  BackgroundVariant,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useViewport,
  type OnConnect,
  type OnConnectEnd,
  type OnEdgesChange,
  type OnNodesChange,
} from "@xyflow/react";
import { Maximize, Minus, Plus } from "lucide-react";
import {
  QUEST_LIMITS,
  type Quest,
  type QuestFlowChange,
  type QuestNodeKind,
} from "@loreum/types";
import { Button } from "@loreum/ui/button";
import {
  AddCardMenuAt,
  type ScreenPoint,
} from "@/components/quests/add-card-menu";
import { CardMenuAt, hasCardMenu } from "@/components/quests/canvas/card-menu";
import {
  CardActions,
  CardNode,
  TITLE_LINE,
  type CardNodeType,
} from "@/components/quests/canvas/card-node";
import {
  PathEdge,
  type PathEdgeType,
} from "@/components/quests/canvas/path-edge";
import {
  DeadEndButton,
  toolbarClass,
  type UndoableEditor,
  UndoButtons,
} from "@/components/quests/edit-buttons";
import { CARD_KINDS } from "@/components/quests/icons";
import {
  CARD_WIDTH,
  cardHeight,
  cardTitle,
  moveCards,
  pathLabel,
  pathRows,
  type PathKey,
  type PathRow,
} from "@/lib/quests/flow";
import { tidyLayout } from "@/lib/quests/layout";
import { openPathOf, type Selection } from "@/lib/quests/selection";

const nodeTypes = { card: CardNode };
const edgeTypes = { path: PathEdge };

/** Keeps the whole quest clear of the toolbars. */
const FIT = {
  maxZoom: 1,
  padding: { top: "84px", right: "36px", bottom: "84px", left: "36px" },
} as const;

interface Point {
  x: number;
  y: number;
}

/** What the browser knows about a card and the quest doesn't. */
interface LocalCard {
  measured?: { width?: number; height?: number };
  /** Where it is while someone is moving it, until the move is saved. */
  moved?: { x: number; y: number };
}

type LocalCards = ReadonlyMap<string, LocalCard>;

export interface QuestCanvasProps {
  quest: Quest;
  selection: Selection;
  readOnly: boolean;
  editor: UndoableEditor;
  /** Reports single cards that became selected or unselected. */
  onToggleCards: (changes: { id: string; selected: boolean }[]) => void;
  /** Selects a card alone, unless it is one of the selected cards. */
  onPickCard: (nodeId: string) => void;
  onOpenConversation: (slug: string) => void;
  onAddOption: (nodeId: string) => void;
  onSelectPath: (path: PathKey) => void;
  onOpenPath: (path: PathKey) => void;
  onClear: () => void;
  onDelete: () => void;
  onChange: (change: QuestFlowChange, done?: string) => void;
  onConnect: (row: PathRow, toNodeId: string | null) => void;
  /** Adds a card exactly at a point. */
  onAddAt: (kind: QuestNodeKind, at: Point) => void;
  /** Adds a card at the first free place at or below a point. */
  onAddNear: (kind: QuestNodeKind, near: Point) => void;
  /** Adds a card after a path: exactly at a point, or beside the path's card. */
  onAddNext: (kind: QuestNodeKind, from: PathRow, at?: Point) => void;
  deadEndCount: number;
  onShowDeadEnd: () => void;
  /** A card to bring into view. A new object asks again for the same card. */
  reveal: { nodeId: string } | null;
  /** How much of the right side the panel covers, in pixels. */
  coveredWidth: number;
  /** Shown over the flowchart, such as the result of a save. */
  children?: ReactNode;
}

/** How long a view change takes: none for people who asked for less motion. */
const duration = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 250;

/** Whether a key press belongs to a field, a menu, or a dialog. */
function typing(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest(
      "input, textarea, select, [contenteditable=true], [role=dialog], [role=menu], [role=listbox]",
    ) !== null
  );
}

const ARROWS = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];

function Canvas({
  quest,
  selection,
  readOnly,
  editor,
  onToggleCards,
  onPickCard,
  onOpenConversation,
  onAddOption,
  onSelectPath,
  onOpenPath,
  onClear,
  onDelete,
  onChange,
  onConnect,
  onAddAt,
  onAddNear,
  onAddNext,
  deadEndCount,
  onShowDeadEnd,
  reveal,
  coveredWidth,
  children,
}: QuestCanvasProps) {
  const flow = useReactFlow<CardNodeType, PathEdgeType>();
  const container = useRef<HTMLDivElement>(null);
  const [locals, setLocals] = useState<LocalCards>(new Map());
  /**
   * Where on the screen to add a card, and the path that was let go there.
   * A right click on empty space has no path.
   */
  const [adding, setAdding] = useState<{ row?: PathRow; point: ScreenPoint }>();
  /** The menu keeps its card and place while it closes. */
  const [menu, setMenu] = useState<{
    open: boolean;
    nodeId: string;
    point: ScreenPoint;
  }>({ open: false, nodeId: "", point: { x: 0, y: 0 } });

  const full = quest.nodes.length >= QUEST_LIMITS.nodes;
  const open = openPathOf(selection);
  const selectedIds = selection.kind === "cards" ? selection.ids : null;
  const cards = useMemo(
    () =>
      new Map(
        quest.nodes.map((node) => [
          node.id,
          {
            node,
            rows: pathRows(quest, node.id),
            active: selectedIds
              ? selectedIds.includes(node.id)
              : open?.nodeId === node.id,
            openKey: open?.nodeId === node.id ? open.key : null,
            readOnly,
          },
        ]),
      ),
    [quest, selectedIds, open, readOnly],
  );

  const nodes = useMemo(
    () =>
      quest.nodes.map((node): CardNodeType => {
        const local = locals.get(node.id);
        const title = cardTitle(node);
        return {
          id: node.id,
          type: "card",
          position: local?.moved ?? { x: node.x, y: node.y },
          measured: local?.measured,
          data: cards.get(node.id)!,
          selected: selectedIds?.includes(node.id) ?? false,
          ariaLabel: `${node.kind.toLowerCase()}: ${title}`,
        };
      }),
    [quest.nodes, locals, cards, selectedIds],
  );

  const edges = useMemo(
    () =>
      quest.nodes.flatMap((node) =>
        cards.get(node.id)!.rows.flatMap((row): PathEdgeType[] => {
          const target = cards.get(row.toNodeId ?? "")?.node;
          if (!target) return [];
          const isOpen = open?.nodeId === node.id && open.key === row.key;
          const label = row.label && `, ${pathLabel(row)}`;
          return [
            {
              id: `${node.id}:${row.key}`,
              type: "path",
              source: node.id,
              sourceHandle: row.key,
              target: target.id,
              data: { open: isOpen },
              selected: isOpen && selection.kind === "path",
              ariaLabel: `From ${cardTitle(node)}${label}, to ${cardTitle(target)}`,
            },
          ];
        }),
      ),
    [quest.nodes, cards, open, selection.kind],
  );

  const handleNodesChange: OnNodesChange<CardNodeType> = (changes) => {
    setLocals((before) => {
      const current = quest.nodes.map((node): CardNodeType => {
        const local = before.get(node.id);
        return {
          id: node.id,
          type: "card",
          position: local?.moved ?? { x: node.x, y: node.y },
          measured: local?.measured,
          data: cards.get(node.id)!,
        };
      });
      return new Map(
        changes.applyTo(current).map(({ id, position, measured }) => {
          const { x, y } = cards.get(id)!.node;
          const moved =
            position.x === x && position.y === y ? undefined : position;
          return [id, { measured, moved }];
        }),
      );
    });
    const toggled = changes.getByType("select");
    if (toggled.length > 0) onToggleCards(toggled);
  };

  const handleEdgesChange: OnEdgesChange<PathEdgeType> = (changes) => {
    const picked = changes
      .getByType("select")
      .filter((change) => change.selected)
      .at(-1);
    const edge = edges.find((other) => other.id === picked?.id);
    if (edge?.sourceHandle) {
      onSelectPath({ nodeId: edge.source, key: edge.sourceHandle });
    }
  };

  /** Saves where the moved cards are now, as one change. */
  const saveMoves = useCallback(
    (moved: { id: string; position: { x: number; y: number } }[]) => {
      const change = moveCards(
        quest,
        moved.map(({ id, position }) => ({ id, ...position })),
      );
      if (change) onChange(change);
      // The quest has the new places now. Keeping these would show them
      // again if the save failed.
      setLocals(
        (now) =>
          new Map(
            Array.from(
              now,
              ([id, { measured }]) => [id, { measured }] as const,
            ),
          ),
      );
    },
    [quest, onChange],
  );

  const rowAt = (nodeId: string | null, key: string | null | undefined) =>
    cards.get(nodeId ?? "")?.rows.find((row) => row.key === key);

  const handleConnect: OnConnect = ({ source, sourceHandle, target }) => {
    const row = rowAt(source, sourceHandle);
    if (row && row.toNodeId !== target) onConnect(row, target);
  };

  // The library connects near a connection point. A path dropped anywhere
  // else on a card connects to that card too, and one dropped on empty space
  // offers to add the card it leads to.
  const handleConnectEnd: OnConnectEnd = (event, connection) => {
    if (connection.isValid || !connection.fromHandle) return;
    const point = "changedTouches" in event ? event.changedTouches[0] : event;
    if (!point) return;
    const under = document.elementFromPoint(point.clientX, point.clientY);
    const target = under?.closest(".react-flow__node")?.getAttribute("data-id");
    const { nodeId, id } = connection.fromHandle;
    const row = rowAt(nodeId, id);
    if (!row) return;
    if (target) {
      if (target !== nodeId && target !== row.toNodeId) onConnect(row, target);
    } else if (under?.closest(".quest-flow") && !full) {
      setAdding({ row, point: { x: point.clientX, y: point.clientY } });
    }
  };

  useEffect(() => {
    if (readOnly) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Delete" && event.key !== "Backspace") return;
      const { target } = event;
      const here =
        target === document.body ||
        (target instanceof Node && container.current?.contains(target));
      if (!here || typing(target)) return;
      event.preventDefault();
      onDelete();
    };
    // Arrow keys move the selected cards; letting go saves the move.
    const onKeyUp = (event: KeyboardEvent) => {
      if (!ARROWS.includes(event.key)) return;
      const moved = Array.from(locals).flatMap(([id, local]) =>
        local.moved ? [{ id, position: local.moved }] : [],
      );
      if (moved.length > 0) saveMoves(moved);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [readOnly, onDelete, locals, saveMoves]);

  // Moves the view only when the card isn't already all visible.
  const latest = useRef({ quest, coveredWidth });
  useEffect(() => {
    latest.current = { quest, coveredWidth };
  });
  useEffect(() => {
    const { quest: shown, coveredWidth: covered } = latest.current;
    const node = shown.nodes.find((n) => n.id === reveal?.nodeId);
    const box = container.current?.getBoundingClientRect();
    if (!node || !box) return;
    const { x, y, zoom } = flow.getViewport();
    const height = cardHeight(shown, node);
    const left = node.x * zoom + x;
    const top = node.y * zoom + y;
    const margin = 72;
    const width = box.width - covered;
    if (
      left >= 0 &&
      top >= margin &&
      left + CARD_WIDTH * zoom <= width &&
      top + height * zoom <= box.height - margin
    ) {
      return;
    }
    const near = Math.max(zoom, 0.75);
    void flow.setViewport(
      {
        zoom: near,
        x: width / 2 - (node.x + CARD_WIDTH / 2) * near,
        y: box.height / 2 - (node.y + height / 2) * near,
      },
      { duration: duration() },
    );
  }, [reveal, flow]);

  const fit = useCallback(
    () => void flow.fitView({ ...FIT, duration: duration() }),
    [flow],
  );
  // Fitting waits for the render that shows the cards in their new places.
  const [tidied, setTidied] = useState(0);
  useEffect(() => {
    if (tidied > 0) fit();
  }, [tidied, fit]);

  const tidyUp = () => {
    const heights = new Map(
      Array.from(locals).flatMap(([id, { measured }]) =>
        measured?.height ? [[id, measured.height] as const] : [],
      ),
    );
    const places = tidyLayout(quest, heights);
    const change = moveCards(
      quest,
      Array.from(places, ([id, place]) => ({ id, ...place })),
    );
    if (change) onChange(change);
    setTidied((count) => count + 1);
  };

  const addAtCenter = (kind: QuestNodeKind) => {
    const box = container.current!.getBoundingClientRect();
    const center = flow.screenToFlowPosition({
      x: box.left + box.width / 2,
      y: box.top + box.height / 2,
    });
    onAddNear(kind, { x: center.x - CARD_WIDTH / 2, y: center.y - 60 });
  };

  const openMenu = useCallback(
    (nodeId: string, point: ScreenPoint) => {
      onPickCard(nodeId);
      setMenu({ open: true, nodeId, point });
    },
    [onPickCard],
  );
  const actions = useMemo(
    () => ({ openPath: onOpenPath, addNext: onAddNext, openMenu }),
    [onOpenPath, onAddNext, openMenu],
  );
  const menuCard = cards.get(menu.nodeId);

  /** Opens a card's menu instead of the browser's, when it has one. */
  const handleCardContextMenu = (
    event: { clientX: number; clientY: number; preventDefault: () => void },
    nodeId: string | undefined,
  ) => {
    const node = cards.get(nodeId ?? "")?.node;
    if (!node || !hasCardMenu(node, readOnly)) return;
    event.preventDefault();
    openMenu(node.id, { x: event.clientX, y: event.clientY });
  };

  return (
    <div ref={container} className="relative size-full overflow-hidden">
      <CardActions.Provider value={actions}>
        <ReactFlow
          className="quest-flow"
          aria-label="Flowchart"
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodesChange={handleNodesChange}
          onEdgesChange={handleEdgesChange}
          onNodeDragStop={(_event, _node, moved) => saveMoves(moved)}
          onSelectionDragStop={(_event, moved) => saveMoves(moved)}
          onConnect={handleConnect}
          onConnectEnd={handleConnectEnd}
          isValidConnection={({ source, target }) => source !== target}
          onPaneClick={onClear}
          onNodeContextMenu={(event, node) =>
            handleCardContextMenu(event, node.id)
          }
          onSelectionContextMenu={(event, selected) =>
            handleCardContextMenu(event, selected[0]?.id)
          }
          onPaneContextMenu={(event) => {
            if (readOnly || full) return;
            event.preventDefault();
            setAdding({ point: { x: event.clientX, y: event.clientY } });
          }}
          onNodeDoubleClick={(event, node) => {
            const { conversation } = node.data.node;
            // Two quick clicks on a button in the card are for the button.
            const onButton = (event.target as Element).closest("button");
            if (conversation && !onButton)
              onOpenConversation(conversation.slug);
          }}
          nodesDraggable={!readOnly}
          nodesConnectable={!readOnly}
          deleteKeyCode={null}
          zoomOnDoubleClick={false}
          minZoom={0.25}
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
      </CardActions.Provider>
      <AddCardMenuAt
        point={adding?.point ?? null}
        onClose={() => setAdding(undefined)}
        onAdd={(kind) => {
          if (!adding) return;
          const { x, y } = flow.screenToFlowPosition(adding.point);
          const at = { x, y: y - TITLE_LINE };
          if (adding.row) onAddNext(kind, adding.row, at);
          else onAddAt(kind, at);
        }}
      />
      <CardMenuAt
        open={menu.open && menuCard !== undefined}
        point={menu.point}
        node={menuCard?.node}
        rows={menuCard?.rows ?? []}
        // An undo can remove a card that is still selected.
        count={selectedIds?.filter((id) => cards.has(id)).length ?? 1}
        readOnly={readOnly}
        full={full}
        onClose={() => setMenu((now) => ({ ...now, open: false }))}
        onOpenConversation={onOpenConversation}
        onAddNext={onAddNext}
        onAddOption={onAddOption}
        onDelete={onDelete}
      />
      {!readOnly && (
        <div className="pointer-events-none absolute inset-x-4 top-4 flex xl:left-9 xl:top-5">
          <div
            role="toolbar"
            aria-label="Add to the quest"
            className={toolbarClass}
          >
            {CARD_KINDS.map(({ kind, label, icon: Icon }) => (
              <Button
                key={kind}
                variant="ghost"
                disabled={full}
                onClick={() => addAtCenter(kind)}
              >
                <Icon />
                {label}
              </Button>
            ))}
          </div>
        </div>
      )}
      <div className="pointer-events-none absolute inset-x-4 bottom-4 flex flex-wrap items-center justify-between gap-2 xl:inset-x-9 xl:bottom-5">
        <div role="toolbar" aria-label="View" className={toolbarClass}>
          {!readOnly && (
            <>
              <UndoButtons editor={editor} />
              <Separator />
            </>
          )}
          <ZoomButtons onFit={fit} />
          {!readOnly && (
            <>
              <Separator />
              <Button
                variant="ghost"
                disabled={quest.nodes.length === 0}
                onClick={tidyUp}
              >
                Tidy up
              </Button>
            </>
          )}
        </div>
        <DeadEndButton count={deadEndCount} onShowNext={onShowDeadEnd} />
      </div>
      {children}
    </div>
  );
}

function Separator() {
  return <span aria-hidden className="mx-1 h-[18px] w-px bg-border" />;
}

function ZoomButtons({ onFit }: { onFit: () => void }) {
  const flow = useReactFlow();
  const { zoom } = useViewport();
  return (
    <>
      <Button
        variant="ghost"
        size="icon"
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
        aria-label="Zoom in"
        onClick={() => void flow.zoomIn({ duration: duration() })}
      >
        <Plus />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Fit the whole quest"
        onClick={onFit}
      >
        <Maximize />
      </Button>
    </>
  );
}

/** The flowchart. Loaded on demand, since only this needs the library. */
export default function QuestCanvas(props: QuestCanvasProps) {
  return (
    <ReactFlowProvider>
      <Canvas {...props} />
    </ReactFlowProvider>
  );
}
