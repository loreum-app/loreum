import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mapFixture } from "@/lib/maps/test-fixtures";
import { MapViewer, type MapEditing } from "./map-viewer";

// jsdom has no layout; the map frame and image are given a size so the
// canvas fits the 2000 x 1000 image into an 800 x 400 frame.
beforeEach(() => {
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
    const editing: MapEditing = {
      locations: [
        { id: "tatooine", name: "Tatooine", slug: "tatooine" },
        { id: "dagobah", name: "Dagobah", slug: "dagobah" },
      ],
      onPlace: vi.fn(),
      onMove: vi.fn(),
      onRemove: vi.fn(),
    };
    renderViewer(editing);

    fireEvent.click(screen.getByRole("button", { name: "Tatooine, 2 here" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove pin" }));

    expect(editing.onRemove).toHaveBeenCalledWith("tatooine");
    expect(
      screen.getByRole("region", { name: "Place a location" }),
    ).toBeTruthy();
  });
});
