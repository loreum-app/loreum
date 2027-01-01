import { PerspectiveCamera, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import type { Vec3 } from "@/lib/galaxy/layout";
import {
  createCameraHold,
  createSizeWatch,
  distanceLimit,
  flightEnd,
  flightPlace,
  framedDistance,
  inFreeArea,
  locateMove,
  planFlight,
  zoomedDistance,
  zoomLimitAt,
  type CameraPlace,
  type ViewSize,
} from "./camera-moves";

const canvas = { width: 800, height: 800 };
/** The whole canvas except a 200 px panel on the left. */
const besidePanel = { left: 200, top: 0, right: 800, bottom: 800 };

/**
 * A camera at (0, 0, 100) looking at the origin. Its 90 degree view is 200
 * units across there, so a unit is 4 px and the origin is at (400, 400).
 */
function cameraAt(position: Vec3 = [0, 0, 100]) {
  const camera = new PerspectiveCamera(90, 1, 1, 6000);
  camera.position.set(...position);
  camera.lookAt(0, 0, 0);
  return camera;
}

const place = (target: Vec3, offset: Vec3): CameraPlace => ({
  target: new Vector3(...target),
  offset: new Vector3(...offset),
});
const rounded = ({ target, offset }: CameraPlace) =>
  [target, offset].map((v) => v.toArray().map((n) => Math.round(n) + 0));

describe("framing distances", () => {
  it("frames a view from as far as it needs, between its least distance and 4000", () => {
    expect(
      [100, 2000, 9000].map((needed) => framedDistance(needed, 300)),
    ).toEqual([300, 2000, 4000]);
  });

  it("lets the camera back away to 1600, or one zoom step past a view framed from further", () => {
    expect([560, 1500, 2400].map(distanceLimit)).toEqual([1600, 2000, 3200]);
  });
});

describe("zoom steps", () => {
  it("moves in to three quarters of the distance, and back out by the same", () => {
    expect(zoomedDistance(800, 1, 1600)).toBe(600);
    expect(zoomedDistance(800, 2, 1600)).toBe(450);
    expect(zoomedDistance(600, -1, 1600)).toBe(800);
  });

  it("stops at the closest distance and at the limit", () => {
    expect(zoomedDistance(90, 1, 1600)).toBe(80);
    expect(zoomedDistance(1500, -1, 1600)).toBe(1600);
    expect(zoomedDistance(1500, -1, 3200)).toBe(2000);
  });

  it("reports which way the camera can't go any further", () => {
    expect(
      [80, 80.4, 81, 1599, 1599.6, 1600].map((d) => zoomLimitAt(d, 1600)),
    ).toEqual(["in", "in", null, null, "out", "out"]);
  });
});

describe("a camera flight", () => {
  const from = place([0, 0, 0], [0, 0, 100]);
  const to = place([10, 0, 0], [200, 0, 0]);

  it("goes from where the camera is to where it was sent", () => {
    const flight = planFlight(from, to);
    const at = (t: number) =>
      rounded(flightPlace({ ...flight, t }, place([0, 0, 0], [0, 0, 0])));
    expect(at(0)).toEqual([
      [0, 0, 0],
      [0, 0, 100],
    ]);
    expect(at(1)).toEqual([
      [10, 0, 0],
      [200, 0, 0],
    ]);
  });

  it("swings around the point it looks at when it goes to the opposite side", () => {
    const flight = planFlight(from, place([0, 0, 0], [0, 0, -100]));
    const out = place([0, 0, 0], [0, 0, 0]);
    for (const t of [0.1, 0.2, 0.4, 0.8]) {
      expect(flightPlace({ ...flight, t }, out).offset.length()).toBeCloseTo(
        100,
        6,
      );
    }
  });

  it("ends where it was sent however far along it is, so quick zoom steps add up", () => {
    const flight = { ...planFlight(from, to), t: 0.3 };
    const now = {
      target: new Vector3(3, 0, 0),
      position: new Vector3(50, 0, 80),
    };
    expect(rounded(flightEnd(flight, now))).toEqual([
      [10, 0, 0],
      [200, 0, 0],
    ]);
    expect(flight.t).toBe(0.3);
  });

  it("ends where the camera already is when there is no flight", () => {
    const now = {
      target: new Vector3(3, 0, 0),
      position: new Vector3(53, 0, 80),
    };
    expect(rounded(flightEnd(null, now))).toEqual([
      [3, 0, 0],
      [50, 0, 80],
    ]);
  });
});

describe("inFreeArea", () => {
  const seen = (position: Vec3) =>
    inFreeArea(position, cameraAt(), canvas, besidePanel);

  it("finds a point in the area the panels leave free", () => {
    expect(seen([0, 0, 0])).toBe(true);
    expect(seen([-45, 0, 0])).toBe(true);
  });

  it("leaves out a point under a panel", () => {
    expect(seen([-55, 0, 0])).toBe(false);
  });

  it("leaves out points past each edge of the canvas and behind the camera", () => {
    expect(
      (
        [
          [105, 0, 0],
          [0, 105, 0],
          [0, -105, 0],
          [0, 0, 200],
        ] as Vec3[]
      ).map(seen),
    ).toEqual([false, false, false, false]);
  });
});

describe("locateMove", () => {
  const move = (position: Vec3) =>
    locateMove(
      { position, radius: 10 },
      cameraAt(),
      canvas,
      besidePanel,
      { x: 40, y: 30 },
      240,
    );

  it("leaves the camera alone when the entity can already be seen", () => {
    expect(move([20, 10, 0])).toBeNull();
  });

  it.each<[string, Vec3]>([
    ["under a panel", [-70, 0, 0]],
    ["outside the canvas", [300, 40, 0]],
    ["behind the camera", [30, 0, 400]],
  ])("brings an entity %s into view", (_, position) => {
    const offset = move(position)!;
    expect(Math.hypot(...offset)).toBeGreaterThanOrEqual(240 - 1e-6);
    // The view is centred in the free area, so its middle 600 px are free.
    const centred = { left: 100, top: 0, right: 700, bottom: 800 };
    expect(inFreeArea(position, cameraAt(offset), canvas, centred)).toBe(true);
  });
});

describe("createCameraHold", () => {
  it("holds the view once the reader drags or scrolls it, and after they let go", () => {
    const hold = createCameraHold();
    hold.pressed();
    hold.moved();
    hold.released();
    expect(hold.held).toBe(true);
  });

  it("doesn't hold the view for a tap or for a move Loreum makes", () => {
    const hold = createCameraHold();
    hold.pressed();
    hold.released();
    hold.moved();
    expect(hold.held).toBe(false);
  });

  it("holds the view after a zoom step or Locate, until Loreum frames it again", () => {
    const hold = createCameraHold();
    hold.take();
    expect(hold.held).toBe(true);
    hold.framed();
    expect(hold.held).toBe(false);
  });
});

describe("createSizeWatch", () => {
  const desktop: ViewSize = { width: 900, height: 600, canvas: 800 };
  /** A watch on a view framed for `desktop`, with the size seen for a second. */
  function watching() {
    const watch = createSizeWatch();
    watch.framed(desktop);
    watch.due(desktop, 0);
    expect(watch.due(desktop, 1)).toBe(false);
    return watch;
  }

  it("asks for a new view once a changed size has rested, and only until it is framed", () => {
    const watch = watching();
    const wider = { ...desktop, width: 1200 };
    expect(watch.due({ ...desktop, width: 1100 }, 1.1)).toBe(false);
    expect(watch.due(wider, 1.2)).toBe(false);
    expect(watch.due(wider, 1.3)).toBe(false);
    expect(watch.due(wider, 1.4)).toBe(true);
    watch.framed(wider);
    expect(watch.due(wider, 1.5)).toBe(false);
  });

  it("notices a change in the free area's height and in the canvas alone", () => {
    for (const changed of [
      { ...desktop, height: 500 },
      { ...desktop, canvas: 700 },
    ]) {
      const watch = watching();
      watch.due(changed, 2);
      expect(watch.due(changed, 3)).toBe(true);
    }
  });

  it("ignores a change of a line of text", () => {
    const watch = watching();
    const shorter = { ...desktop, height: 580 };
    watch.due(shorter, 2);
    expect(watch.due(shorter, 3)).toBe(false);
  });

  it("waits while a drawer covers the map", () => {
    const watch = watching();
    const covered = { ...desktop, height: 40 };
    watch.due(covered, 2);
    expect(watch.due(covered, 3)).toBe(false);
  });
});
