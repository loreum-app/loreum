import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MapRegion, MapView, TimelineEvent } from "@loreum/types";
import { UnsavedChangesDialog } from "@/components/unsaved-changes-dialog";
import {
  ALDERMARK_CORNERS,
  atEvent,
  onDate,
  REACH_CORNERS,
  region,
  shape,
} from "@/lib/maps/region-fixtures";
import { mapFixture } from "@/lib/maps/test-fixtures";
import { MapViewer, type MapEditing } from "./map-viewer";
import { clickMap, editingHandlers, layOutMap } from "./test-helpers";

beforeEach(layOutMap);
afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

const yavin = {
  id: "e-yavin",
  name: "Battle of Yavin",
  date: "0 ABY",
  dateValue: 0,
  endDate: null,
  endDateValue: null,
} as TimelineEvent;

/** Two regions that share a side; the image is 800 x 400 on screen. */
function kingdoms(
  aldermark: Partial<MapRegion> = {},
  reach: Partial<MapRegion> = {},
): MapView {
  const view = mapFixture();
  view.regions = [
    region("aldermark", "Aldermark", [shape("a1", ALDERMARK_CORNERS)], {
      entity: {
        id: "house",
        name: "House Alder",
        slug: "house-alder",
        type: "ORGANIZATION",
      },
      ...aldermark,
    }),
    region("reach", "The Reach", [shape("r1", REACH_CORNERS)], reach),
  ];
  return view;
}

function editingRegions(): MapEditing {
  const editing = editingHandlers();
  editing.regions.events = [yavin];
  return editing;
}

const renderMap = (view: MapView, editing?: MapEditing) =>
  render(mapWith(view, editing));

function mapWith(view: MapView, editing?: MapEditing) {
  return (
    <>
      <MapViewer
        view={view}
        entityHref={(slug) => `/e/${slug}`}
        mapHref={(slug) => `/m/${slug}`}
        editing={editing}
      />
      <UnsavedChangesDialog />
    </>
  );
}

const areaOf = (name: string) =>
  screen.getByRole("button", { name: `Region ${name}` });
const drawnCorners = (name: string) => areaOf(name).getAttribute("points");
const select = (name: string) =>
  fireEvent.keyDown(areaOf(name), { key: "Enter" });
const panel = () => within(screen.getByRole("region", { name: "Region" }));
const corner = (index: number) =>
  document.querySelector(`[data-region-corner="${index}"]`)!;

function dragCorner(
  index: number,
  from: [number, number],
  to: [number, number],
  altKey = false,
) {
  fireEvent.pointerDown(corner(index), {
    button: 0,
    pointerId: 1,
    clientX: from[0],
    clientY: from[1],
  });
  const frame = screen.getByTestId("map-frame");
  const at = { pointerId: 1, clientX: to[0], clientY: to[1], altKey };
  fireEvent.pointerMove(frame, at);
  fireEvent.pointerUp(frame, at);
}

const setTime = (steps: number) => {
  const forward = screen.getByRole("button", { name: "Step forward" });
  for (let step = 0; step < steps; step++) fireEvent.click(forward);
};
/** Steps of 0.5 from 19 BBY: the Battle of Yavin at 0 ABY. */
const YAVIN = 38;

