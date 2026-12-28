import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useEffect, useState } from "react";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { Dialog, DialogContent, DialogTitle } from "@loreum/ui/dialog";
import { galaxyFixture } from "@/lib/galaxy/test-fixtures";
import type { GalaxySceneProps } from "./scene/galaxy-scene";
import { GalaxyView, type GalaxyViewProps } from "./galaxy-view";
import { installScreen } from "./test-helpers";
import { warmUpGalaxyMap } from "./test-warm-up";

vi.mock("@/lib/galaxy/webgl", () => ({ detectWebGL: () => true }));

// The real scene needs WebGL, which jsdom lacks. The stub counts how often
// the scene is built, since a new one resets the camera.
const scenes = { built: 0 };
vi.mock("./scene/galaxy-scene", () => ({ GalaxyScene: SceneStub }));

function SceneStub(props: GalaxySceneProps) {
  useEffect(() => {
    scenes.built += 1;
  }, []);
  return <div data-testid="galaxy-scene" data-focus={props.focusId ?? ""} />;
}

// jsdom has no 2D canvas, so the legend's icons are stand-ins.
vi.mock("./scene/node-art", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./scene/node-art")>()),
  drawNode: () => ({ toDataURL: () => "data:image/png;base64,aWNvbg==" }),
}));

const props: GalaxyViewProps = {
  payload: galaxyFixture(),
  audience: "wiki",
  entityHref: (entity) => `/worlds/star-wars/entities/${entity.slug}`,
  list: <p>The list</p>,
};

const PHONE_UPRIGHT = { width: 390, height: 844, touch: true };
const PHONE_SIDEWAYS = { width: 844, height: 390, touch: true };
const TABLET_SIDEWAYS = { width: 1180, height: 820, touch: true };
const WITH_SIDEBAR = 924;

// jsdom does no layout, so the tests set every element's width to the map's
// and report the change themselves.
let mapWidth = 0;
const observers = new Set<ResizeObserverStub>();
class ResizeObserverStub {
  targets = new Set<Element>();
  constructor(private callback: ResizeObserverCallback) {
    observers.add(this);
  }
  observe(target: Element) {
    this.targets.add(target);
  }
  unobserve(target: Element) {
    this.targets.delete(target);
  }
  disconnect() {
    observers.delete(this);
  }
  report() {
    this.callback([], this);
  }
}
const mapBox = () => region("Map").parentElement!;
function resizeMap(width: number) {
  mapWidth = width;
  const box = mapBox();
  act(() => {
    for (const observer of observers) {
      if (observer.targets.has(box)) observer.report();
    }
  });
}

beforeAll(warmUpGalaxyMap);

beforeEach(() => {
  scenes.built = 0;
  mapWidth = 0;
  observers.clear();
  vi.stubGlobal("ResizeObserver", ResizeObserverStub);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(
    () => mapWidth,
  );
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: { load: vi.fn(() => Promise.resolve([])) },
  });
  window.localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const region = (name: string) => screen.getByRole("region", { name });
const dock = () => screen.queryByRole("navigation", { name: "Map panels" });
const dockButton = (name: string) =>
  within(dock()!).getByRole("button", { name });
const button = (name: string) => screen.getByRole("button", { name });

async function renderMap(
  size: { width: number; height: number; touch?: boolean },
  {
    url = "/x",
    width = size.width,
    ...more
  }: { url?: string; width?: number } & Partial<GalaxyViewProps> = {},
) {
  const turn = installScreen(size);
  mapWidth = width;
  window.history.replaceState(null, "", url);
  render(<GalaxyView {...props} {...more} />);
  await screen.findByTestId("galaxy-scene");
  return (next: typeof size) => {
    mapWidth = next.width;
    act(() => turn(next));
    resizeMap(next.width);
  };
}

