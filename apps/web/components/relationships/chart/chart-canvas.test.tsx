import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ReactFlowProps } from "@xyflow/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  TREE_DIRECTIONS,
  type Entity,
  type Relationship,
  type TreeDirection,
} from "@loreum/types";
import type { RelationshipChart } from "@/lib/relationship-chart";
import ChartCanvas, { type ChartCanvasProps } from "./chart-canvas";

// jsdom has no layout, so the library is a stand-in that keeps its props. The
// tests call them as the library does, on a canvas that is moved and zoomed.
const flow = vi.hoisted(() => ({ props: null as unknown }));
const fitView = vi.hoisted(() => vi.fn());
vi.mock("@xyflow/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@xyflow/react")>()),
  ReactFlow: (props: unknown) => {
    flow.props = props;
    return null;
  },
  useReactFlow: () => ({
    fitView,
    screenToFlowPosition: ({ x, y }: { x: number; y: number }) => ({
      x: (x - 100) / 0.5,
      y: (y - 50) / 0.5,
    }),
  }),
}));

vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);

const record = (name: string) =>
  ({
    id: name.toLowerCase(),
    name,
    slug: name.toLowerCase(),
    type: "ITEM",
    item: { fields: {}, itemType: { name: "Spells", slug: "spells" } },
  }) as unknown as Entity;

const chart: RelationshipChart = {
  cards: ["Fireball", "Meteor"].map((name) => ({
    entity: record(name),
    outside: false,
  })),
  lines: [],
};
const places = new Map([
  ["fireball", { x: 0, y: 0 }],
  ["meteor", { x: 400, y: 0 }],
]);

const callbacks = {
  onOpenLine: vi.fn(),
  onMoveCards: vi.fn(),
  onTidyUp: vi.fn(),
  onAddLevel: vi.fn(),
  onOpenLevel: vi.fn(),
  onMoveLevel: vi.fn(),
  onStepLevel: vi.fn(),
  onDirectionChange: vi.fn(),
  onAddLine: vi.fn(),
  onAddCard: vi.fn(),
  onChoosePicture: vi.fn(),
};

const NO_LEVELS: ChartCanvasProps["levels"] = [];
const NO_NEEDS: ChartCanvasProps["needs"] = new Map();

/** What a pointer is over: a card's id, the canvas, or neither. */
let under: Element | null;

beforeEach(() => {
  Object.values(callbacks).forEach((callback) => callback.mockReset());
  fitView.mockReset();
  document.elementFromPoint = () => under;
  window.matchMedia = () => ({ matches: false }) as MediaQueryList;
});

function show(props: Partial<ChartCanvasProps> = {}) {
  const element = (more: Partial<ChartCanvasProps> = {}) => (
    <ChartCanvas
      projectSlug="reach"
      label="Skill tree"
      chart={chart}
      direction="down"
      places={places}
      levels={NO_LEVELS}
      linePlaceFor={(_line, wanted) => wanted}
      needs={NO_NEEDS}
      canAddLevel
      canTidy
      readOnly={false}
      {...callbacks}
      {...props}
      {...more}
    />
  );
  const { rerender } = render(element());
  return (more: Partial<ChartCanvasProps>) => rerender(element(more));
}

const library = () => flow.props as ReactFlowProps;

function canvasElement(cardId?: string): Element {
  const pane = document.createElement("div");
  pane.className = "quest-flow";
  if (!cardId) return pane;
  const card = document.createElement("div");
  card.className = "react-flow__node";
  card.dataset.id = cardId;
  pane.append(card);
  return card;
}

/** Draws a line from a dot of Fireball to a point of the window. */
function draw(side: string, to: { x: number; y: number }) {
  const { onConnectStart, onConnectEnd } = library();
  act(() => {
    onConnectStart!(new MouseEvent("mousedown", { clientX: 0, clientY: 0 }), {
      nodeId: "fireball",
      handleId: side,
      handleType: "source",
    });
    onConnectEnd!(new MouseEvent("mouseup", { clientX: to.x, clientY: to.y }), {
      fromHandle: { nodeId: "fireball", id: side },
      toNode: null,
    } as never);
  });
}

/** Moves Fireball as the library reports it, without letting go. */
function moveFireball(x: number, y: number) {
  const changes = [{ id: "fireball", type: "position", position: { x, y } }];
  act(() =>
    library().onNodesChange!({
      getByType: (type: string) => changes.filter((c) => c.type === type),
    } as never),
  );
}

const shownAt = () =>
  Object.fromEntries(
    library().nodes!.map(({ id, position }) => [id, position]),
  );

const START: Record<TreeDirection, string> = {
  down: "top",
  up: "bottom",
  across: "left",
};
const DOTS = TREE_DIRECTIONS.flatMap((direction) =>
  ["top", "right", "bottom", "left"].map(
    (side) => [side, direction, side === START[direction]] as const,
  ),
);

