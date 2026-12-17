import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MapView } from "@loreum/types";
import { journeyFixture, mapFixture } from "@/lib/maps/test-fixtures";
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
  window.localStorage.clear();
});

function renderViewer(
  editing?: MapEditing,
  view: MapView = mapFixture(),
  movingPins = false,
) {
  return render(
    <MapViewer
      view={view}
      entityHref={(slug) => `/e/${slug}`}
      mapHref={(slug) => `/m/${slug}`}
      editing={editing}
      movingPins={movingPins}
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
    travelerChoices: [
      { id: "han", slug: "han", name: "Han" },
      { id: "luke", slug: "luke", name: "Luke" },
      { id: "obi-wan", slug: "obi-wan", name: "Obi-Wan" },
    ],
    events: [{ id: "e-yavin", name: "Battle of Yavin", start: 0 }],
    onRecordJourney: vi.fn(() => Promise.resolve(true)),
    onSetScale: vi.fn(),
  };
}

/** Opens a picker by its trigger's name and chooses an option. */
function choose(trigger: string, option: string) {
  fireEvent.click(screen.getByRole("button", { name: trigger }));
  fireEvent.click(
    within(screen.getByRole("dialog")).getByRole("button", { name: option }),
  );
}

function stepForward(steps: number) {
  const forward = screen.getByRole("button", { name: "Step forward" });
  for (let step = 0; step < steps; step++) fireEvent.click(forward);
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

  it("offers unplaced locations and removes the selected pin while editing pins", () => {
    const editing = editingHandlers();
    renderViewer(editing, mapFixture(), true);

    fireEvent.click(screen.getByRole("button", { name: "Tatooine, 2 here" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove pin" }));

    expect(editing.onRemove).toHaveBeenCalledWith("tatooine");
    expect(
      screen.getByRole("region", { name: "Place a location" }),
    ).toBeTruthy();
  });

  it("offers journeys but not pin placing or removal outside Edit pins", () => {
    renderViewer(editingHandlers());

    fireEvent.click(screen.getByRole("button", { name: "Tatooine, 2 here" }));

    expect(screen.queryByRole("button", { name: "Remove pin" })).toBeNull();
    expect(
      screen.queryByRole("region", { name: "Place a location" }),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: "Record a journey" }),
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

  it("selects a route from the keyboard", () => {
    renderViewer();

    const route = screen.getByRole("button", { name: "Route The Dune Run" });
    expect(route.getAttribute("tabindex")).toBe("0");
    fireEvent.keyDown(route, { key: "Enter" });

    expect(screen.getByRole("region", { name: "The Dune Run" })).toBeTruthy();
  });

  it("keeps the time inside the range when a reload narrows it", () => {
    const editing = editingHandlers();
    const { rerender } = renderViewer(editing);
    stepForward(44);
    expect(screen.getByText("3 ABY")).toBeTruthy();

    const narrowed = mapFixture();
    narrowed.range = { start: -19, end: 0 };
    rerender(
      <MapViewer
        view={narrowed}
        entityHref={(slug) => `/e/${slug}`}
        mapHref={(slug) => `/m/${slug}`}
        editing={editing}
      />,
    );

    expect(screen.getByText("0 ABY")).toBeTruthy();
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

  describe("journeys", () => {
    it("records a journey that finishes at a location pinned where the way ends", async () => {
      const editing = editingHandlers();
      renderViewer(editing);

      fireEvent.click(screen.getByRole("button", { name: "Record a journey" }));
      choose("From", "Tatooine");
      choose("Add someone at Tatooine...", "Luke");
      fireEvent.click(screen.getByRole("button", { name: "Draw the way" }));
      clickMap(400, 100);
      clickMap(600, 200);
      fireEvent.click(screen.getByRole("button", { name: "Finish here" }));
      fireEvent.click(
        screen.getByRole("button", { name: "A location not on this map" }),
      );
      choose("Location to pin here", "Dagobah");
      fireEvent.click(screen.getByRole("button", { name: "Continue" }));
      fireEvent.change(screen.getByLabelText("Length (calendar units)"), {
        target: { value: "2" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Save journey" }));

      expect(editing.onRecordJourney).toHaveBeenCalledWith({
        travelerSlugs: ["luke"],
        fromSlug: "tatooine",
        to: { slug: "dagobah", pin: { x: 0.75, y: 0.5 } },
        waypoints: [{ x: 0.5, y: 0.25 }],
        name: "Journey to Dagobah",
        date: "19 BBY",
        dateValue: -19,
        endDateValue: -17,
      });
    });

    it("finishes at a pin and arrives when a chosen event starts", () => {
      const editing = editingHandlers();
      renderViewer(editing);

      fireEvent.click(screen.getByRole("button", { name: "Record a journey" }));
      choose("From", "Tatooine");
      choose("Add someone at Tatooine...", "Luke");
      fireEvent.click(screen.getByRole("button", { name: "Draw the way" }));
      clickMap(400, 100);
      fireEvent.pointerDown(screen.getByRole("button", { name: "Yavin 4" }), {
        button: 0,
        pointerId: 1,
      });
      choose("Arrives at an event", "Battle of Yavin");
      fireEvent.click(screen.getByRole("button", { name: "Save journey" }));

      expect(editing.onRecordJourney).toHaveBeenCalledWith({
        travelerSlugs: ["luke"],
        fromSlug: "tatooine",
        to: { slug: "yavin" },
        waypoints: [{ x: 0.5, y: 0.25 }],
        name: "Journey to Yavin 4",
        date: "19 BBY",
        dateValue: -19,
        endDateValue: 0,
      });
    });

    it("creates an arrival event with the journey", () => {
      const editing = editingHandlers();
      renderViewer(editing);

      fireEvent.click(screen.getByRole("button", { name: "Record a journey" }));
      choose("From", "Tatooine");
      choose("Add someone at Tatooine...", "Luke");
      fireEvent.click(screen.getByRole("button", { name: "Draw the way" }));
      fireEvent.pointerDown(screen.getByRole("button", { name: "Yavin 4" }), {
        button: 0,
        pointerId: 1,
      });
      choose("Arrives at an event", "New event");
      expect(screen.getByLabelText("New event")).toHaveProperty(
        "value",
        "Arrival at Yavin 4",
      );
      fireEvent.change(screen.getByLabelText("Length (calendar units)"), {
        target: { value: "4" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Save journey" }));

      expect(editing.onRecordJourney).toHaveBeenCalledWith({
        travelerSlugs: ["luke"],
        fromSlug: "tatooine",
        to: { slug: "yavin" },
        waypoints: [],
        name: "Journey to Yavin 4",
        arrivalEvent: { name: "Arrival at Yavin 4" },
        date: "19 BBY",
        dateValue: -19,
        endDateValue: -15,
      });
    });

    it("offers only travelers at the place when they leave, and those with no place yet", () => {
      renderViewer(editingHandlers());

      fireEvent.click(screen.getByRole("button", { name: "Record a journey" }));
      choose("From", "Tatooine");
      fireEvent.click(
        screen.getByRole("button", { name: "Add someone at Tatooine..." }),
      );

      // At 19 BBY Luke and Obi-Wan are on Tatooine; Han first appears at 0 ABY.
      expect(
        within(screen.getByRole("dialog"))
          .getAllByRole("button")
          .map((option) => option.textContent),
      ).toEqual(["Luke", "Obi-Wan", "HanNo place yet"]);
    });

    it("leaves at the slider's time until the author sets a date", () => {
      renderViewer(editingHandlers());

      fireEvent.click(screen.getByRole("button", { name: "Record a journey" }));
      expect(screen.getByLabelText("Leaves")).toHaveProperty("value", "19");
      stepForward(2);
      expect(screen.getByLabelText("Leaves")).toHaveProperty("value", "18");

      fireEvent.change(screen.getByLabelText("Leaves"), {
        target: { value: "15" },
      });
      stepForward(2);
      expect(screen.getByLabelText("Leaves")).toHaveProperty("value", "15");
    });

    describe("in a standard calendar", () => {
      // The same galaxy dated in years: 19 BBY becomes the year -19.
      const standardView = (): MapView => {
        const view = mapFixture();
        view.calendar = { ...view.calendar, timelineMode: "standard" };
        return view;
      };

      /** Records Luke leaving Tatooine and reaching the Yavin 4 pin. */
      function reachYavin(editing: MapEditing) {
        renderViewer(editing, standardView());
        fireEvent.click(
          screen.getByRole("button", { name: "Record a journey" }),
        );
        choose("From", "Tatooine");
        choose("Add someone at Tatooine...", "Luke");
        fireEvent.click(screen.getByRole("button", { name: "Draw the way" }));
        fireEvent.pointerDown(screen.getByRole("button", { name: "Yavin 4" }), {
          button: 0,
          pointerId: 1,
        });
      }

      it("won't draw the way while the leaving date is not a date", () => {
        renderViewer(editingHandlers(), standardView());
        fireEvent.click(
          screen.getByRole("button", { name: "Record a journey" }),
        );
        choose("From", "Tatooine");
        choose("Add someone at Tatooine...", "Luke");

        fireEvent.change(screen.getByLabelText("Leaves"), {
          target: { value: "31 June -19" },
        });

        expect(
          screen
            .getByRole("button", { name: "Draw the way" })
            .hasAttribute("disabled"),
        ).toBe(true);
      });

      it("saves an arrival date typed into the field before it loses focus", () => {
        const editing = editingHandlers();
        reachYavin(editing);

        fireEvent.change(screen.getByLabelText("Arrives"), {
          target: { value: "11 January -19" },
        });
        fireEvent.click(screen.getByRole("button", { name: "Save journey" }));

        expect(editing.onRecordJourney).toHaveBeenCalledWith({
          travelerSlugs: ["luke"],
          fromSlug: "tatooine",
          to: { slug: "yavin" },
          waypoints: [],
          name: "Journey to Yavin 4",
          date: "-0019-01-01",
          endDate: "-0019-01-11",
        });
      });

      it("won't save while the arrival date is not a date", () => {
        const editing = editingHandlers();
        reachYavin(editing);
        fireEvent.change(screen.getByLabelText("Length (days)"), {
          target: { value: "10" },
        });

        fireEvent.change(screen.getByLabelText("Arrives"), {
          target: { value: "31 June -19" },
        });

        const save = screen.getByRole("button", { name: "Save journey" });
        expect(save.hasAttribute("disabled")).toBe(true);
        fireEvent.click(save);
        expect(editing.onRecordJourney).not.toHaveBeenCalled();
      });
    });

    it("won't draw the way once a chosen traveler can't leave then", () => {
      renderViewer(editingHandlers());

      fireEvent.click(screen.getByRole("button", { name: "Record a journey" }));
      choose("From", "Tatooine");
      choose("Add someone at Tatooine...", "Luke");
      choose("Add someone at Tatooine...", "Obi-Wan");
      // Steps of 0.5 from 19 BBY: 38 steps reach 0 ABY, after Obi-Wan's death.
      stepForward(38);

      const alert = within(screen.getByRole("alert"));
      expect(alert.getByText("Obi-Wan is dead by then.")).toBeTruthy();
      expect(
        screen
          .getByRole("button", { name: "Draw the way" })
          .hasAttribute("disabled"),
      ).toBe(true);
    });

    /** Opens the journey form with Luke leaving Tatooine and starts the way. */
    function startLukesJourney() {
      fireEvent.click(screen.getByRole("button", { name: "Record a journey" }));
      choose("From", "Tatooine");
      choose("Add someone at Tatooine...", "Luke");
      fireEvent.click(screen.getByRole("button", { name: "Draw the way" }));
    }

    const endAtYavin = () =>
      fireEvent.pointerDown(screen.getByRole("button", { name: "Yavin 4" }), {
        button: 0,
        pointerId: 1,
      });

    const saveButton = () =>
      screen.getByRole("button", { name: "Save journey" });

    const arrivesField = () =>
      document.getElementById("journey-arrives") as HTMLInputElement;

    it("keeps the leaving date once the way is drawn, while the slider moves on", () => {
      const editing = editingHandlers();
      renderViewer(editing);

      startLukesJourney();
      stepForward(4);
      expect(screen.getByText("Luke leaves on 19 BBY.")).toBeTruthy();
      endAtYavin();
      stepForward(2);
      expect(screen.getByText("Luke leaves on 19 BBY.")).toBeTruthy();
      fireEvent.change(screen.getByLabelText("Length (calendar units)"), {
        target: { value: "2" },
      });
      fireEvent.click(saveButton());

      expect(editing.onRecordJourney).toHaveBeenCalledWith({
        travelerSlugs: ["luke"],
        fromSlug: "tatooine",
        to: { slug: "yavin" },
        waypoints: [],
        name: "Journey to Yavin 4",
        date: "19 BBY",
        dateValue: -19,
        endDateValue: -17,
      });
    });

    it("won't save once a change to the world puts a traveler elsewhere when they leave", () => {
      const editing = editingHandlers();
      const { rerender } = renderViewer(editing);
      startLukesJourney();
      endAtYavin();
      fireEvent.change(screen.getByLabelText("Length (calendar units)"), {
        target: { value: "2" },
      });

      // Another tab records Luke on the Death Star at 19 BBY.
      const changed = mapFixture();
      changed.visits.push({
        entityId: "luke",
        locationId: "death-star",
        at: -19,
        source: { kind: "event", id: "e-elsewhere" },
        journey: null,
      });
      rerender(
        <MapViewer
          view={changed}
          entityHref={(slug) => `/e/${slug}`}
          mapHref={(slug) => `/m/${slug}`}
          editing={editing}
        />,
      );

      expect(
        within(screen.getByRole("alert")).getByText("Luke is at Death Star."),
      ).toBeTruthy();
      expect(saveButton().hasAttribute("disabled")).toBe(true);
    });

    it("finishes at a new place where the way ends", () => {
      const editing = editingHandlers();
      renderViewer(editing);

      startLukesJourney();
      clickMap(400, 100);
      clickMap(600, 200);
      fireEvent.click(screen.getByRole("button", { name: "Finish here" }));
      fireEvent.change(screen.getByLabelText("Name of the new place"), {
        target: { value: "Ford camp" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Continue" }));
      fireEvent.change(screen.getByLabelText("Length (calendar units)"), {
        target: { value: "1" },
      });
      fireEvent.click(saveButton());

      expect(editing.onRecordJourney).toHaveBeenCalledWith({
        travelerSlugs: ["luke"],
        fromSlug: "tatooine",
        to: {
          newPlace: { name: "Ford camp", x: 0.75, y: 0.5, waypoint: true },
        },
        waypoints: [{ x: 0.5, y: 0.25 }],
        name: "Journey to Ford camp",
        date: "19 BBY",
        dateValue: -19,
        endDateValue: -18,
      });
    });

    it("takes back one point of the way on Backspace", () => {
      const editing = editingHandlers();
      renderViewer(editing);

      startLukesJourney();
      clickMap(400, 100);
      clickMap(600, 200);
      fireEvent.keyDown(window, { key: "Backspace" });
      endAtYavin();
      fireEvent.change(screen.getByLabelText("Length (calendar units)"), {
        target: { value: "1" },
      });
      fireEvent.click(saveButton());

      expect(editing.onRecordJourney).toHaveBeenCalledWith(
        expect.objectContaining({ waypoints: [{ x: 0.5, y: 0.25 }] }),
      );
    });

    describe("in a custom calendar without before-zero labels", () => {
      const plainView = () => {
        const view = mapFixture();
        view.calendar.timelineBeforeZeroSuffix = null;
        view.calendar.timelineLabelSuffix = null;
        return view;
      };

      it("arrives on a typed date and works out the length", () => {
        const editing = editingHandlers();
        renderViewer(editing, plainView());

        startLukesJourney();
        endAtYavin();
        fireEvent.change(arrivesField(), { target: { value: "-15.5" } });

        expect(screen.getByLabelText("Length (calendar units)")).toHaveProperty(
          "value",
          "3.5",
        );
        fireEvent.click(saveButton());
        expect(editing.onRecordJourney).toHaveBeenCalledWith(
          expect.objectContaining({ dateValue: -19, endDateValue: -15.5 }),
        );
      });

      it("keeps a cleared arrival empty and won't save without one", () => {
        renderViewer(editingHandlers(), plainView());

        startLukesJourney();
        endAtYavin();
        fireEvent.change(screen.getByLabelText("Length (calendar units)"), {
          target: { value: "2" },
        });
        expect(arrivesField().value).toBe("-17");
        fireEvent.change(arrivesField(), { target: { value: "" } });

        expect(arrivesField().value).toBe("");
        expect(screen.getByLabelText("Length (calendar units)")).toHaveProperty(
          "value",
          "",
        );
        expect(saveButton().hasAttribute("disabled")).toBe(true);
      });
    });

    describe("in a standard calendar", () => {
      // Luke is on Tatooine from the start of 2024.
      const standardView = () => {
        const view = mapFixture();
        view.calendar = {
          ...view.calendar,
          timelineMode: "standard",
          timelineLabelSuffix: null,
          timelineBeforeZeroSuffix: null,
        };
        view.range = { start: 2024, end: 2025 };
        view.eras = [];
        view.events = [];
        view.scenes = [];
        view.visits = [
          {
            entityId: "luke",
            locationId: "tatooine",
            at: 2024,
            source: { kind: "event", id: "e-start" },
            journey: null,
          },
        ];
        return view;
      };

      const typeDate = (field: HTMLInputElement, text: string) => {
        fireEvent.change(field, { target: { value: text } });
        fireEvent.blur(field);
      };

      it("arrives a typed number of days after leaving", () => {
        const editing = editingHandlers();
        renderViewer(editing, standardView());

        startLukesJourney();
        endAtYavin();
        fireEvent.change(screen.getByLabelText("Length (days)"), {
          target: { value: "9" },
        });
        fireEvent.click(saveButton());

        expect(editing.onRecordJourney).toHaveBeenCalledWith(
          expect.objectContaining({
            date: "2024-01-01",
            endDate: "2024-01-10",
          }),
        );
      });

      it("arrives on a typed date and works out the days", () => {
        const editing = editingHandlers();
        renderViewer(editing, standardView());

        startLukesJourney();
        endAtYavin();
        typeDate(arrivesField(), "2024-02-01");

        expect(screen.getByLabelText("Length (days)")).toHaveProperty(
          "value",
          "31",
        );
        fireEvent.click(saveButton());
        expect(editing.onRecordJourney).toHaveBeenCalledWith(
          expect.objectContaining({
            date: "2024-01-01",
            endDate: "2024-02-01",
          }),
        );
      });

      it("won't save once the arrival date is cleared", () => {
        renderViewer(editingHandlers(), standardView());

        startLukesJourney();
        endAtYavin();
        typeDate(arrivesField(), "2024-02-01");
        typeDate(arrivesField(), "");

        expect(arrivesField().value).toBe("");
        expect(screen.getByLabelText("Length (days)")).toHaveProperty(
          "value",
          "",
        );
        expect(saveButton().hasAttribute("disabled")).toBe(true);
      });
    });

    it("starts with no leaving date on a map with no timeline", () => {
      const view = mapFixture();
      view.range = null;
      renderViewer(editingHandlers(), view);

      fireEvent.click(screen.getByRole("button", { name: "Record a journey" }));

      expect(screen.getByLabelText("Leaves")).toHaveProperty("value", "");
    });

    describe("with other tools", () => {
      const scaledView = () => {
        const view = mapFixture();
        view.map.distanceAcross = 100;
        view.map.distanceUnit = "leagues";
        return view;
      };

      it("keeps a journey in progress and holds back the other tools until it ends", () => {
        renderViewer(editingHandlers(), scaledView(), true);

        startLukesJourney();
        clickMap(400, 100);

        for (const name of ["Measure", "Set scale", "Draw route"]) {
          expect(
            screen.getByRole("button", { name }).hasAttribute("disabled"),
          ).toBe(true);
        }
        expect(
          within(screen.getByRole("region", { name: "Distance" })).getByText(
            "Save or cancel the journey first.",
          ),
        ).toBeTruthy();
        const journey = within(
          screen.getByRole("region", { name: "Record a journey" }),
        );
        expect(journey.getByText(/From/).textContent).toContain("Tatooine");

        fireEvent.click(journey.getByRole("button", { name: "Close" }));
        expect(
          screen
            .getByRole("button", { name: "Measure" })
            .hasAttribute("disabled"),
        ).toBe(false);
      });

      it("holds back journeys and measuring while a route is drawn", () => {
        renderViewer(editingHandlers(), scaledView());

        fireEvent.click(screen.getByRole("button", { name: "Draw route" }));

        for (const name of ["Record a journey", "Measure", "Set scale"]) {
          expect(
            screen.getByRole("button", { name }).hasAttribute("disabled"),
          ).toBe(true);
        }
      });

      it("stops placing a location when a journey starts", () => {
        renderViewer(editingHandlers(), mapFixture(), true);

        choose("Choose a location...", "Dagobah");
        expect(screen.getByText(/Click the map to place/)).toBeTruthy();
        fireEvent.click(
          screen.getByRole("button", { name: "Record a journey" }),
        );

        expect(screen.queryByText(/Click the map to place/)).toBeNull();
      });
    });

    it("draws a traveler on the way along the journey's own route", () => {
      const view = mapFixture();
      view.events.push({
        id: "e-journey",
        name: "Journey to Yavin 4",
        start: 1,
        end: 3,
        significance: "minor",
        eraId: null,
        locationId: "yavin",
        fromLocationId: "tatooine",
        entityIds: ["han"],
      });
      view.visits.push(
        {
          entityId: "han",
          locationId: "tatooine",
          at: 1,
          source: { kind: "event", id: "e-journey" },
          journey: { toLocationId: "yavin", arrives: 3 },
        },
        {
          entityId: "han",
          locationId: "yavin",
          at: 3,
          source: { kind: "event", id: "e-journey" },
          journey: null,
        },
      );
      // Up the west edge, then east along the top: 600 then 1200 pixels.
      view.routes.push({
        id: "route-han",
        fromEntityId: "tatooine",
        toEntityId: "yavin",
        name: null,
        waypoints: [{ x: 0.2, y: 0.2 }],
        eventId: "e-journey",
      });
      const { container } = renderViewer(undefined, view);

      // 42 steps of 0.5 reach 2 ABY, half way through the journey.
      stepForward(42);

      const marker =
        container.querySelector<HTMLElement>('[data-mover="Han"]')!;
      expect(parseFloat(marker.style.left)).toBeCloseTo(35);
      expect(parseFloat(marker.style.top)).toBeCloseTo(20);
      expect(
        within(screen.getByRole("region", { name: "Under way" })).getByText(
          "Journey to Yavin 4",
        ),
      ).toBeTruthy();
    });
  });

  describe("travelers on the way", () => {
    // 42 steps of 0.5 from 19 BBY reach 2 ABY, half way from Yavin 4 to
    // Tatooine.
    it("names who travels on each journey under way", () => {
      renderViewer(undefined, journeyFixture());
      stepForward(42);

      const underWay = within(
        screen.getByRole("region", { name: "Under way" }),
      );
      expect(underWay.getByText("The Kessel detour")).toBeTruthy();
      expect(underWay.getByText("Chewbacca, Han")).toBeTruthy();
    });

    it("lists travelers on the way in Who is where, ready to follow", () => {
      renderViewer(undefined, journeyFixture());
      stepForward(42);

      const group = whoIsWhere()
        .getByText("On the way to Tatooine")
        .closest("li")!;
      expect(
        within(group)
          .getAllByRole("checkbox")
          .map((box) => box.getAttribute("aria-label")),
      ).toEqual(["Show Chewbacca's path", "Show Han's path"]);
    });

    it("draws travelers on one journey as one marker that lists them", () => {
      const { container } = renderViewer(undefined, journeyFixture());
      stepForward(42);

      const markers = container.querySelectorAll("[data-mover]");
      expect(
        [...markers].map((marker) => marker.getAttribute("data-mover")),
      ).toEqual(["Chewbacca, Han"]);
      expect(
        within(screen.getByRole("list", { name: "On the way: Chewbacca, Han" }))
          .getAllByRole("listitem")
          .map((item) => item.textContent),
      ).toEqual(["Chewbacca", "Han"]);
    });
  });

  describe("what the map shows", () => {
    const toggle = (name: string) =>
      fireEvent.click(
        within(screen.getByRole("region", { name: "Show" })).getByRole(
          "checkbox",
          { name },
        ),
      );

    it("hides roads but keeps journeys' routes when Routes is off", () => {
      const { container } = renderViewer(undefined, journeyFixture());
      toggle("Routes");

      expect(
        [...container.querySelectorAll("[data-route]")].map((route) =>
          route.getAttribute("data-route"),
        ),
      ).toEqual(["route-run"]);
    });

    it("hides journeys' routes and travelers on the road when Journeys is off", () => {
      const { container } = renderViewer(undefined, journeyFixture());
      stepForward(42);
      toggle("Journeys");

      expect(
        [...container.querySelectorAll("[data-route]")].map((route) =>
          route.getAttribute("data-route"),
        ),
      ).toEqual(["route-dune-run"]);
      expect(container.querySelector("[data-mover]")).toBeNull();
    });

    it("keeps pins but hides their names when Place names is off", () => {
      renderViewer();
      toggle("Place names");

      const pin = screen.getByRole("button", { name: "Tatooine, 2 here" });
      expect(pin.textContent).toBe("");
    });

    it("hides who is at each pin and on the road when People's names is off", () => {
      const { container } = renderViewer(undefined, journeyFixture());
      stepForward(42);
      toggle("People's names");

      expect(screen.queryByRole("list", { name: "At Yavin 4" })).toBeNull();
      expect(container.querySelector("[data-moving]")).toBeNull();
      expect(container.querySelectorAll("[data-mover]")).toHaveLength(1);
    });

    it("remembers the choices for the map in this browser", () => {
      const { unmount } = renderViewer();
      toggle("Routes");
      toggle("People's names");
      unmount();

      renderViewer();

      const show = within(screen.getByRole("region", { name: "Show" }));
      expect(
        ["Routes", "Journeys", "Place names", "People's names"].map((name) =>
          show.getByRole("checkbox", { name }).getAttribute("aria-checked"),
        ),
      ).toEqual(["false", "true", "true", "false"]);
    });
  });

  describe("showing only chosen people", () => {
    it("shows only the chosen people at their places", () => {
      renderViewer();
      choose("Show only these people...", "Luke");

      expect(
        whoIsWhere()
          .getAllByLabelText(/'s path$/)
          .map((box) => box.getAttribute("aria-label")),
      ).toEqual(["Show Luke's path"]);
      expect(
        within(screen.getByRole("list", { name: "At Tatooine" }))
          .getAllByRole("listitem")
          .map((item) => item.textContent),
      ).toEqual(["Luke"]);
    });

    it("leaves out journeys without the chosen people and dims roads they don't travel", () => {
      const { container } = renderViewer(undefined, journeyFixture());
      stepForward(42);
      choose("Show only these people...", "Luke");

      expect(
        [...container.querySelectorAll("[data-route]")].map((route) => [
          route.getAttribute("data-route"),
          route.hasAttribute("data-dimmed"),
        ]),
      ).toEqual([["route-dune-run", true]]);
      expect(container.querySelector("[data-mover]")).toBeNull();
      expect(screen.queryByRole("region", { name: "Under way" })).toBeNull();
    });

    it("follows the chosen people's travels and shows everyone again when cleared", () => {
      renderViewer();
      choose("Show only these people...", "Luke");
      fireEvent.click(
        screen.getByRole("button", { name: "Follow their travels" }),
      );

      expect(
        within(screen.getByRole("list", { name: "Followed" })).getByText(
          "Luke",
        ),
      ).toBeTruthy();

      fireEvent.click(screen.getByRole("button", { name: "Show everyone" }));
      expect(
        whoIsWhere()
          .getAllByLabelText(/'s path$/)
          .map((box) => box.getAttribute("aria-label")),
      ).toEqual(["Show Luke's path", "Show Obi-Wan's path"]);
    });
  });

  describe("distances", () => {
    it("sets the scale from a line of known length", () => {
      const editing = editingHandlers();
      renderViewer(editing);

      fireEvent.click(screen.getByRole("button", { name: "Set scale" }));
      // Half the 2000-pixel width: 1000 pixels is 50 leagues.
      clickMap(0, 0);
      clickMap(400, 0);
      fireEvent.change(screen.getByLabelText("The line is"), {
        target: { value: "50" },
      });
      fireEvent.change(screen.getByLabelText("Unit"), {
        target: { value: "leagues" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Save scale" }));

      expect(editing.onSetScale).toHaveBeenCalledWith(100, "leagues");
    });

    it("stops the scale line at its second point and asks for its length", () => {
      renderViewer(editingHandlers());

      fireEvent.click(screen.getByRole("button", { name: "Set scale" }));
      clickMap(0, 0);
      clickMap(400, 0);
      const line = screen.getByTestId("route-draft");
      const drawn = line.getAttribute("points");
      fireEvent.pointerMove(screen.getByTestId("map-frame"), {
        pointerId: 1,
        clientX: 200,
        clientY: 300,
      });
      clickMap(200, 300);

      expect(screen.getByTestId("route-draft").getAttribute("points")).toBe(
        drawn,
      );
      expect(drawn?.trim().split(/\s+/)).toHaveLength(2);
      expect(document.activeElement).toBe(screen.getByLabelText("The line is"));
    });

    it("measures along clicked points on a map with a scale", () => {
      const view = mapFixture();
      view.map.distanceAcross = 100;
      view.map.distanceUnit = "leagues";
      renderViewer(undefined, view);

      fireEvent.click(screen.getByRole("button", { name: "Measure" }));
      clickMap(0, 0);
      clickMap(400, 0);
      clickMap(400, 200);

      // 1000 pixels across, then 500 down, of a 2000-pixel width.
      expect(
        within(screen.getByRole("region", { name: "Measure" })).getByText(
          "75 leagues",
        ),
      ).toBeTruthy();
    });

    it("offers no measuring on a map without a scale", () => {
      renderViewer();

      expect(screen.queryByRole("button", { name: "Measure" })).toBeNull();
      expect(screen.queryByRole("region", { name: "Distance" })).toBeNull();
    });
  });

  it("draws a waypoint as a dot instead of a pin", () => {
    const view = mapFixture();
    view.pins[0]!.waypoint = true;
    const { container } = renderViewer(undefined, view);

    expect(
      container
        .querySelector('[data-pin="Death Star"]')
        ?.hasAttribute("data-waypoint"),
    ).toBe(true);
    expect(
      container
        .querySelector('[data-pin="Tatooine"]')
        ?.hasAttribute("data-waypoint"),
    ).toBe(false);
  });
});
