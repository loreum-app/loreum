import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useState } from "react";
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
import { galaxyFixture } from "@/lib/galaxy/test-fixtures";
import { GalaxyView, type GalaxyViewProps } from "./galaxy-view";
import { mediaFor } from "./test-helpers";
import { warmUpGalaxyMap } from "./test-warm-up";

vi.mock("@/lib/galaxy/webgl", () => ({ detectWebGL: () => true }));

// The real scene needs WebGL, which jsdom lacks. The stub shows the focus,
// lets a test pick an entity, and measures the free area the camera frames,
// as the camera rig does after the panels have rendered.
vi.mock("./scene/galaxy-scene", () => ({ GalaxyScene: SceneStub }));

function SceneStub(props: GalaxySceneProps) {
  const [freeArea, setFreeArea] = useState("");
  return (
    <div data-testid="galaxy-scene" data-focus={props.focusId ?? ""}>
      <button type="button" onClick={() => props.onPick("luke")}>
        Pick Luke
      </button>
      <button type="button" onClick={() => props.onPick(null)}>
        Pick empty space
      </button>
      <button
        type="button"
        onClick={() => setFreeArea(JSON.stringify(props.freeRect()))}
      >
        Measure the free area
      </button>
      <output aria-label="Free area">{freeArea}</output>
    </div>
  );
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

/** A touch screen of this size, for the media queries the map asks. */
function setScreen(width: number, height: number) {
  window.matchMedia = mediaFor({ width, height, touch: true });
}

// The first map in a worker pays one-time loading costs; see warmUpGalaxyMap.
beforeAll(warmUpGalaxyMap);

beforeEach(() => {
  setScreen(390, 844);
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: { load: vi.fn(() => Promise.resolve([])) },
  });
  window.localStorage.clear();
  window.history.replaceState(null, "", "/x");
});

afterEach(() => {
  vi.restoreAllMocks();
});

const region = (name: string) => screen.getByRole("region", { name });
const dock = () => screen.getByRole("navigation", { name: "Map panels" });
const dockButton = (name: string) =>
  within(dock()).getByRole("button", { name });
const dockButtons = () =>
  within(dock())
    .getAllByRole("button")
    .map((button) => button.getAttribute("aria-label") ?? button.textContent);
const drawer = (name: string) => screen.getByRole("dialog", { name });
const scene = () => screen.getByTestId("galaxy-scene");

async function renderPhone(url = "/x") {
  window.history.replaceState(null, "", url);
  render(<GalaxyView {...props} />);
  await screen.findByTestId("galaxy-scene");
}

