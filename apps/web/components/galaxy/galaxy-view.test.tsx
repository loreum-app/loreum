import { act, fireEvent, render, screen, within } from "@testing-library/react";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { GalaxySceneProps } from "./scene/galaxy-scene";
import type { LayoutResponse, Vec3 } from "@/lib/galaxy/layout";
import { galaxyFixture } from "@/lib/galaxy/test-fixtures";
import { GalaxyView, type GalaxyViewProps } from "./galaxy-view";
import { readableText } from "./test-helpers";

const { detectWebGL } = vi.hoisted(() => ({
  detectWebGL: vi.fn(() => true),
}));
vi.mock("@/lib/galaxy/webgl", () => ({ detectWebGL }));

// Counts the scene's mounts and unmounts and keeps the homes it was given,
// since an unmount would destroy the real scene's WebGL context.
const { sceneLife } = vi.hoisted(() => ({
  sceneLife: {
    mounts: 0,
    unmounts: 0,
    homes: [] as Map<string, [number, number, number]>[],
  },
}));

// The real scene needs WebGL, which jsdom lacks. The stub shows the focus and
// lets a test pick an entity or report a lost context, as the scene would.
vi.mock("./scene/galaxy-scene", async () => {
  const { useEffect } = await import("react");
  function SceneLife({ home }: { home: GalaxySceneProps["home"] }) {
    useEffect(() => {
      sceneLife.mounts += 1;
      return () => {
        sceneLife.unmounts += 1;
      };
    }, []);
    useEffect(() => {
      sceneLife.homes.push(home);
    }, [home]);
    return null;
  }
  return { GalaxyScene: StubScene, SceneLife };
  function StubScene(props: GalaxySceneProps) {
    return (
      <div
        data-testid="galaxy-scene"
        data-focus={props.focusId ?? ""}
        data-arrangement={props.arrangement}
        data-face-view-request={props.faceViewRequest}
        data-year={props.year}
        data-match={props.matchIds ? [...props.matchIds].sort().join(" ") : ""}
      >
        <button type="button" onClick={() => props.onPick("anakin")}>
          Pick Anakin
        </button>
        <button type="button" onClick={() => props.onPick("luke")}>
          Pick Luke
        </button>
        <button type="button" onClick={() => props.onContextLost()}>
          Lose the WebGL context
        </button>
        <SceneLife home={props.home} />
      </div>
    );
  }
});

// Counts how often the entity browser's cards work out their active
// relationships, which each card does once per render.
const { activeDegree } = vi.hoisted(() => ({ activeDegree: vi.fn() }));
vi.mock("@/lib/galaxy/model", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/galaxy/model")>();
  activeDegree.mockImplementation(actual.activeDegree);
  return { ...actual, activeDegree };
});

// jsdom has no 2D canvas, so the legend's icons are stand-ins.
vi.mock("./scene/node-art", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./scene/node-art")>()),
  drawNode: () => ({ toDataURL: () => "data:image/png;base64,aWNvbg==" }),
}));

let mobile = false;
let coarsePointer = false;

function installMatchMedia() {
  window.matchMedia = (query: string) =>
    ({
      matches: query.includes("max-width")
        ? mobile
        : query.includes("(pointer: coarse)")
          ? coarsePointer
          : false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }) as unknown as MediaQueryList;
}

const props: GalaxyViewProps = {
  payload: galaxyFixture(),
  audience: "wiki",
  entityHref: (entity) => `/worlds/star-wars/entities/${entity.slug}`,
  list: <p>The list</p>,
};

// The map's interface is a dynamic chunk. Loading it once up front keeps
// the first test's wait from including the cold import.
beforeAll(async () => {
  await import("./galaxy-stage");
});

beforeEach(() => {
  sceneLife.mounts = 0;
  sceneLife.unmounts = 0;
  sceneLife.homes = [];
  mobile = false;
  coarsePointer = false;
  installMatchMedia();
  detectWebGL.mockReturnValue(true);
  // jsdom has no font loading; the theme's fonts count as loaded at once.
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: { load: vi.fn(() => Promise.resolve([])) },
  });
  window.localStorage.clear();
  window.history.replaceState(null, "", "/x");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// The layout worker is the boundary for the scene's homes: each test that