describe("regions for a reader", () => {
  it("shows a clicked region's name and a link to its record, with nothing to edit", () => {
    renderMap(kingdoms());

    const target = areaOf("Aldermark");
    fireEvent.pointerDown(target, {
      button: 0,
      pointerId: 1,
      clientX: 100,
      clientY: 100,
    });
    fireEvent.pointerUp(screen.getByTestId("map-frame"), {
      pointerId: 1,
      clientX: 100,
      clientY: 100,
    });

    const details = within(screen.getByRole("region", { name: "Aldermark" }));
    expect(
      details.getByRole("link", { name: "House Alder" }).getAttribute("href"),
    ).toBe("/e/house-alder");
    expect(details.queryByRole("textbox")).toBeNull();
    expect(corner(0)).toBeNull();
  });

  it("pans the map when a drag starts on a region, and selects nothing", () => {
    renderMap(kingdoms());

    fireEvent.pointerDown(areaOf("Aldermark"), {
      button: 0,
      pointerId: 1,
      clientX: 100,
      clientY: 100,
    });
    const frame = screen.getByTestId("map-frame");
    fireEvent.pointerMove(frame, { pointerId: 1, clientX: 150, clientY: 120 });
    fireEvent.pointerUp(frame, { pointerId: 1, clientX: 150, clientY: 120 });

    expect(screen.queryByRole("region", { name: "Aldermark" })).toBeNull();
  });

  it("draws the last shape to start by the slider's time, and none while it is off the map", () => {
    const smaller = ALDERMARK_CORNERS.slice(0, 3);
    renderMap(
      kingdoms({
        shapes: [
          shape("a1", ALDERMARK_CORNERS),
          shape("a2", smaller, atEvent("e-yavin", "Battle of Yavin"), 0),
          shape("a3", [], onDate(2), 2),
        ],
      }),
    );
    expect(drawnCorners("Aldermark")).toBe("200,200 600,200 600,600 200,600");

    setTime(YAVIN);
    expect(drawnCorners("Aldermark")).toBe("200,200 600,200 600,600");

    setTime(4);
    expect(
      screen.queryByRole("button", { name: "Region Aldermark" }),
    ).toBeNull();
  });
});