describe("GalaxyView on a phone", () => {
  it("puts the timeline at the top and Browse and Details in the bottom dock", async () => {
    await renderPhone();
    expect(region("Timeline").compareDocumentPosition(region("Map"))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(dockButtons()).toEqual(["Browse", "Details"]);
  });

  it("leaves Browse out of the top bar, since the dock has it", async () => {
    await renderPhone();
    const topBar = screen.getByRole("toolbar", { name: "Map controls" });
    expect(
      within(topBar)
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label")),
    ).toEqual(["Reset view", "Full screen"]);
  });

  it("keeps dock buttons at least 44 px", async () => {
    // jsdom does no layout, so the class contract stands in for a
    // measurement: min-h-11 and min-w-11 are 44 px.
    await renderPhone();
    for (const name of ["Browse", "Details"]) {
      expect(dockButton(name).className.split(" ")).toEqual(
        expect.arrayContaining(["min-h-11", "min-w-11"]),
      );
    }
  });

  it("enables Details only while an entity is focused", async () => {
    await renderPhone();
    expect(dockButton("Details")).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Pick Luke" }));
    expect(dockButton("Details")).toBeEnabled();
  });

  it("opens the details drawer part way when an entity is focused", async () => {
    await renderPhone();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Pick Luke" }));

    const details = drawer("Details");
    expect(details).toHaveTextContent("Luke Skywalker");
    expect(details).not.toHaveAttribute("data-expanded");
    expect(dockButton("Details")).toHaveAttribute("aria-pressed", "true");
    expect(dockButton("Browse")).toHaveAttribute("aria-pressed", "false");
  });

  it("opens the browse drawer at full height from the dock and closes it on a second press", async () => {
    await renderPhone();
    fireEvent.click(dockButton("Browse"));
    expect(drawer("Entity browser")).toHaveAttribute("data-expanded");
    expect(dockButton("Browse")).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(dockButton("Browse"));
    expect(dockButton("Browse")).toHaveAttribute("aria-pressed", "false");
  });

  it("lowers the browse drawer when locate is used, to show the entity", async () => {
    await renderPhone();
    fireEvent.click(dockButton("Browse"));
    const browser = drawer("Entity browser");
    expect(browser).toHaveAttribute("data-expanded");

    fireEvent.click(
      within(browser).getByRole("button", { name: "Locate Luke Skywalker" }),
    );

    expect(drawer("Entity browser")).not.toHaveAttribute("data-expanded");
    expect(scene()).toHaveAttribute("data-focus", "");
  });

  it("closes the drawer from its close button", async () => {
    await renderPhone();
    fireEvent.click(dockButton("Browse"));
    fireEvent.click(
      within(drawer("Entity browser")).getByRole("button", {
        name: "Close entity browser",
      }),
    );
    expect(dockButton("Browse")).toHaveAttribute("aria-pressed", "false");
  });

  it("opens the browse drawer and focuses its search on /", async () => {
    await renderPhone();
    const slash = new KeyboardEvent("keydown", {
      key: "/",
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      document.body.dispatchEvent(slash);
    });

    const search = await within(drawer("Entity browser")).findByRole(
      "textbox",
      { name: "Search entities" },
    );
    expect(search).toBe(document.activeElement);
    expect(drawer("Entity browser")).toHaveAttribute("data-expanded");
    expect(slash.defaultPrevented).toBe(true);
  });

  it("lets the drawer's search clear itself on Escape before the map clears the focus, and keeps the drawer open", async () => {
    await renderPhone("/x?focus=luke");
    fireEvent.click(dockButton("Browse"));
    const search = within(drawer("Entity browser")).getByRole("textbox", {
      name: "Search entities",
    });
    search.focus();
    fireEvent.change(search, { target: { value: "sky" } });

    fireEvent.keyDown(search, { key: "Escape" });
    expect(search).toHaveValue("");
    expect(scene()).toHaveAttribute("data-focus", "luke");
    expect(dockButton("Browse")).toHaveAttribute("aria-pressed", "true");

    fireEvent.keyDown(search, { key: "Escape" });
    expect(scene()).toHaveAttribute("data-focus", "");
    expect(dockButton("Browse")).toHaveAttribute("aria-pressed", "true");
  });

  it("steps the year with an arrow key pressed inside the drawer", async () => {
    await renderPhone("/x?year=-19");
    fireEvent.click(dockButton("Browse"));
    const heading = within(drawer("Entity browser")).getByText(
      "Entity browser",
    );
    fireEvent.keyDown(heading, { key: "ArrowRight" });
    expect(screen.getByLabelText("Story year")).toHaveAttribute(
      "aria-valuenow",
      "-18",
    );
  });

  it("ignores / in full screen, so a later Escape opens no drawer", async () => {
    await renderPhone();
    fireEvent.click(screen.getByRole("button", { name: "Full screen" }));
    const slash = new KeyboardEvent("keydown", {
      key: "/",
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      document.body.dispatchEvent(slash);
    });
    expect(slash.defaultPrevented).toBe(false);

    fireEvent.keyDown(document.body, { key: "Escape" });

    expect(
      screen.queryByRole("button", { name: "Exit full screen" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(document.activeElement).toBe(document.body);
  });

  it("shows the details from their top after the browser was scrolled", async () => {
    await renderPhone();
    fireEvent.click(dockButton("Browse"));
    const card = within(drawer("Entity browser")).getByRole("button", {
      name: /^Luke Skywalker/,
    });
    const scroller = card.closest<HTMLElement>(".overflow-y-auto")!;
    scroller.scrollTop = 120;
    fireEvent.click(card);
    expect(drawer("Details").querySelector(".overflow-y-auto")!.scrollTop).toBe(
      0,
    );
  });

  it("moves focus into the drawer when the dock opens it", async () => {
    await renderPhone();
    dockButton("Browse").focus();
    fireEvent.click(dockButton("Browse"));
    await waitFor(() =>
      expect(drawer("Entity browser")).toBe(document.activeElement),
    );
  });

  it("returns focus to the dock button when the drawer closes with focus inside it", async () => {
    await renderPhone();
    fireEvent.click(dockButton("Browse"));
    const close = within(drawer("Entity browser")).getByRole("button", {
      name: "Close entity browser",
    });
    close.focus();
    fireEvent.click(close);
    await waitFor(() =>
      expect(dockButton("Browse")).toBe(document.activeElement),
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("returns focus to Browse when Escape in the details clears the focus and closes the drawer", async () => {
    await renderPhone("/x?focus=luke");
    const details = drawer("Details");
    details.focus();
    fireEvent.keyDown(details, { key: "Escape" });
    await waitFor(() =>
      expect(dockButton("Browse")).toBe(document.activeElement),
    );
    expect(scene()).toHaveAttribute("data-focus", "");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(dockButton("Details")).toBeDisabled();
  });

  it("leaves focus on the map when a tap there closes the drawer", async () => {
    await renderPhone();
    fireEvent.click(dockButton("Browse"));
    const emptySpace = screen.getByRole("button", { name: "Pick empty space" });
    emptySpace.focus();
    fireEvent.click(emptySpace);
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(emptySpace).toBe(document.activeElement);
  });

  it("keeps focus in the drawer when a card's focus swaps it to the details", async () => {
    await renderPhone();
    fireEvent.click(dockButton("Browse"));
    const card = within(drawer("Entity browser")).getByRole("button", {
      name: /^Luke Skywalker/,
    });
    card.focus();
    fireEvent.click(card);
    expect(drawer("Details")).toBe(document.activeElement);
  });

  it("opens the legend from its corner button and collapses it back with its X", async () => {
    await renderPhone();
    // The legend starts collapsed on a phone.
    fireEvent.click(screen.getByRole("button", { name: "Show legend" }));
    const legend = await screen.findByRole("region", { name: "Legend" });
    expect(
      screen.queryByRole("button", { name: "Show legend" }),
    ).not.toBeInTheDocument();

    fireEvent.click(
      within(legend).getByRole("button", { name: "Hide legend" }),
    );
    expect(
      screen.queryByRole("region", { name: "Legend" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Show legend" }),
    ).toBeInTheDocument();
  });

  it("keeps zoom and the arrangement over the map, out of the top bar, and gives their place to an open drawer", async () => {
    window.history.replaceState(null, "", "/x?focus=luke");
    render(<GalaxyView {...props} />);
    await screen.findByTestId("galaxy-scene");
    expect(
      screen.queryByRole("button", { name: "Zoom in" }),
    ).not.toBeInTheDocument();

    fireEvent.click(
      within(drawer("Details")).getByRole("button", { name: "Close details" }),
    );
    expect(screen.getByRole("button", { name: "Zoom in" })).toBeInTheDocument();
    expect(
      screen.getByRole("group", { name: "Arrangement" }),
    ).toBeInTheDocument();
    const bar = screen.getByRole("toolbar", { name: "Map controls" });
    expect(
      within(bar)
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label")),
    ).toEqual(["Reset view", "Full screen"]);
  });

  it("hides the legend while a drawer is open and shows it again once the drawer closes", async () => {
    await renderPhone();
    fireEvent.click(screen.getByRole("button", { name: "Show legend" }));
    expect(
      await screen.findByRole("region", { name: "Legend" }),
    ).toBeInTheDocument();

    fireEvent.click(dockButton("Browse"));
    expect(
      screen.queryByRole("region", { name: "Legend" }),
    ).not.toBeInTheDocument();

    fireEvent.click(dockButton("Browse"));
    expect(
      await screen.findByRole("region", { name: "Legend" }),
    ).toBeInTheDocument();
  });

  it("shows connect mode in the top bar after the details drawer closes, and ends it from Cancel", async () => {
    window.history.replaceState(null, "", "/x?focus=luke");
    render(
      <GalaxyView
        {...props}
        audience="workspace"
        editing={{ onAdd: vi.fn(), onEdit: vi.fn(), onDelete: vi.fn() }}
      />,
    );
    await screen.findByTestId("galaxy-scene");
    fireEvent.click(
      within(drawer("Details")).getByRole("button", { name: "Connect" }),
    );
    fireEvent.click(
      within(drawer("Details")).getByRole("button", { name: "Close details" }),
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    const controls = screen.getByRole("toolbar", { name: "Map controls" });
    expect(within(controls).getByRole("status")).toHaveTextContent(
      "Pick an entity to connect to Luke Skywalker, or tap Cancel",
    );
    fireEvent.click(within(controls).getByRole("button", { name: "Cancel" }));

    expect(within(controls).queryByRole("status")).not.toBeInTheDocument();
    fireEvent.click(dockButton("Details"));
    expect(
      within(drawer("Details")).getByRole("button", { name: "Connect" }),
    ).toHaveAttribute("aria-pressed", "false");
  });

  it("frames the map above the drawer's resting height", async () => {
    // A 390 by 844 phone: the top bar and timeline end at 140 px, the dock
    // starts at 780 px, and the drawers rest in the 640 px between them.
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        if (this.dataset.galaxyPanel === "top") {
          return new DOMRect(0, 90, 390, 50);
        }
        if (this.dataset.galaxyPanel === "bottom") {
          return new DOMRect(0, 780, 390, 64);
        }
        if (this.dataset.galaxyPanel === "drawer") {
          return new DOMRect(0, 140, 390, 640);
        }
        return new DOMRect(0, 0, 390, 844);
      },
    );
    await renderPhone("/x?focus=luke");
    const freeArea = () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Measure the free area" }),
      );
      return JSON.parse(
        screen.getByRole("status", { name: "Free area" }).textContent,
      );
    };

    // Part way, the drawer rests at 45% of 640 px, 288 px, so its top is at 492 px.
    expect(freeArea()).toEqual({ left: 0, top: 140, right: 390, bottom: 492 });

    fireEvent.click(dockButton("Details"));
    expect(freeArea()).toEqual({ left: 0, top: 140, right: 390, bottom: 780 });

    fireEvent.click(dockButton("Browse"));
    expect(freeArea()).toEqual({ left: 0, top: 140, right: 390, bottom: 140 });
  });
});

describe("GalaxyView on a short screen", () => {
  // 740 by 360, a phone on its side.
  beforeEach(() => setScreen(740, 360));

  it("puts Browse, Details, the timeline, and the remaining controls in one row above the map", async () => {
    await renderPhone();
    const row = dock().parentElement!;
    expect(row).toContainElement(region("Timeline"));
    expect(row).toContainElement(
      screen.getByRole("toolbar", { name: "Map controls" }),
    );
    expect(dockButtons()).toEqual(["Browse", "Details"]);
    expect(row.compareDocumentPosition(region("Map"))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it("keeps the page's actions behind More actions, and closes them once one is used", async () => {
    render(
      <GalaxyView {...props} toolbar={<button>New relationship</button>} />,
    );
    await screen.findByTestId("galaxy-scene");
    expect(screen.queryByText("New relationship")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(await screen.findByText("New relationship"));
    await waitFor(() =>
      expect(screen.queryByText("New relationship")).not.toBeInTheDocument(),
    );
  });

  it("frames the map beside the open drawer and below the row", async () => {
    await renderPhone("/x?focus=luke");
    expect(drawer("Details")).toHaveTextContent("Luke Skywalker");
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        switch (this.dataset.galaxyPanel) {
          case "top":
            return new DOMRect(0, 0, 740, 52);
          case "right":
            return new DOMRect(420, 52, 320, 308);
          default:
            return new DOMRect(0, 0, 740, 360);
        }
      },
    );
    const measured = () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Measure the free area" }),
      );
      return JSON.parse(screen.getByLabelText("Free area").textContent!);
    };
    expect(measured()).toEqual({ left: 0, top: 52, right: 420, bottom: 360 });
    fireEvent.click(dockButton("Details"));
    expect(measured()).toEqual({ left: 0, top: 52, right: 740, bottom: 360 });
  });

  it("says over the map what connect mode waits for", async () => {
    window.history.replaceState(null, "", "/x?focus=luke");
    render(
      <GalaxyView
        {...props}
        audience="workspace"
        editing={{ onAdd: vi.fn(), onEdit: vi.fn(), onDelete: vi.fn() }}
      />,
    );
    await screen.findByTestId("galaxy-scene");
    fireEvent.click(
      within(drawer("Details")).getByRole("button", { name: "Connect" }),
    );
    const notice = screen.getByText(
      "Pick an entity to connect to Luke Skywalker, or tap Cancel",
    );
    fireEvent.click(
      within(notice.parentElement!).getByRole("button", { name: "Cancel" }),
    );
    expect(notice).not.toBeInTheDocument();
  });
});