// installs it answers with positions of its own.
class FakeWorker {
  static instances: FakeWorker[] = [];
  onmessage: ((event: MessageEvent<LayoutResponse>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  constructor() {
    FakeWorker.instances.push(this);
  }
  postMessage() {}
  terminate() {}
  reply(positions: [string, Vec3][]) {
    this.onmessage?.(new MessageEvent("message", { data: { positions } }));
  }
}

// Base UI hides the slider thumb until it can measure the track, which jsdom
// never lays out, and a hidden element has no accessible name. The slider is
// found by its label instead.
const storySlider = () => screen.getByLabelText("Story year");
const findStorySlider = () => screen.findByLabelText("Story year");

const LEGEND_ITEMS = [
  "Character",
  "Location",
  "Organization",
  "Item",
  "Focused",
  "Active now",
  "Grey means died or destroyed",
];
const legendItems = (legend: HTMLElement) =>
  within(legend)
    .getAllByRole("listitem")
    .map((item) => item.textContent);

const editing = () => ({
  onAdd: vi.fn(),
  onEdit: vi.fn(),
  onDelete: vi.fn(),
});

const NO_WEBGL_NOTE =
  "The relationship map needs 3D graphics, which this device doesn't support.";
const LOST_MAP_NOTE =
  "The relationship map stopped working, so Loreum shows the list instead.";

describe("GalaxyView", () => {
  it("shows the list with a note when the device can't draw 3D graphics", () => {
    detectWebGL.mockReturnValue(false);
    render(<GalaxyView {...props} />);
    expect(screen.getByText("The list")).toBeInTheDocument();
    expect(screen.getByRole("note")).toHaveTextContent(NO_WEBGL_NOTE);
    expect(screen.queryByTestId("galaxy-scene")).not.toBeInTheDocument();
  });

  it("falls back to the list when the scene reports a lost context", async () => {
    render(<GalaxyView {...props} />);
    await screen.findByTestId("galaxy-scene");
    fireEvent.click(
      screen.getByRole("button", { name: "Lose the WebGL context" }),
    );
    expect(screen.getByText("The list")).toBeInTheDocument();
    expect(screen.getByRole("note")).toHaveTextContent(LOST_MAP_NOTE);
    expect(screen.queryByTestId("galaxy-scene")).not.toBeInTheDocument();
  });

  it("opens on the entity and year named in the address", async () => {
    window.history.replaceState(null, "", "/x?focus=luke&year=-19");
    render(<GalaxyView {...props} />);
    expect(await screen.findByTestId("galaxy-scene")).toHaveAttribute(
      "data-focus",
      "luke",
    );
    expect(storySlider()).toHaveAttribute("aria-valuenow", "-19");
  });

  it("drops a focus the world doesn't have from the address without a new history entry", async () => {
    window.history.replaceState(null, "", "/x?focus=no-such-entity&view=map");
    const entries = window.history.length;
    render(<GalaxyView {...props} />);
    expect(await screen.findByTestId("galaxy-scene")).toHaveAttribute(
      "data-focus",
      "",
    );
    expect(window.location.search).toBe("?year=4");
    expect(window.history.length).toBe(entries);
  });

  it("adds the focus to the address so Back returns to the previous view", async () => {
    render(<GalaxyView {...props} />);
    await screen.findByTestId("galaxy-scene");
    const entriesBefore = window.history.length;
    fireEvent.click(screen.getByRole("button", { name: "Pick Anakin" }));
    expect(window.location.search).toBe("?focus=anakin&year=4");
    expect(window.history.length).toBe(entriesBefore + 1);
  });

  it("returns to the focus the address names when the reader goes back", async () => {
    window.history.replaceState(null, "", "/x?focus=luke&year=-19");
    render(<GalaxyView {...props} />);
    await screen.findByTestId("galaxy-scene");
    fireEvent.click(screen.getByRole("button", { name: "Pick Anakin" }));
    expect(screen.getByTestId("galaxy-scene")).toHaveAttribute(
      "data-focus",
      "anakin",
    );

    // jsdom's history.back() doesn't fire popstate, so the test restores the
    // previous address and fires the event the browser would.
    act(() => {
      window.history.replaceState(null, "", "/x?focus=luke&year=-19");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(screen.getByTestId("galaxy-scene")).toHaveAttribute(
      "data-focus",
      "luke",
    );
    expect(window.location.search).toBe("?focus=luke&year=-19");
  });

  it("writes the year to the address once the slider has rested for 300 ms, without a new history entry", async () => {
    window.history.replaceState(null, "", "/x?year=-19");
    render(<GalaxyView {...props} />);
    const slider = await findStorySlider();
    vi.useFakeTimers();
    const entriesBefore = window.history.length;

    slider.focus();
    fireEvent.keyDown(slider, { key: "ArrowRight" });
    act(() => vi.advanceTimersByTime(299));
    expect(window.location.search).toBe("?year=-19");

    act(() => vi.advanceTimersByTime(1));
    expect(window.location.search).toBe("?year=-18");
    expect(window.history.length).toBe(entriesBefore);
  });

  it("moves the year one step when an arrow key reaches the focused slider", async () => {
    window.history.replaceState(null, "", "/x?year=-19");
    render(<GalaxyView {...props} />);
    const slider = await findStorySlider();

    slider.focus();
    fireEvent.keyDown(slider, { key: "ArrowRight" });
    expect(slider).toHaveAttribute("aria-valuenow", "-18");
  });

  it("leaves the arrow keys to another range slider that has focus", async () => {
    window.history.replaceState(null, "", "/x?year=-19");
    render(
      <GalaxyView
        {...props}
        toolbar={<input type="range" aria-label="Depth" />}
      />,
    );
    const storyYear = await findStorySlider();
    const depth = screen.getByRole("slider", { name: "Depth" });

    depth.focus();
    const arrow = new KeyboardEvent("keydown", {
      key: "ArrowRight",
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      depth.dispatchEvent(arrow);
    });

    expect(storyYear).toHaveAttribute("aria-valuenow", "-19");
    expect(arrow.defaultPrevented).toBe(false);
  });

  it("steps the year with the arrow keys when no control has focus", async () => {
    window.history.replaceState(null, "", "/x?year=-19");
    render(<GalaxyView {...props} />);
    const slider = await findStorySlider();

    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    expect(slider).toHaveAttribute("aria-valuenow", "-18");
  });

  it("hides both panels and the top bar in cinema mode and keeps the timeline", async () => {
    window.history.replaceState(null, "", "/x?focus=luke");
    render(<GalaxyView {...props} />);
    await screen.findByTestId("galaxy-scene");
    expect(
      screen.getByRole("region", { name: "Entity browser" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Details" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Cinema mode" }));

    expect(
      screen.queryByRole("region", { name: "Entity browser" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("region", { name: "Details" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("toolbar", { name: "Map controls" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("region", { name: "Legend" }),
    ).not.toBeInTheDocument();
    expect(storySlider()).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Exit cinema mode" }),
    ).toBeInTheDocument();
  });

  it("shows the legend with the key hints on a desktop until the reader hides it", async () => {
    render(<GalaxyView {...props} />);
    const legend = await screen.findByRole("region", { name: "Legend" });
    expect(legendItems(legend)).toEqual(LEGEND_ITEMS);
    expect(readableText(legend)).toContain(
      "Slash search, Escape clear, Left arrow Right arrow year, and Space play",
    );

    fireEvent.click(screen.getByRole("button", { name: "Legend" }));
    expect(
      screen.queryByRole("region", { name: "Legend" }),
    ).not.toBeInTheDocument();
  });

  it("leaves the key hints out of the legend on a phone", async () => {
    mobile = true;
    render(<GalaxyView {...props} />);
    await screen.findByTestId("galaxy-scene");
    // The legend starts hidden on a phone.
    fireEvent.click(screen.getByRole("button", { name: "Legend" }));
    const legend = await screen.findByRole("region", { name: "Legend" });
    expect(legendItems(legend)).toEqual(LEGEND_ITEMS);
    expect(readableText(legend)).not.toContain("search");
  });

  it("keeps the scene mounted after a save connects a new pair, and moves the entities to the new layout", async () => {
    FakeWorker.instances = [];
    vi.stubGlobal("Worker", FakeWorker);
    const shownPositions: [string, Vec3][] = [
      ["anakin", [1, 2, 3]],
      ["luke", [4, 5, 6]],
      ["leia", [7, 8, 9]],
      ["padme", [10, 11, 12]],
      ["rebels", [13, 14, 15]],
      ["tatooine", [16, 17, 18]],
    ];
    const { rerender } = render(<GalaxyView {...props} />);
    await vi.waitFor(() => expect(FakeWorker.instances).toHaveLength(1));
    act(() => FakeWorker.instances[0]!.reply(shownPositions));
    await screen.findByTestId("galaxy-scene");

    const payload = galaxyFixture();
    rerender(
      <GalaxyView
        {...props}
        payload={{
          ...payload,
          relationships: [
            ...payload.relationships,
            {
              ...payload.relationships[0]!,
              id: "r8",
              sourceEntityId: "padme",
              targetEntityId: "tatooine",
            },
          ],
        }}
      />,
    );
    expect(FakeWorker.instances).toHaveLength(2);
    expect(screen.getByTestId("galaxy-scene")).toBeInTheDocument();

    const relaidPositions: [string, Vec3][] = [
      ["anakin", [1, 2, 3]],
      ["luke", [4, 5, 6]],
      ["leia", [7, 8, 9]],
      ["padme", [10, 11, 12]],
      ["rebels", [13, 14, 15]],
      ["tatooine", [12, 13, 14]],
    ];
    act(() => FakeWorker.instances[1]!.reply(relaidPositions));

    expect(sceneLife).toEqual({
      mounts: 1,
      unmounts: 0,
      homes: [
        new Map(shownPositions),
        // While the new pair is laid out, the scene keeps the shown positions.
        new Map(shownPositions),
        new Map(relaidPositions),
      ],
    });
  });

  it("clears the focus when the focused entity disappears from a new payload", async () => {
    window.history.replaceState(null, "", "/x?focus=luke");
    const { rerender } = render(<GalaxyView {...props} />);
    expect(await screen.findByTestId("galaxy-scene")).toHaveAttribute(
      "data-focus",
      "luke",
    );

    const payload = galaxyFixture();
    rerender(
      <GalaxyView
        {...props}
        payload={{
          ...payload,
          entities: payload.entities.filter((entity) => entity.id !== "luke"),
          relationships: payload.relationships.filter(
            (rel) =>
              rel.sourceEntityId !== "luke" && rel.targetEntityId !== "luke",
          ),
        }}
      />,
    );

    expect(await screen.findByTestId("galaxy-scene")).toHaveAttribute(
      "data-focus",
      "",
    );
  });

  it("shows the arrangement choice only while an entity is focused, and enables Face view only for the disc", async () => {
    render(<GalaxyView {...props} />);
    await screen.findByTestId("galaxy-scene");
    expect(
      screen.queryByRole("group", { name: "Arrangement" }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Pick Anakin" }));
    expect(screen.getByRole("button", { name: "Face view" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Disc" }));
    expect(screen.getByTestId("galaxy-scene")).toHaveAttribute(
      "data-arrangement",
      "disc",
    );
    expect(screen.getByRole("button", { name: "Disc" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    fireEvent.click(screen.getByRole("button", { name: "Face view" }));
    expect(screen.getByTestId("galaxy-scene")).toHaveAttribute(
      "data-face-view-request",
      "1",
    );
  });

  it("writes the disc arrangement to the address and removes it for the sphere", async () => {
    window.history.replaceState(null, "", "/x?focus=luke&year=-19");
    render(<GalaxyView {...props} />);
    await screen.findByTestId("galaxy-scene");
    vi.useFakeTimers();

    fireEvent.click(screen.getByRole("button", { name: "Disc" }));
    act(() => vi.advanceTimersByTime(300));
    expect(window.location.search).toBe("?focus=luke&year=-19&arr=disc");

    fireEvent.click(screen.getByRole("button", { name: "Sphere" }));
    act(() => vi.advanceTimersByTime(300));
    expect(window.location.search).toBe("?focus=luke&year=-19");
  });

  it("opens on the disc arrangement the address names", async () => {
    window.history.replaceState(null, "", "/x?focus=luke&arr=disc");
    render(<GalaxyView {...props} />);
    expect(await screen.findByTestId("galaxy-scene")).toHaveAttribute(
      "data-arrangement",
      "disc",
    );
    expect(screen.getByRole("button", { name: "Face view" })).toBeEnabled();
  });

  it("focuses the entity browser's search on / and marks the key handled", async () => {
    render(<GalaxyView {...props} />);
    await screen.findByTestId("galaxy-scene");

    const slash = new KeyboardEvent("keydown", {
      key: "/",
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      document.body.dispatchEvent(slash);
    });

    expect(screen.getByRole("textbox", { name: "Search entities" })).toBe(
      document.activeElement,
    );
    expect(slash.defaultPrevented).toBe(true);
  });

  it("lets the search field clear itself on Escape before the map clears the focus", async () => {
    window.history.replaceState(null, "", "/x?focus=luke");
    render(<GalaxyView {...props} />);
    await screen.findByTestId("galaxy-scene");
    const search = screen.getByRole("textbox", { name: "Search entities" });
    search.focus();
    fireEvent.change(search, { target: { value: "sky" } });

    fireEvent.keyDown(search, { key: "Escape" });
    expect(search).toHaveValue("");
    expect(screen.getByTestId("galaxy-scene")).toHaveAttribute(
      "data-focus",
      "luke",
    );

    fireEvent.keyDown(search, { key: "Escape" });
    expect(screen.getByTestId("galaxy-scene")).toHaveAttribute(
      "data-focus",
      "",
    );
  });

  it("asks the page to create a relationship after a connection target is picked", async () => {
    const onAdd = vi.fn();
    window.history.replaceState(null, "", "/x?focus=luke");
    render(
      <GalaxyView
        {...props}
        audience="workspace"
        editing={{ onAdd, onEdit: vi.fn(), onDelete: vi.fn() }}
      />,
    );
    await screen.findByTestId("galaxy-scene");

    fireEvent.keyDown(document.body, { key: "c" });
    fireEvent.click(screen.getByRole("button", { name: "Pick Anakin" }));

    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onAdd).toHaveBeenCalledWith("luke", "anakin");
    expect(screen.getByTestId("galaxy-scene")).toHaveAttribute(
      "data-focus",
      "luke",
    );
  });

  it("shows connect mode in the top bar with a Cancel button that ends it", async () => {
    window.history.replaceState(null, "", "/x?focus=luke");
    render(<GalaxyView {...props} audience="workspace" editing={editing()} />);
    await screen.findByTestId("galaxy-scene");

    fireEvent.click(screen.getByRole("button", { name: "Connect" }));

    const controls = screen.getByRole("toolbar", { name: "Map controls" });
    expect(within(controls).getByRole("status")).toHaveTextContent(
      "Pick an entity to connect to Luke Skywalker, or press Esc",
    );
    fireEvent.click(within(controls).getByRole("button", { name: "Cancel" }));
    expect(within(controls).queryByRole("status")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Connect" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("tells a touch screen reader to tap Cancel, since it has no Esc key", async () => {
    coarsePointer = true;
    window.history.replaceState(null, "", "/x?focus=luke");
    render(<GalaxyView {...props} audience="workspace" editing={editing()} />);
    await screen.findByTestId("galaxy-scene");

    fireEvent.click(screen.getByRole("button", { name: "Connect" }));

    expect(
      within(screen.getByRole("toolbar", { name: "Map controls" })).getByRole(
        "status",
      ),
    ).toHaveTextContent(
      "Pick an entity to connect to Luke Skywalker, or tap Cancel",
    );
  });

  it("ends connect mode when cinema mode starts", async () => {
    const onAdd = vi.fn();
    window.history.replaceState(null, "", "/x?focus=luke");
    render(
      <GalaxyView
        {...props}
        audience="workspace"
        editing={{ ...editing(), onAdd }}
      />,
    );
    await screen.findByTestId("galaxy-scene");
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));

    fireEvent.click(screen.getByRole("button", { name: "Cinema mode" }));
    fireEvent.click(screen.getByRole("button", { name: "Pick Anakin" }));
    fireEvent.click(screen.getByRole("button", { name: "Exit cinema mode" }));

    expect(onAdd).not.toHaveBeenCalled();
    expect(screen.getByTestId("galaxy-scene")).toHaveAttribute(
      "data-focus",
      "anakin",
    );
    expect(
      within(screen.getByRole("toolbar", { name: "Map controls" })).queryByRole(
        "status",
      ),
    ).not.toBeInTheDocument();
  });

  it("takes a card clicked in the entity browser as the connection target", async () => {
    const onAdd = vi.fn();
    window.history.replaceState(null, "", "/x?focus=luke");
    render(
      <GalaxyView
        {...props}
        audience="workspace"
        editing={{ onAdd, onEdit: vi.fn(), onDelete: vi.fn() }}
      />,
    );
    await screen.findByTestId("galaxy-scene");

    fireEvent.keyDown(document.body, { key: "c" });
    fireEvent.click(
      screen.getByRole("button", { name: /^Rebel Alliance Organization/ }),
    );

    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onAdd).toHaveBeenCalledWith("luke", "rebels");
  });

  it("focuses an entity when its card in the entity browser is clicked", async () => {
    render(<GalaxyView {...props} />);
    await screen.findByTestId("galaxy-scene");

    fireEvent.click(
      screen.getByRole("button", { name: /^Leia Organa Character/ }),
    );

    expect(screen.getByTestId("galaxy-scene")).toHaveAttribute(
      "data-focus",
      "leia",
    );
  });
  it("shows the world overview in the details panel until an entity is focused", async () => {
    render(<GalaxyView {...props} />);
    await screen.findByTestId("galaxy-scene");
    const details = screen.getByRole("region", { name: "Details" });
    expect(
      within(details).getByRole("heading", { level: 2 }),
    ).toHaveTextContent("Star Wars");

    fireEvent.click(screen.getByRole("button", { name: "Pick Luke" }));
    expect(
      within(details).getByRole("heading", { level: 2 }),
    ).toHaveTextContent("Luke Skywalker");
  });

  it("focuses the map on a connection clicked in the details", async () => {
    window.history.replaceState(null, "", "/x?focus=luke&year=0");
    render(<GalaxyView {...props} />);
    await screen.findByTestId("galaxy-scene");

    fireEvent.click(
      screen.getByRole("button", {
        name: "Leia Organa · from Birth of the twins",
      }),
    );

    expect(screen.getByTestId("galaxy-scene")).toHaveAttribute(
      "data-focus",
      "leia",
    );
    expect(
      within(
        screen.getByRole("navigation", { name: "Focus history" }),
      ).getByRole("button", { name: "Luke Skywalker" }),
    ).toBeInTheDocument();
  });

  it("redraws the entity browser's cards only when the playing year reaches a new slider step", async () => {
    // The fixture's range is 46 BBY to 4 ABY: the small step is 1 year, and
    // play covers the 50 years in 20 seconds, 2.5 years a second.
    window.history.replaceState(null, "", "/x?year=-46");
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((frame) => {
      frames.push(frame);
      return frames.length;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
    const runFrame = (ms: number) =>
      act(() => {
        for (const frame of frames.splice(0)) frame(ms);
      });
    render(<GalaxyView {...props} />);
    const scene = await screen.findByTestId("galaxy-scene");
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    runFrame(0);
    activeDegree.mockClear();

    // 0.16 seconds is 0.4 years: the scene moves, and the year stays nearest 46 BBY.
    for (const ms of [40, 80, 120, 160]) runFrame(ms);
    expect(Number(scene.dataset.year)).toBeCloseTo(-45.6, 6);
    expect(activeDegree).not.toHaveBeenCalled();

    // 0.26 seconds is 0.65 years, nearest 45 BBY: each of the six cards redraws once.
    runFrame(260);
    expect(Number(scene.dataset.year)).toBeCloseTo(-45.35, 6);
    expect(activeDegree).toHaveBeenCalledTimes(6);
  });

  it("keeps the entity browser and the scene in agreement on who is connected after a pause between slider steps", async () => {
    // Padmé's only relationship, the marriage, ends at 19 BBY. At 18.6 BBY,
    // between the 19 and 18 BBY steps, both sides read the nearest step.
    window.history.replaceState(null, "", "/x?year=-19");
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((frame) => {
      frames.push(frame);
      return frames.length;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
    const runFrame = (ms: number) =>
      act(() => {
        for (const frame of frames.splice(0)) frame(ms);
      });
    render(<GalaxyView {...props} />);
    const scene = await screen.findByTestId("galaxy-scene");
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    // Play covers 2.5 years a second, and a frame advances at most 0.1 s.
    for (const ms of [0, 100, 160]) runFrame(ms);
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    expect(Number(scene.dataset.year)).toBeCloseTo(-18.6, 6);

    fireEvent.click(screen.getByRole("switch", { name: "Connected now" }));

    const names = new Map(
      props.payload.entities.map((entity) => [entity.id, entity.name]),
    );
    const sceneMatches = (scene.dataset.match ?? "")
      .split(" ")
      .map((id) => names.get(id))
      .sort();
    const browserCards = [
      ...screen
        .getByRole("list", { name: "Entities" })
        .querySelectorAll("[data-entity-card]"),
    ]
      .map(
        (card) =>
          props.payload.entities.find((entity) =>
            readableText(card).startsWith(entity.name),
          )?.name,
      )
      .sort();
    expect({ sceneMatches, browserCards }).toEqual({
      sceneMatches: [
        "Anakin Skywalker",
        "Leia Organa",
        "Luke Skywalker",
        "Padmé Amidala",
        "Tatooine",
      ],
      browserCards: [
        "Anakin Skywalker",
        "Leia Organa",
        "Luke Skywalker",
        "Padmé Amidala",
        "Tatooine",
      ],
    });
  });
});