describe("turning a phone", () => {
  it("keeps the scene and the open drawer, with its place in the list and its focus", async () => {
    const turn = await renderMap(PHONE_SIDEWAYS);
    fireEvent.click(dockButton("Browse"));
    const drawer = screen.getByRole("dialog", { name: "Entity browser" });
    const card = within(drawer).getByRole("button", {
      name: /^Luke Skywalker/,
    });
    const scroller = card.closest<HTMLElement>(".overflow-y-auto")!;
    scroller.scrollTop = 120;
    card.focus();

    for (const size of [PHONE_UPRIGHT, PHONE_SIDEWAYS]) {
      turn(size);
      expect(screen.getByRole("dialog", { name: "Entity browser" })).toBe(
        drawer,
      );
      expect(drawer).toContainElement(card);
      expect(card).toBe(document.activeElement);
      expect(scroller.scrollTop).toBe(120);
    }
    expect(scenes.built).toBe(1);
  });

  it("keeps focus in the drawer when its close button moves", async () => {
    const turn = await renderMap(PHONE_SIDEWAYS);
    fireEvent.click(dockButton("Browse"));
    button("Close entity browser").focus();
    turn(PHONE_UPRIGHT);
    expect(screen.getByRole("dialog", { name: "Entity browser" })).toBe(
      document.activeElement,
    );
  });

  it("leaves the search in place while the keyboard shortens an upright phone", async () => {
    const turn = await renderMap(PHONE_UPRIGHT);
    fireEvent.click(dockButton("Browse"));
    const search = screen.getByRole("textbox", { name: "Search entities" });
    search.focus();
    turn({ width: 390, height: 380, touch: true });
    expect(search).toBe(document.activeElement);
    // The upright layout has its dock after the timeline.
    expect(region("Timeline").compareDocumentPosition(dock()!)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });
});

describe("a tablet on its side", () => {
  it("opens with the phone layout beside the sidebar: the legend closed and a linked entity's details open", async () => {
    await renderMap(TABLET_SIDEWAYS, {
      url: "/x?focus=luke",
      width: WITH_SIDEBAR,
    });
    expect(screen.getByRole("dialog", { name: "Details" })).toHaveTextContent(
      "Luke Skywalker",
    );
    fireEvent.click(button("Close details"));
    expect(button("Show legend")).toBeInTheDocument();
  });

  it("opens with the desktop layout and the legend where the map has the whole width", async () => {
    await renderMap(TABLET_SIDEWAYS);
    expect(dock()).toBeNull();
    expect(region("Entity browser")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show legend" })).toBeNull();
  });

  it("changes layout with the sidebar without rebuilding the scene", async () => {
    await renderMap(TABLET_SIDEWAYS);
    resizeMap(WITH_SIDEBAR);
    expect(dock()).toBeInTheDocument();
    resizeMap(1180);
    expect(dock()).toBeNull();
    expect(scenes.built).toBe(1);
  });
});

describe("a tablet beside the sidebar that leaves full screen", () => {
  let shown: Element | null;
  const show = (element: Element | null) => {
    shown = element;
    mapWidth = element ? TABLET_SIDEWAYS.width : WITH_SIDEBAR;
    resizeMap(mapWidth);
    act(() => {
      document.dispatchEvent(new Event("fullscreenchange"));
    });
  };

  beforeEach(() => {
    shown = null;
    for (const [name, descriptor] of Object.entries({
      fullscreenEnabled: { value: true },
      fullscreenElement: { get: () => shown },
      // The browser leaves later than the call, as a real one does.
      exitFullscreen: { value: vi.fn(() => Promise.resolve()) },
    })) {
      Object.defineProperty(document, name, {
        configurable: true,
        ...descriptor,
      });
    }
    Object.defineProperty(HTMLElement.prototype, "requestFullscreen", {
      configurable: true,
      value: vi.fn(() => Promise.resolve()),
    });
  });
  afterEach(() => {
    for (const name of [
      "fullscreenEnabled",
      "fullscreenElement",
      "exitFullscreen",
    ]) {
      Reflect.deleteProperty(document, name);
    }
    Reflect.deleteProperty(HTMLElement.prototype, "requestFullscreen");
  });

  it.each([
    [
      "the Exit full screen button",
      () => fireEvent.click(button("Exit full screen")),
    ],
    ["F", () => fireEvent.keyDown(document.body, { key: "f" })],
    ["Esc, which the browser handles itself", () => {}],
  ])("keeps the phone layout and the scene with %s", async (_, leave) => {
    await renderMap(TABLET_SIDEWAYS, { width: WITH_SIDEBAR });
    fireEvent.click(button("Full screen"));
    show(mapBox());
    expect(dock()).toBeNull();

    leave();
    // The browser still shows the map at the screen's whole width here.
    expect(screen.queryByRole("region", { name: "Entity browser" })).toBeNull();
    show(null);

    expect(dock()).toBeInTheDocument();
    expect(scenes.built).toBe(1);
  });
});

describe("More actions on a short screen", () => {
  it("has Time range where the row is too narrow for it", async () => {
    await renderMap(PHONE_SIDEWAYS, { width: 588 });
    expect(screen.queryByRole("button", { name: "Time range" })).toBeNull();
    fireEvent.click(button("More actions"));
    fireEvent.click(await screen.findByRole("button", { name: "Time range" }));
    expect(screen.getByRole("form", { name: "Time range" })).toBeVisible();
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Time range" })).toBeNull(),
    );
  });

  it("leaves Time range to the row where that has room", async () => {
    await renderMap(PHONE_SIDEWAYS, { toolbar: <button>Family tree</button> });
    expect(
      within(region("Timeline")).getByRole("button", { name: "Time range" }),
    ).toBeInTheDocument();
    fireEvent.click(button("More actions"));
    await screen.findByRole("button", { name: "Family tree" });
    expect(screen.getAllByRole("button", { name: "Time range" })).toHaveLength(
      1,
    );
  });

  it("gives focus to the dialog an action opens, and takes it back when the dialog closes", async () => {
    function Page() {
      const [creating, setCreating] = useState(false);
      return (
        <>
          <GalaxyView
            {...props}
            toolbar={
              <button onClick={() => setCreating(true)}>
                New relationship
              </button>
            }
          />
          <Dialog open={creating} onOpenChange={setCreating}>
            <DialogContent>
              <DialogTitle>New relationship</DialogTitle>
              <input aria-label="Label" />
            </DialogContent>
          </Dialog>
        </>
      );
    }
    installScreen(PHONE_SIDEWAYS);
    mapWidth = PHONE_SIDEWAYS.width;
    window.history.replaceState(null, "", "/x");
    render(<Page />);
    await screen.findByTestId("galaxy-scene");

    button("More actions").focus();
    fireEvent.click(button("More actions"));
    const action = await screen.findByRole("button", {
      name: "New relationship",
    });
    action.focus();
    fireEvent.click(action);

    const dialog = await screen.findByRole("dialog", {
      name: "New relationship",
    });
    await waitFor(() =>
      expect(dialog).toContainElement(document.activeElement as HTMLElement),
    );
    await waitFor(() => expect(action).not.toBeInTheDocument());
    expect(dialog).toContainElement(document.activeElement as HTMLElement);

    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(button("More actions")).toBe(document.activeElement);
  });
});
