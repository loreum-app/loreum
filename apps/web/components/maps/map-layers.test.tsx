import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MapView } from "@loreum/types";
import { UnsavedChangesDialog } from "@/components/unsaved-changes-dialog";
import { ALDERMARK_CORNERS, region, shape } from "@/lib/maps/region-fixtures";
import { mapFixture } from "@/lib/maps/test-fixtures";
import { MapViewer, type MapEditing } from "./map-viewer";
import { clickMap, editingHandlers, layOutMap } from "./test-helpers";

beforeEach(layOutMap);
afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

/**
 * The galaxy with Tatooine, the Dune Run, and a region on a layer called
 * Outer Rim, and an empty layer called Senate that starts hidden.
 */
function layeredView({ secret = false } = {}): MapView {
  const view = mapFixture();
  view.layers = [
    { id: "rim", name: "Outer Rim", shownAtFirst: true, secret },
    { id: "senate", name: "Senate", shownAtFirst: false, secret: false },
  ];
  view.pins.find((pin) => pin.entityId === "tatooine")!.layerId = "rim";
  view.routes[0]!.layerId = "rim";
  view.regions = [
    region("hutts", "Hutt Space", [shape("h1", ALDERMARK_CORNERS)], {
      layerId: "rim",
    }),
  ];
  return view;
}

function renderMap(view: MapView, editing?: MapEditing, movingPins = false) {
  return render(
    <>
      <MapViewer
        view={view}
        entityHref={(slug) => `/e/${slug}`}
        mapHref={(slug) => `/m/${slug}`}
        editing={editing}
        movingPins={movingPins}
      />
      <UnsavedChangesDialog />
    </>,
  );
}

const layers = () => within(screen.getByRole("region", { name: "Layers" }));
const pinNames = () =>
  [...document.querySelectorAll("[data-pin]")].map((pin) =>
    pin.getAttribute("data-pin"),
  );
const openSettings = (name: string) =>
  fireEvent.click(
    layers().getByRole("button", { name: `Settings for ${name}` }),
  );
const settings = (name: string) =>
  within(screen.getByRole("form", { name: `Settings for ${name}` }));

describe("a map's layers for a reader", () => {
  it("lists the base map and each layer with how much is on it", () => {
    renderMap(layeredView());

    expect(
      layers()
        .getAllByRole("listitem")
        .map((row) => row.textContent),
    ).toEqual(["Base map2", "Outer Rim3", "Senate0"]);
    expect(layers().getByRole("checkbox", { name: "Outer Rim" })).toBeChecked();
    expect(
      layers().getByRole("checkbox", { name: "Senate" }),
    ).not.toBeChecked();
  });

  it("hides a layer's pins, roads, and regions, and keeps the choice in this browser", () => {
    const { container, unmount } = renderMap(layeredView());
    expect(pinNames()).toContain("Tatooine");

    fireEvent.click(layers().getByRole("checkbox", { name: "Outer Rim" }));

    expect(pinNames()).toEqual(["Death Star", "Yavin 4"]);
    expect(container.querySelector("[data-route]")).toBeNull();
    expect(container.querySelector("[data-region]")).toBeNull();

    unmount();
    renderMap(layeredView());
    expect(pinNames()).toEqual(["Death Star", "Yavin 4"]);
  });

  it("offers nothing to change and marks nothing as secret", () => {
    renderMap(layeredView());

    expect(layers().queryAllByRole("button")).toEqual([]);
    expect(layers().queryByText("Secret")).toBeNull();
    expect(screen.queryByRole("region", { name: "Regions" })).toBeNull();
  });

  it("shows no layers list on a map without layers", () => {
    renderMap(mapFixture());
    expect(screen.queryByRole("region", { name: "Layers" })).toBeNull();
  });
});