describe("changing regions", () => {
  it("saves a moved shared corner in both regions at once, and only on Save", async () => {
    const editing = editingRegions();
    renderMap(kingdoms(), editing);
    select("Aldermark");

    dragCorner(1, [240, 80], [280, 40]);

    expect(drawnCorners("Aldermark")).toBe("200,200 700,100 600,600 200,600");
    expect(drawnCorners("The Reach")).toBe("700,100 1000,200 1000,600 600,600");
    expect(panel().getByText(/Also changes/).textContent).toBe(
      "Also changes The Reach, along the shared border.",
    );
    expect(editing.regions.onSave).not.toHaveBeenCalled();

    fireEvent.click(panel().getByRole("button", { name: "Save changes" }));
    const moved = { x: 0.35, y: 0.1 };
    await waitFor(() =>
      expect(editing.regions.onSave).toHaveBeenCalledWith([
        {
          id: "aldermark",
          shapes: [
            {
              id: "a1",
              points: [
                ALDERMARK_CORNERS[0],
                moved,
                ...ALDERMARK_CORNERS.slice(2),
              ],
            },
          ],
        },
        {
          id: "reach",
          shapes: [{ id: "r1", points: [moved, ...REACH_CORNERS.slice(1)] }],
        },
      ]),
    );
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Region" })).toBeNull(),
    );
  });

  it("changes the borders from the event at the slider on, for the neighbor too", async () => {
    const editing = editingRegions();
    renderMap(kingdoms(), editing);
    select("Aldermark");
    setTime(YAVIN);
    fireEvent.click(
      panel().getByRole("button", {
        name: "Change borders from Battle of Yavin",
      }),
    );
    dragCorner(1, [240, 80], [280, 40]);
    fireEvent.click(panel().getByRole("button", { name: "Save changes" }));

    const moved = { x: 0.35, y: 0.1 };
    const start = { eventId: "e-yavin" };
    await waitFor(() =>
      expect(editing.regions.onSave).toHaveBeenCalledWith([
        {
          id: "aldermark",
          shapes: [
            { id: "a1" },
            {
              points: [
                ALDERMARK_CORNERS[0],
                moved,
                ...ALDERMARK_CORNERS.slice(2),
              ],
              start,
            },
          ],
        },
        {
          id: "reach",
          shapes: [
            { id: "r1" },
            { points: [moved, ...REACH_CORNERS.slice(1)], start },
          ],
        },
      ]),
    );
  });

  it("keeps the changes and shows why when a save is refused", async () => {
    const editing = editingRegions();
    editing.regions.onSave = vi.fn(() =>
      Promise.reject(new Error("Nothing was saved.")),
    );
    renderMap(kingdoms(), editing);
    select("Aldermark");
    fireEvent.change(panel().getByLabelText("Name"), {
      target: { value: "Alder" },
    });
    fireEvent.click(panel().getByRole("button", { name: "Save changes" }));

    expect((await screen.findByRole("alert")).textContent).toBe(
      "Nothing was saved.",
    );
    expect(panel().getByLabelText("Name")).toHaveValue("Alder");
  });

  it("keeps the changes when a neighbor was deleted, and saves the rest on the next save", async () => {
    const editing = editingRegions();
    const onSave = vi.fn(() => Promise.reject(new Error("Nothing was saved.")));
    editing.regions.onSave = onSave;
    const { rerender } = renderMap(kingdoms(), editing);
    select("Aldermark");
    dragCorner(1, [240, 80], [280, 40]);
    fireEvent.click(panel().getByRole("button", { name: "Save changes" }));
    await screen.findByRole("alert");

    // The page loads the map again after a refused save.
    const reloaded = kingdoms();
    reloaded.regions = reloaded.regions.slice(0, 1);
    onSave.mockImplementation(() => Promise.resolve() as Promise<never>);
    rerender(mapWith(reloaded, editing));
    expect(screen.getByRole("alert").textContent).toBe(
      "The Reach was deleted while you were editing, so nothing was saved. Save again to save the other changes.",
    );

    fireEvent.click(panel().getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(onSave).toHaveBeenLastCalledWith([
        {
          id: "aldermark",
          shapes: [
            {
              id: "a1",
              points: [
                ALDERMARK_CORNERS[0],
                { x: 0.35, y: 0.1 },
                ...ALDERMARK_CORNERS.slice(2),
              ],
            },
          ],
        },
      ]),
    );
  });

  it("says whose borders were changed meanwhile, and replaces them on the next save", async () => {
    const versioned = (reach: string) => {
      const view = kingdoms();
      view.regions = view.regions.map((region) => ({
        ...region,
        shapesVersion: region.id === "reach" ? reach : "a-v1",
      }));
      return view;
    };
    const editing = editingRegions();
    const onSave = vi.fn(() => Promise.reject(new Error("Nothing was saved.")));
    editing.regions.onSave = onSave;
    const { rerender } = renderMap(versioned("r-v1"), editing);
    select("Aldermark");
    dragCorner(1, [240, 80], [280, 40]);
    fireEvent.click(panel().getByRole("button", { name: "Save changes" }));
    await screen.findByRole("alert");

    onSave.mockImplementation(() => Promise.resolve() as Promise<never>);
    rerender(mapWith(versioned("r-v2"), editing));
    expect(screen.getByRole("alert").textContent).toBe(
      "The borders of The Reach were changed while you were editing, so nothing was saved. Save again to replace that change with yours, or press Cancel to keep it.",
    );

    fireEvent.click(panel().getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(onSave).toHaveBeenLastCalledWith([
        expect.objectContaining({ id: "aldermark", shapesVersion: "a-v1" }),
        expect.objectContaining({ id: "reach", shapesVersion: "r-v2" }),
      ]),
    );
  });

  it("shows why a save that would replace a change made meanwhile is refused", async () => {
    const versioned = (version: string) => {
      const view = kingdoms();
      view.regions = view.regions.map((region) => ({
        ...region,
        shapesVersion: version,
      }));
      return view;
    };
    const editing = editingRegions();
    editing.regions.onSave = vi.fn(() =>
      Promise.reject(new Error("Two shapes start at the same time.")),
    );
    const { rerender } = renderMap(versioned("v1"), editing);
    select("Aldermark");
    dragCorner(1, [240, 80], [280, 40]);
    rerender(mapWith(versioned("v2"), editing));
    expect(screen.getByRole("alert").textContent).toBe(
      "The borders of Aldermark and The Reach were changed while you were editing. Save to replace that change with yours, or press Cancel to keep it.",
    );

    fireEvent.click(panel().getByRole("button", { name: "Save changes" }));

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe(
        "Two shapes start at the same time.",
      ),
    );
  });

  it("says in the delete dialog which neighbors' unsaved changes are discarded", async () => {
    renderMap(kingdoms(), editingRegions());
    select("Aldermark");
    dragCorner(1, [240, 80], [280, 40]);
    fireEvent.click(panel().getByRole("button", { name: "Delete" }));

    expect(
      await screen.findByText(
        /Your unsaved changes to The Reach are discarded/,
      ),
    ).toBeInTheDocument();
  });

  it("adds the selected region back when it was deleted during the changes", async () => {
    const editing = editingRegions();
    const { rerender } = renderMap(kingdoms(), editing);
    select("The Reach");
    fireEvent.change(panel().getByLabelText("Name"), {
      target: { value: "Reachlands" },
    });
    const reloaded = kingdoms();
    reloaded.regions = reloaded.regions.slice(0, 1);
    rerender(mapWith(reloaded, editing));

    expect(screen.getByRole("alert").textContent).toContain(
      "Reachlands was deleted while you were editing. Save to add Reachlands back as a new region.",
    );
    fireEvent.click(panel().getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(editing.regions.onSave).toHaveBeenCalledWith([
        {
          name: "Reachlands",
          color: "orange",
          layerId: null,
          entitySlug: null,
          shapes: [{ points: REACH_CORNERS, start: null }],
        },
      ]),
    );
  });

  it("lets the writer remove either of two changes that came to start together", () => {
    renderMap(
      kingdoms({
        shapes: [
          shape("a1", ALDERMARK_CORNERS, atEvent("e-yavin", "Yavin"), 0),
          shape("a2", ALDERMARK_CORNERS, atEvent("e-medal", "Medals"), 0),
        ],
      }),
      editingRegions(),
    );
    setTime(YAVIN);
    select("Aldermark");

    expect(
      panel().getAllByText(/Another change starts at the same time/),
    ).toHaveLength(2);
    for (const name of ["Yavin", "Medals"]) {
      expect(
        panel().getByRole("button", { name: `Remove the change from ${name}` }),
      ).toBeTruthy();
    }
  });

  it("asks before another region is selected while changes are unsaved", async () => {
    renderMap(kingdoms(), editingRegions());
    select("Aldermark");
    fireEvent.change(panel().getByLabelText("Name"), {
      target: { value: "Alder" },
    });

    select("The Reach");
    let question = within(
      screen.getByRole("dialog", { name: "Discard changes?" }),
    );
    fireEvent.click(question.getByRole("button", { name: "Stay" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(panel().getByLabelText("Name")).toHaveValue("Alder");

    select("The Reach");
    question = within(screen.getByRole("dialog", { name: "Discard changes?" }));
    fireEvent.click(question.getByRole("button", { name: "Discard" }));
    await waitFor(() =>
      expect(panel().getByLabelText("Name")).toHaveValue("The Reach"),
    );
    expect(areaOf("Aldermark")).toBeTruthy();
  });

  it("discards every change on Cancel without asking", () => {
    renderMap(kingdoms(), editingRegions());
    select("Aldermark");
    dragCorner(1, [240, 80], [280, 40]);

    fireEvent.click(panel().getByRole("button", { name: "Cancel" }));

    expect(drawnCorners("Aldermark")).toBe("200,200 600,200 600,600 200,600");
    expect(drawnCorners("The Reach")).toBe("600,200 1000,200 1000,600 600,600");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("removes a corner that is double-clicked", () => {
    renderMap(kingdoms(), editingRegions());
    select("Aldermark");

    for (let press = 0; press < 2; press++) {
      fireEvent.pointerDown(corner(0), { button: 0, pointerId: 1 });
      fireEvent.pointerUp(screen.getByTestId("map-frame"), { pointerId: 1 });
    }

    expect(drawnCorners("Aldermark")).toBe("600,200 600,600 200,600");
  });

  it("offers to remove a change from the neighbor that changes at the same event", () => {
    const changed = [atEvent("e-yavin", "Battle of Yavin"), 0] as const;
    renderMap(
      kingdoms(
        {
          shapes: [
            shape("a1", ALDERMARK_CORNERS),
            shape("a2", ALDERMARK_CORNERS, ...changed),
          ],
        },
        {
          shapes: [
            shape("r1", REACH_CORNERS),
            shape("r2", REACH_CORNERS, ...changed),
          ],
        },
      ),
      editingRegions(),
    );
    select("Aldermark");
    fireEvent.click(
      panel().getByRole("button", {
        name: "Remove the change from Battle of Yavin",
      }),
    );

    const question = within(
      screen.getByRole("dialog", { name: "Remove this change?" }),
    );
    expect(
      question.getByText(
        "The Reach shares this border and also changes at Battle of Yavin.",
      ),
    ).toBeTruthy();
    expect(
      question.getByRole("button", { name: "Only Aldermark" }),
    ).toBeTruthy();
    fireEvent.click(question.getByRole("button", { name: "Remove from both" }));
    expect(panel().getByText(/Also changes/).textContent).toContain(
      "The Reach",
    );
  });

  it("warns about a start that lost its event and one the timeline can't place", () => {
    renderMap(
      kingdoms({
        shapes: [
          shape("a1", ALDERMARK_CORNERS),
          shape("a2", ALDERMARK_CORNERS, { ...onDate(1), needsEvent: true }, 1),
          shape("a3", ALDERMARK_CORNERS, atEvent("e-lost", "The lost war")),
        ],
      }),
      editingRegions(),
    );
    select("Aldermark");

    expect(
      panel().getByText("Its event was deleted; choose a new one."),
    ).toBeTruthy();
    expect(
      panel().getByText(/The timeline can't place this start/),
    ).toBeTruthy();
    expect(
      panel().getByRole("button", { name: "From The lost war" }),
    ).toBeDisabled();
  });

  it("adds a change on a typed date in a world with no dated events", async () => {
    const editing = editingHandlers();
    const view = kingdoms();
    view.range = null;
    view.events = [];
    view.scenes = [];
    view.visits = [];
    renderMap(view, editing);
    select("Aldermark");

    fireEvent.click(
      panel().getByRole("button", { name: "Choose another time..." }),
    );
    fireEvent.change(
      panel().getByRole("spinbutton", { name: "Change the borders from date" }),
      { target: { value: "12" } },
    );
    fireEvent.click(panel().getByRole("button", { name: "Add change" }));
    fireEvent.click(panel().getByRole("button", { name: "Save changes" }));

    await waitFor(() =>
      expect(editing.regions.onSave).toHaveBeenCalledWith([
        {
          id: "aldermark",
          shapes: [
            { id: "a1" },
            { points: ALDERMARK_CORNERS, start: { dateValue: 12 } },
          ],
        },
      ]),
    );
  });
});

describe("drawing a region", () => {
  const draw = () =>
    fireEvent.click(screen.getByRole("button", { name: "Draw a region" }));
  const newRegion = () =>
    within(screen.getByRole("region", { name: "New region" }));

  it("follows a neighbor's border between two points on it, and saves on Save", async () => {
    const editing = editingRegions();
    renderMap(kingdoms(), editing);
    draw();

    // Near the middle of The Reach's top side, then of its right side.
    clickMap(320, 85);
    clickMap(404, 160);
    clickMap(500, 40);
    fireEvent.keyDown(window, { key: "Enter" });
    fireEvent.change(newRegion().getByLabelText("Name"), {
      target: { value: "Hollow Wood" },
    });
    expect(editing.regions.onSave).not.toHaveBeenCalled();
    fireEvent.click(newRegion().getByRole("button", { name: "Save region" }));

    await waitFor(() => expect(editing.regions.onSave).toHaveBeenCalledOnce());
    const [[saved]] = vi.mocked(editing.regions.onSave).mock.calls[0]!;
    expect(saved).toEqual({
      name: "Hollow Wood",
      color: "yellow",
      layerId: null,
      entitySlug: null,
      shapes: [
        {
          points: [
            { x: 0.4, y: 0.2 },
            { x: 0.5, y: 0.2 },
            { x: 0.5, y: 0.4 },
            { x: 0.625, y: 0.1 },
          ],
          start: null,
        },
      ],
    });
  });

  it("places a corner freely while Alt is held", () => {
    renderMap(kingdoms(), editingRegions());
    draw();
    clickMap(320, 85, true);
    expect(
      document.querySelector('[data-traced-corner="0"]')!.getAttribute("cy"),
    ).toBe("212.5");
  });

  it("closes on a click at the first corner, and Backspace takes one back", () => {
    renderMap(mapFixture(), editingRegions());
    draw();
    clickMap(100, 100);
    clickMap(200, 100);
    clickMap(200, 200);
    fireEvent.keyDown(window, { key: "Backspace" });
    clickMap(150, 200);
    clickMap(104, 103);

    expect(drawnCorners("New region")).toBe("250,250 500,250 375,500");
  });

  it("stops on Escape without a new region", () => {
    renderMap(mapFixture(), editingRegions());
    draw();
    clickMap(100, 100);
    fireEvent.keyDown(window, { key: "Escape" });

    expect(screen.getByRole("button", { name: "Draw a region" })).toBeTruthy();
    expect(document.querySelector("[data-region]")).toBeNull();
  });
});
