import { fireEvent, screen } from "@testing-library/react";
import { vi } from "vitest";
import type { MapEditing } from "./map-viewer";

/**
 * jsdom has no layout or pointer capture. The map frame and image are given a
 * size, so the canvas fits the fixtures' 2000 x 1000 image into an 800 x 400
 * frame.
 */
export function layOutMap() {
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
}

export function editingHandlers(): MapEditing {
  return {
    locations: [
      { id: "tatooine", name: "Tatooine", slug: "tatooine" },
      { id: "dagobah", name: "Dagobah", slug: "dagobah" },
    ],
    onPlace: vi.fn(),
    onMove: vi.fn(),
    onRemove: vi.fn(),
    onLayerPin: vi.fn(),
    onDrawRoute: vi.fn(),
    onReshapeRoute: vi.fn(),
    onRenameRoute: vi.fn(),
    onDeleteRoute: vi.fn(),
    onLayerRoute: vi.fn(),
    travelerChoices: [
      { id: "han", slug: "han", name: "Han" },
      { id: "luke", slug: "luke", name: "Luke" },
      { id: "obi-wan", slug: "obi-wan", name: "Obi-Wan" },
    ],
    events: [
      {
        id: "e-yavin",
        name: "Battle of Yavin",
        start: { value: 0, written: null },
      },
    ],
    onRecordJourney: vi.fn(() => Promise.resolve(true)),
    onSetScale: vi.fn(),
    layers: {
      offersSecret: true,
      audience: "players",
      onCreate: vi.fn(() => Promise.resolve("new-layer")),
      onUpdate: vi.fn(() => Promise.resolve()),
      onReorder: vi.fn(() => Promise.resolve()),
      onDelete: vi.fn(() => Promise.resolve()),
    },
    regions: {
      owners: [],
      events: [],
      onSave: vi.fn(() => Promise.resolve()),
      onDelete: vi.fn(() => Promise.resolve()),
    },
  };
}

/** A press and release at one point of the frame: a click on the map. */
export function clickMap(clientX: number, clientY: number, altKey = false) {
  const frame = screen.getByTestId("map-frame");
  const at = { button: 0, pointerId: 1, clientX, clientY, altKey };
  fireEvent.pointerDown(frame, at);
  fireEvent.pointerUp(frame, at);
}