describe("editing a map's layers", () => {
  it("adds a layer on Save and makes it the one new things go on", async () => {
    const editing = editingHandlers();
    const view = layeredView();
    const { rerender } = renderMap(view, editing, true);

    fireEvent.click(layers().getByRole("button", { name: "Add layer" }));
    const form = within(screen.getByRole("form", { name: "New layer" }));
    fireEvent.change(form.getByLabelText("Name"), {
      target: { value: "Smuggler runs" },
    });
    expect(editing.layers.onCreate).not.toHaveBeenCalled();
    fireEvent.click(form.getByRole("button", { name: "Save layer" }));

    await waitFor(() =>
      expect(editing.layers.onCreate).toHaveBeenCalledWith({
        name: "Smuggler runs",
        shownAtFirst: true,
      }),
    );
    rerender(
      <MapViewer
        view={{
          ...view,
          layers: [
            ...view.layers,
            { id: "new-layer", name: "Smuggler runs", shownAtFirst: true },
          ],
        }}
        entityHref={() => null}
        mapHref={() => ""}
        editing={editing}
        movingPins
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Choose a location..." }),
    );
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Dagobah",
      }),
    );
    clickMap(400, 200);
    expect(editing.onPlace).toHaveBeenCalledWith(
      "dagobah",
      0.5,
      0.5,
      "new-layer",
    );
  });

  it("asks before players can see a secret layer", async () => {
    const editing = editingHandlers();
    renderMap(layeredView({ secret: true }), editing);

    openSettings("Outer Rim");
    fireEvent.click(
      settings("Outer Rim").getByRole("checkbox", { name: "Secret" }),
    );
    fireEvent.click(
      settings("Outer Rim").getByRole("button", { name: "Save layer" }),
    );

    const question = within(
      screen.getByRole("dialog", { name: 'Show "Outer Rim" to your players?' }),
    );
    expect(editing.layers.onUpdate).not.toHaveBeenCalled();
    fireEvent.click(question.getByRole("button", { name: "Show to players" }));
    await waitFor(() =>
      expect(editing.layers.onUpdate).toHaveBeenCalledWith("rim", {
        name: "Outer Rim",
        shownAtFirst: true,
        secret: false,
      }),
    );
  });

  it("says what a deleted secret layer reveals, and deletes it once confirmed", async () => {
    const editing = editingHandlers();
    renderMap(layeredView({ secret: true }), editing);

    openSettings("Outer Rim");
    fireEvent.click(
      settings("Outer Rim").getByRole("button", { name: "Delete" }),
    );

    const question = within(
      screen.getByRole("dialog", { name: 'Delete "Outer Rim"?' }),
    );
    expect(
      question.getByText(
        "3 items move to the base map. Your players will be able to see them.",
      ),
    ).toBeTruthy();
    expect(editing.layers.onDelete).not.toHaveBeenCalled();
    fireEvent.click(question.getByRole("button", { name: "Delete layer" }));
    await waitFor(() =>
      expect(editing.layers.onDelete).toHaveBeenCalledWith("rim"),
    );
  });

  it("offers Secret only where the server allows it, or to undo it", () => {
    const editing = editingHandlers();
    editing.layers.offersSecret = false;
    renderMap(layeredView({ secret: true }), editing);

    openSettings("Senate");
    expect(
      settings("Senate").queryByRole("checkbox", { name: "Secret" }),
    ).toBeNull();
    openSettings("Outer Rim");
    expect(
      settings("Outer Rim").getByRole("checkbox", { name: "Secret" }),
    ).toBeChecked();
  });

  it("moves a layer among the others", () => {
    const editing = editingHandlers();
    renderMap(layeredView(), editing);

    openSettings("Senate");
    fireEvent.click(layers().getByRole("button", { name: "Move up" }));

    expect(editing.layers.onReorder).toHaveBeenCalledWith(["senate", "rim"]);
  });

  it("asks before a changed layer's settings close, and shows a refused save", async () => {
    const editing = editingHandlers();
    editing.layers.onUpdate = vi.fn(() =>
      Promise.reject(
        new Error('This map already has a layer called "Senate".'),
      ),
    );
    renderMap(layeredView(), editing);

    openSettings("Outer Rim");
    fireEvent.change(settings("Outer Rim").getByLabelText("Name"), {
      target: { value: "Senate" },
    });
    fireEvent.click(
      settings("Outer Rim").getByRole("button", { name: "Save layer" }),
    );
    expect((await screen.findByRole("alert")).textContent).toBe(
      'This map already has a layer called "Senate".',
    );

    openSettings("Senate");
    fireEvent.click(
      within(
        screen.getByRole("dialog", { name: "Discard changes?" }),
      ).getByRole("button", { name: "Discard" }),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("form", { name: "Settings for Senate" }),
      ).toBeTruthy(),
    );
  });

  it("moves an existing pin to another layer from its details", async () => {
    const editing = editingHandlers();
    renderMap(layeredView(), editing);

    fireEvent.click(screen.getByRole("button", { name: "Tatooine, 2 here" }));
    fireEvent.click(
      within(screen.getByRole("region", { name: "Tatooine" })).getByRole(
        "combobox",
        { name: "Layer" },
      ),
    );
    const option = await screen.findByRole("option", { name: "Base map" });
    // The list takes a mouse click only when it began on the option.
    fireEvent.pointerDown(option);
    fireEvent.click(option);

    expect(editing.onLayerPin).toHaveBeenCalledWith("tatooine", null);
  });
});
