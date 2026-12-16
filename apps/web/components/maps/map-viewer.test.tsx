import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mapFixture } from "@/lib/maps/test-fixtures";
import { MapViewer, type MapEditing } from "./map-viewer";

// jsdom has no layout; the map frame and image are given a size so the
// canvas fits the 2000 x 1000 image into an 800 x 400 frame.
beforeEach(() => {
  // jsdom has no pointer capture.
  HTMLElement.prototype.setPointerCapture = vi.fn();
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    width: 800,
    height: 400,
    right: 800,
    bottom: 400,
    toJSON: () => ({}),
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

function renderViewer(editing?: MapEditing) {
  return render(
    <MapViewer
      view={mapFixture()}
      entityHref={(slug) => `/e/${slug}`}
      mapHref={(slug) => `/m/${slug}`}
      editing={editing}
    />,
  );
}

function editingHandlers(): MapEditing {
  return {
    locations: [
      { id: "tatooine", name: "Tatooine", slug: "tatooine" },
      { id: "dagobah", name: "Dagobah", slug: "dagobah" },
    ],
    onPlace: vi.fn(),
    onMove: vi.fn(),
    onRemove: vi.fn(),
    onDrawRoute: vi.fn(),
    onReshapeRoute: vi.fn(),
    onRenameRoute: vi.fn(),
    onDeleteRoute: vi.fn(),
  };
}

/** A press and release at one point of the frame: a click on the map. */
function clickMap(clientX: number, clientY: number) {
  const frame = screen.getByTestId("map-frame");
  const at = { button: 0, pointerId: 1, clientX, clientY };
  fireEvent.pointerDown(frame, at);
  fireEvent.pointerUp(frame, at);
}

const whoIsWhere = () =>
  within(screen.getByRole("region", { name: "Who is where" }));

describe("MapViewer", () => {
  it("opens at the start of the timeline with travelers at their places", () => {
    renderViewer();

    expect(screen.getByText("19 BBY")).toBeTruthy();
    const people = whoIsWhere();
    expect(people.getByText("Tatooine")).toBeTruthy();
    expect(people.getByLabelText("Show Luke's path")).toBeTruthy();
    expect(people.getByLabelText("Show Obi-Wan's path")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Tatooine, 2 here" }),
    ).toBeTruthy();
  });

  it("lists the events near the time and selects their place", () => {
    renderViewer();
    const near = within(screen.getByRole("region", { name: "Near this time" }));

    fireEvent.click(near.getByRole("button", { name: /Twins born/ }));

    const place = within(screen.getByRole("region", { name: "Tatooine" }));
    expect(
      place.getByRole("link", { name: "Tatooine" }).getAttribute("href"),
    ).toBe("/e/tatooine");
    expect(place.getByText("Twins born")).toBeTruthy();
  });

  it("moves travelers when the time steps forward", () => {
    renderViewer();

    // Steps of 0.5 from 19 BBY: 38 steps reach 0 ABY.
    const forward = screen.getByRole("button", { name: "Step forward" });
    for (let step = 0; step < 38; step++) fireEvent.click(forward);

    expect(screen.getByText("0 ABY")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Yavin 4, 2 here" }),
    ).toBeTruthy();
    // Obi-Wan died on the Death Star at 0, so he is hidden.
    expect(screen.getByRole("button", { name: "Death Star" })).toBeTruthy();
  });

  it("says where a followed traveler is, including places off the map", () => {
    renderViewer();

    fireEvent.click(whoIsWhere().getByLabelText("Show Luke's path"));

    const followed = within(screen.getByRole("list", { name: "Followed" }));
    expect(followed.getByText("at Tatooine")).toBeTruthy();
  });

  it("offers unplaced locations and removes the selected pin while editing", () => {
    const editing = editingHandlers();
    renderViewer(editing);

    fireEvent.click(screen.getByRole("button", { name: "Tatooine, 2 here" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove pin" }));

    expect(editing.onRemove).toHaveBeenCalledWith("tatooine");
    expect(
      screen.getByRole("region", { name: "Place a location" }),
    ).toBeTruthy();
  });

  it("draws routes under the pins when nobody is followed", () => {
    const { container } = renderViewer();

    expect(
      container
        .querySelector('[data-route="route-dune-run"] polyline')
        ?.getAttribute("points"),
    ).toBe("1000,500 800,600 600,750 400,800");
  });

  it("draws a followed traveler's path along the route between two places", () => {
    const { container } = renderViewer();
    fireEvent.click(whoIsWhere().getByLabelText("Show Obi-Wan's path"));

    // Steps of 0.5 from 19 BBY: 38 steps reach 0 ABY, when Obi-Wan has
    // gone from Tatooine to the Death Star along the Dune Run, backwards.
    const forward = screen.getByRole("button", { name: "Step forward" });
    for (let step = 0; step < 38; step++) fireEvent.click(forward);

    const legs = [...container.querySelectorAll("[data-path-leg]")];
    expect(legs.map((leg) => leg.getAttribute("points"))).toEqual([
      "400,800 600,750 800,600 1000,500",
    ]);
  });

  it("draws a route from a start pin through clicked points to an end pin", () => {
    const editing = editingHandlers();
    renderViewer(editing);

    fireEvent.click(screen.getByRole("button", { name: "Draw route" }));
    fireEvent.pointerDown(
      screen.getByRole("button", { name: "Tatooine, 2 here" }),
      { button: 0, pointerId: 1 },
    );
    // The 2000 x 1000 image is measured as 800 x 400 on screen.
    clickMap(400, 100);
    clickMap(600, 200);
    clickMap(700, 300);
    fireEvent.keyDown(window, { key: "Backspace" });
    fireEvent.pointerDown(screen.getByRole("button", { name: "Yavin 4" }), {
      button: 0,
      pointerId: 1,
    });

    expect(editing.onDrawRoute).toHaveBeenCalledWith("tatooine", "yavin", [
      { x: 0.5, y: 0.25 },
      { x: 0.75, y: 0.5 },
    ]);
    expect(editing.onMove).not.toHaveBeenCalled();
  });

  it("stops drawing a route on Escape without saving it", () => {
    const editing = editingHandlers();
    renderViewer(editing);

    fireEvent.click(screen.getByRole("button", { name: "Draw route" }));
    fireEvent.pointerDown(
      screen.getByRole("button", { name: "Tatooine, 2 here" }),
      { button: 0, pointerId: 1 },
    );
    fireEvent.keyDown(window, { key: "Escape" });

    expect(screen.getByRole("button", { name: "Draw route" })).toBeTruthy();
    expect(screen.queryByTestId("route-draft")).toBeNull();
    expect(editing.onDrawRoute).not.toHaveBeenCalled();
  });

  it("shows a selected route's name and places", () => {
    renderViewer();

    fireEvent.pointerDown(
      screen.getByRole("button", { name: "Route The Dune Run" }),
      { button: 0, pointerId: 1 },
    );

    const panel = within(screen.getByRole("region", { name: "The Dune Run" }));
    expect(
      panel.getByRole("link", { name: "Death Star" }).getAttribute("href"),
    ).toBe("/e/death-star");
    expect(panel.getByRole("link", { name: "Tatooine" })).toBeTruthy();
    expect(panel.queryByRole("button", { name: "Delete route" })).toBeNull();
  });

  it("moves a selected route's waypoint by dragging it while editing", () => {
    const editing = editingHandlers();
    renderViewer(editing);

    fireEvent.pointerDown(
      screen.getByRole("button", { name: "Route The Dune Run" }),
      { button: 0, pointerId: 1 },
    );
    fireEvent.pointerDown(screen.getByRole("button", { name: "Waypoint 1" }), {
      button: 0,
      pointerId: 1,
      clientX: 320,
      clientY: 240,
    });
    const frame = screen.getByTestId("map-frame");
    fireEvent.pointerMove(frame, { pointerId: 1, clientX: 360, clientY: 200 });
    fireEvent.pointerUp(frame, { pointerId: 1, clientX: 360, clientY: 200 });

    expect(editing.onReshapeRoute).toHaveBeenCalledWith("route-dune-run", [
      { x: 0.45, y: 0.5 },
      { x: 0.3, y: 0.75 },
    ]);
  });

  it("renames and deletes a selected route while editing", () => {
    const editing = editingHandlers();
    renderViewer(editing);

    fireEvent.pointerDown(
      screen.getByRole("button", { name: "Route The Dune Run" }),
      { button: 0, pointerId: 1 },
    );
    const name = screen.getByLabelText("Name");
    fireEvent.change(name, { target: { value: "The Spice Road" } });
    fireEvent.keyDown(name, { key: "Enter" });
    fireEvent.click(screen.getByRole("button", { name: "Delete route" }));

    expect(editing.onRenameRoute).toHaveBeenCalledWith(
      "route-dune-run",
      "The Spice Road",
    );
    expect(editing.onDeleteRoute).toHaveBeenCalledWith("route-dune-run");
  });
});