describe("drawing a line in a skill tree", () => {
  it.each(DOTS)(
    "from the %s dot to empty space, in a tree that reads %s, adds a card there (needed first: %s)",
    (side, direction, isStart) => {
      show({ direction });
      under = canvasElement();
      draw(side, { x: 300, y: 250 });
      // The point is at 400, 400 of the canvas, and half a card is 72.
      expect(callbacks.onAddCard.mock.calls).toEqual([
        [
          {
            card: chart.cards[0],
            newIs: isStart ? "needed" : "needing",
            x: 328,
            y: 328,
          },
        ],
      ]);
    },
  );

  it.each(DOTS)(
    "from the %s dot to a card, in a tree that reads %s, offers all four meanings (needed first: %s)",
    async (side, direction, isStart) => {
      show({ direction });
      const needs = ["Fireball needs Meteor", "Meteor needs Fireball"];
      const beats = [
        "Meteor is strong against Fireball",
        "Fireball is strong against Meteor",
      ];
      const expected = isStart
        ? [...needs, ...beats]
        : [...needs.reverse(), ...beats.reverse()];
      const saved: unknown[] = [];
      for (const name of expected) {
        under = canvasElement("meteor");
        draw(side, { x: 300, y: 60 });
        const items = await screen.findAllByRole("menuitem");
        expect(items.map((item) => item.textContent)).toEqual(expected);
        fireEvent.click(screen.getByRole("menuitem", { name }));
        const { meaning, source, target } =
          callbacks.onAddLine.mock.lastCall![0];
        saved.push(
          `${source.entity.name} ${meaning === "needs" ? "needs" : "is strong against"} ${target.entity.name}`,
        );
        await vi.waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
      }
      expect(saved).toEqual(expected);
      expect(callbacks.onAddCard).not.toHaveBeenCalled();
    },
  );

  it("doesn't offer a line that exists", async () => {
    const line = {
      id: "line",
      meaning: "needs",
      sourceEntityId: "meteor",
      targetEntityId: "fireball",
      sourceEntity: { name: "Meteor" },
      targetEntity: { name: "Fireball" },
    } as Relationship;
    show({ chart: { ...chart, lines: [line] } });
    under = canvasElement("meteor");
    draw("bottom", { x: 300, y: 60 });
    const items = await screen.findAllByRole("menuitem");
    expect(
      items.map((item) => item.getAttribute("aria-disabled") === "true"),
    ).toEqual([true, false, false, false]);
  });

  it("never moves the canvas, and ends without a card outside it", () => {
    show();
    expect(library().autoPanOnConnect).toBe(false);
    for (const outside of [null, document.body]) {
      under = outside;
      draw("right", { x: 5000, y: 60 });
    }
    expect(callbacks.onAddCard).not.toHaveBeenCalled();
    expect(screen.queryByRole("menu")).toBeNull();
  });
});

describe("moving the cards of a skill tree", () => {
  const nodePlaces = () =>
    library().nodes!.map(({ id, position: { x, y } }) => `${id} ${x},${y}`);

  it("saves a dragged card where it is let go, in whole pixels", () => {
    show();
    expect(library().nodesDraggable).toBe(true);
    const node = {
      ...library().nodes![0]!,
      position: { x: 90.4, y: -33.6 },
    };
    act(() => library().onNodeDragStop!({} as never, node, [node]));
    expect(callbacks.onMoveCards.mock.calls).toEqual([
      [[{ entityId: "fireball", x: 90, y: -34 }]],
    ]);
  });

  it("saves nothing for a card that is let go where it was", () => {
    show();
    const node = library().nodes![0]!;
    act(() => library().onNodeDragStop!({} as never, node, [node]));
    expect(callbacks.onMoveCards).not.toHaveBeenCalled();
  });

  it("gives a reader the same places, and no way to change them", () => {
    show({ readOnly: true });
    expect(nodePlaces()).toEqual(["fireball 0,0", "meteor 400,0"]);
    const { nodesDraggable, nodesConnectable, nodesFocusable } = library();
    expect([nodesDraggable, nodesConnectable, nodesFocusable]).toEqual([
      false,
      false,
      false,
    ]);
    expect(screen.queryByRole("button", { name: "Tidy up" })).toBeNull();
    expect(screen.queryByRole("group", { name: "Direction" })).toBeNull();
  });

  it("offers an author three directions, and shows all of the tree after a change", () => {
    const update = show();
    expect(
      ["Top to bottom", "Bottom to top", "Left to right"].map((name) =>
        screen.getByRole("button", { name }).getAttribute("aria-pressed"),
      ),
    ).toEqual(["true", "false", "false"]);
    fireEvent.click(screen.getByRole("button", { name: "Bottom to top" }));
    expect(callbacks.onDirectionChange).toHaveBeenCalledWith("up");
    expect(fitView).not.toHaveBeenCalled();
    update({ direction: "up" });
    expect(fitView).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Tidy up" }));
    expect(callbacks.onTidyUp).toHaveBeenCalledTimes(1);
    expect(fitView).toHaveBeenCalledTimes(2);

    update({ direction: "up", canTidy: false });
    expect(screen.getByRole("button", { name: "Tidy up" })).toBeDisabled();
  });
});

describe("moving a card in a skill tree", () => {
  it("keeps the card under the pointer when someone else's change arrives", () => {
    const update = show();
    moveFireball(50, 60);
    update({
      places: new Map([
        ["fireball", { x: 0, y: 0 }],
        ["meteor", { x: 700, y: 300 }],
      ]),
    });
    expect(shownAt()).toEqual({
      fireball: { x: 50, y: 60 },
      meteor: { x: 700, y: 300 },
    });

    const dropped = { id: "fireball", position: { x: 55, y: 65 } };
    act(() =>
      library().onNodeDragStop!({} as never, dropped as never, [
        dropped as never,
      ]),
    );
    expect(callbacks.onMoveCards.mock.calls).toEqual([
      [[{ entityId: "fireball", x: 55, y: 65 }]],
    ]);
  });

  it("saves a move with the arrow keys once, when the key is let go", () => {
    show();
    moveFireball(5, 0);
    moveFireball(10, 0);
    expect(callbacks.onMoveCards).not.toHaveBeenCalled();
    fireEvent.keyUp(window, { key: "ArrowRight" });
    fireEvent.keyUp(window, { key: "ArrowRight" });
    expect(callbacks.onMoveCards.mock.calls).toEqual([
      [[{ entityId: "fireball", x: 10, y: 0 }]],
    ]);
  });
});

it("keeps the whole tree clear of a toolbar and legend on two rows", () => {
  const height = vi
    .spyOn(HTMLElement.prototype, "offsetHeight", "get")
    .mockReturnValue(110);
  show();
  height.mockRestore();
  expect(library().fitViewOptions).toEqual({
    maxZoom: 1,
    padding: { top: "84px", right: "36px", bottom: "134px", left: "36px" },
  });
});

describe("a level line across a skill tree", () => {
  it.each<[TreeDirection, object]>([
    ["down", { top: "126px", right: "36px", bottom: "84px", left: "36px" }],
    ["up", { top: "84px", right: "36px", bottom: "126px", left: "36px" }],
    ["across", { top: "84px", right: "36px", bottom: "84px", left: "118px" }],
  ])(
    "leaves room for a line before the first card in a tree that reads %s",
    (direction, padding) => {
      show({
        direction,
        levels: [{ id: "five", forward: -42, level: 5, name: null }],
      });
      expect(library().fitViewOptions).toEqual({ maxZoom: 1, padding });
    },
  );

  const ten = { id: "ten", forward: 186, level: 10, name: null };
  // jsdom has no pointer capture.
  beforeEach(() => {
    HTMLElement.prototype.setPointerCapture = vi.fn();
  });

  /** Drags an element, as the browser reports it, and lets it go. */
  const drag = (element: Element, to: { x: number; y: number }) => {
    fireEvent.pointerDown(element, { button: 0, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(element, { clientX: to.x, clientY: to.y });
    fireEvent.pointerUp(element, { clientX: to.x, clientY: to.y });
    fireEvent.click(element);
  };

  // The window's 300,250 is 400,400 on the canvas. A place in a tree that
  // reads up counts from the bottom of a card, 144 further down.
  it.each([
    ["down", 400],
    ["up", -256],
    ["across", 400],
  ] as const)(
    "is dragged by its label in a tree that reads %s, which doesn't open it",
    (direction, wanted) => {
      show({ direction, levels: [ten] });
      const label = screen.getByRole("button", { name: "Level 10, edit" });
      drag(label, { x: 300, y: 250 });
      expect(callbacks.onMoveLevel.mock.calls).toEqual([[ten, wanted]]);
      expect(callbacks.onOpenLevel).not.toHaveBeenCalled();

      drag(label, { x: 1, y: 1 });
      expect(callbacks.onMoveLevel).toHaveBeenCalledTimes(1);
      expect(callbacks.onOpenLevel).toHaveBeenCalledWith(ten);
    },
  );

  it("is moved on and back with the arrow keys along the tree, and says so", () => {
    show({ direction: "up", levels: [ten] });
    const label = screen.getByRole("button", { name: "Level 10, edit" });
    for (const key of ["ArrowUp", "ArrowDown", "ArrowLeft"]) {
      fireEvent.keyDown(label, { key });
    }
    expect(callbacks.onStepLevel.mock.calls).toEqual([
      [ten, 1],
      [ten, -1],
    ]);
    expect(label).toHaveAccessibleDescription(
      "The up and down arrow keys move it.",
    );
  });

  it("is shown to a reader, who can't change it", () => {
    show({ readOnly: true, levels: [{ ...ten, level: null, name: "Iron" }] });
    expect(screen.getByText("Iron")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Iron/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Add level line" })).toBeNull();
    drag(screen.getByTestId("level-line"), { x: 300, y: 250 });
    expect(callbacks.onMoveLevel).not.toHaveBeenCalled();
  });

  it("is added in the middle of what is in view", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Add level line" }));
    // Without a layout, the middle of the view is the window's corner.
    expect(callbacks.onAddLevel).toHaveBeenCalledWith(-100);
  });
});
