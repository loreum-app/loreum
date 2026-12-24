import { describe, expect, it } from "vitest";
import type { MapPoint, MapRegion } from "@loreum/types";
import {
  addShape,
  canRemoveShape,
  cornersToStartFrom,
  grabCorner,
  moveCorners,
  regionInput,
  regionsChangingWith,
  removeCorner,
  restartShape,
  shapeAt,
  type RegionHandle,
} from "./region-shapes";
import {
  ALDERMARK_CORNERS,
  atEvent,
  onDate,
  REACH_CORNERS,
  region,
  shape,
  SHARED_BOTTOM,
  SHARED_TOP,
} from "./region-fixtures";

const size = { width: 2000, height: 1000 };
const SIEGE = atEvent("siege", "The siege");
const TREATY = atEvent("treaty", "The treaty");
const MOVED: MapPoint = { x: 0.35, y: 0.15 };

const drag = (
  regions: MapRegion[],
  regionId: string,
  handle: RegionHandle,
  point: MapPoint,
  linked = true,
) => {
  const grabbed = grabCorner(regions, regionId, handle, linked, size);
  return moveCorners(grabbed.regions, grabbed.targets, point);
};
const bordersOf = (regions: MapRegion[], id: string) =>
  regions
    .find((candidate) => candidate.id === id)!
    .shapes.map(({ start, points }) => [
      start?.eventName ?? start?.dateValue ?? "the start",
      points,
    ]);

const [, aldermarkTopRight] = ALDERMARK_CORNERS;
const REACH_MOVED = [MOVED, ...REACH_CORNERS.slice(1)];
const ALDERMARK_MOVED = [
  ALDERMARK_CORNERS[0]!,
  MOVED,
  ...ALDERMARK_CORNERS.slice(2),
];

/** Aldermark changes at the siege and the treaty; The Reach never does. */
function kingdoms(): MapRegion[] {
  return [
    region("aldermark", "Aldermark", [
      shape("a1", ALDERMARK_CORNERS),
      shape("a2", ALDERMARK_CORNERS, SIEGE, 430),
      shape("a3", ALDERMARK_CORNERS, TREATY, 461),
    ]),
    region("reach", "The Reach", [shape("r1", REACH_CORNERS)]),
  ];
}

describe("the shape at a time", () => {
  it("is the last one to start at or before it", () => {
    const [aldermark] = kingdoms();
    expect(shapeAt(aldermark!, 429)?.id).toBe("a1");
    expect(shapeAt(aldermark!, 430)?.id).toBe("a2");
    expect(shapeAt(aldermark!, 900)?.id).toBe("a3");
  });

  it("is none before a region's first start, and never one that can't be placed", () => {
    const late = region("late", "Late", [
      shape("s1", ALDERMARK_CORNERS, SIEGE, 430),
      shape("s2", ALDERMARK_CORNERS, TREATY, null),
    ]);
    expect(shapeAt(late, 429)).toBeUndefined();
    expect(shapeAt(late, 900)?.id).toBe("s1");
  });
});

describe("moving a shared corner", () => {
  it("moves it in the neighbor only from the edited shape's start to its end", () => {
    const moved = drag(
      kingdoms(),
      "aldermark",
      { kind: "corner", shapeId: "a2", index: 1 },
      MOVED,
    );

    expect(bordersOf(moved, "aldermark")).toEqual([
      ["the start", ALDERMARK_CORNERS],
      ["The siege", ALDERMARK_MOVED],
      ["The treaty", ALDERMARK_CORNERS],
    ]);
    expect(bordersOf(moved, "reach")).toEqual([
      ["the start", REACH_CORNERS],
      ["The siege", REACH_MOVED],
      ["The treaty", REACH_CORNERS],
    ]);
  });

  it("moves it in the neighbor from the start when the first shape is edited", () => {
    const moved = drag(
      kingdoms(),
      "aldermark",
      { kind: "corner", shapeId: "a1", index: 1 },
      MOVED,
    );

    expect(bordersOf(moved, "reach")).toEqual([
      ["the start", REACH_MOVED],
      ["The siege", REACH_CORNERS],
    ]);
  });

  it("moves it in every shape the neighbor has during the span", () => {
    const [aldermark, reach] = kingdoms();
    const farther = [...REACH_CORNERS];
    farther[1] = { x: 0.6, y: 0.2 };
    const moved = drag(
      [aldermark!, addShape(reach!, { start: onDate(440), at: 440 }, farther)],
      "aldermark",
      { kind: "corner", shapeId: "a2", index: 1 },
      MOVED,
    );

    expect(bordersOf(moved, "reach")).toEqual([
      ["the start", REACH_CORNERS],
      ["The siege", REACH_MOVED],
      [440, [MOVED, ...farther.slice(1)]],
      ["The treaty", farther],
    ]);
  });

  it("uses the neighbor's own change when one already starts at that moment", () => {
    const [aldermark, reach] = kingdoms();
    const moved = drag(
      [
        aldermark!,
        addShape(reach!, { start: onDate(430), at: 430 }, REACH_CORNERS),
      ],
      "aldermark",
      { kind: "corner", shapeId: "a2", index: 1 },
      MOVED,
    );

    expect(bordersOf(moved, "reach")).toEqual([
      ["the start", REACH_CORNERS],
      [430, REACH_MOVED],
      ["The treaty", REACH_CORNERS],
    ]);
  });

  it("leaves the neighbor alone when shared borders don't move together", () => {
    const before = kingdoms();
    const moved = drag(
      before,
      "aldermark",
      { kind: "corner", shapeId: "a2", index: 1 },
      MOVED,
      false,
    );
    expect(moved[1]).toBe(before[1]);
  });

  it("leaves alone a neighbor that has the corner only at other times", () => {
    const [aldermark] = kingdoms();
    const away = REACH_CORNERS.map(({ x, y }) => ({ x: x + 0.2, y }));
    const reach = region("reach", "The Reach", [
      shape("r1", REACH_CORNERS),
      shape("r2", away, SIEGE, 430),
    ]);
    const moved = drag(
      [aldermark!, reach],
      "aldermark",
      { kind: "corner", shapeId: "a2", index: 1 },
      MOVED,
    );
    expect(moved[1]).toBe(reach);
  });

  it("gives the neighbor a corner where only the selected region had one", () => {
    // The Reach's left side runs straight past Aldermark's extra corner.
    const middle = { x: 0.3, y: 0.4 };
    const regions = [
      region("aldermark", "Aldermark", [
        shape("a1", [
          ...ALDERMARK_CORNERS.slice(0, 2),
          middle,
          ...ALDERMARK_CORNERS.slice(2),
        ]),
      ]),
      region("reach", "The Reach", [shape("r1", REACH_CORNERS)]),
    ];
    const point = { x: 0.34, y: 0.41 };
    const moved = drag(
      regions,
      "aldermark",
      { kind: "corner", shapeId: "a1", index: 2 },
      point,
    );
    expect(moved[1]!.shapes[0]!.points).toEqual([...REACH_CORNERS, point]);
  });
});

describe("adding a corner to a side", () => {
  it("adds the same corner to the neighbor along a shared border", () => {
    const point = { x: 0.3333333333333333, y: 0.4142135623730951 };
    const moved = drag(
      kingdoms(),
      "aldermark",
      { kind: "side", shapeId: "a3", index: 1 },
      point,
    );

    expect(moved[0]!.shapes[2]!.points).toEqual([
      ...ALDERMARK_CORNERS.slice(0, 2),
      point,
      ...ALDERMARK_CORNERS.slice(2),
    ]);
    expect(bordersOf(moved, "reach")).toEqual([
      ["the start", REACH_CORNERS],
      ["The treaty", [...REACH_CORNERS, point]],
    ]);
  });

  it("changes only the selected region on a side nobody shares", () => {
    const before = kingdoms();
    const moved = drag(
      before,
      "aldermark",
      { kind: "side", shapeId: "a1", index: 0 },
      { x: 0.2, y: 0.1 },
    );
    expect(moved[0]!.shapes[0]!.points).toHaveLength(5);
    expect(moved[1]).toBe(before[1]);
  });
});

describe("removing a corner", () => {
  const middle = { x: 0.32, y: 0.4 };
  const bent = (): MapRegion[] => [
    region("aldermark", "Aldermark", [
      shape("a1", [
        ...ALDERMARK_CORNERS.slice(0, 2),
        middle,
        ...ALDERMARK_CORNERS.slice(2),
      ]),
    ]),
    region("reach", "The Reach", [shape("r1", [...REACH_CORNERS, middle])]),
  ];

  it("removes it from the neighbor too when both sides of it are shared", () => {
    const result = removeCorner(
      bent(),
      "aldermark",
      { shapeId: "a1", index: 2 },
      true,
      size,
    );
    expect(result.map(({ shapes }) => shapes[0]!.points)).toEqual([
      ALDERMARK_CORNERS,
      REACH_CORNERS,
    ]);
  });

  it("keeps the neighbor's corner where the two borders part", () => {
    const before = bent();
    const result = removeCorner(
      before,
      "aldermark",
      { shapeId: "a1", index: 1 },
      true,
      size,
    );
    expect(result[0]!.shapes[0]!.points).not.toContainEqual(SHARED_TOP);
    expect(result[1]).toBe(before[1]);
  });

  it("keeps the last three corners", () => {
    const triangle = [
      region("t", "Triangle", [shape("t1", ALDERMARK_CORNERS.slice(0, 3))]),
    ];
    expect(
      removeCorner(triangle, "t", { shapeId: "t1", index: 0 }, true, size),
    ).toEqual(triangle);
  });
});

describe("changing borders over time", () => {
  it("starts a change from the last corners the region had", () => {
    const gone = region("gone", "Gone", [
      shape("s1", ALDERMARK_CORNERS),
      shape("s2", [], SIEGE, 430),
    ]);
    expect(cornersToStartFrom(gone, 461)).toEqual(ALDERMARK_CORNERS);
  });

  it("starts a change before the region appears from its first corners", () => {
    const late = region("late", "Late", [
      shape("s1", REACH_CORNERS, SIEGE, 430),
    ]);
    expect(cornersToStartFrom(late, 400)).toEqual(REACH_CORNERS);
  });

  it("keeps the first shape, and one the region has no corners without", () => {
    const [aldermark] = kingdoms();
    const [first, second] = aldermark!.shapes;
    expect(canRemoveShape(aldermark!, first!)).toBe(false);
    expect(canRemoveShape(aldermark!, second!)).toBe(true);

    const appears = region("r", "R", [
      shape("s1", []),
      shape("s2", ALDERMARK_CORNERS, SIEGE, 430),
    ]);
    expect(canRemoveShape(appears, appears.shapes[1]!)).toBe(false);
  });

  it("moves a shape among the others when its start changes", () => {
    const [aldermark] = kingdoms();
    expect(
      restartShape(aldermark!, "a2", {
        start: onDate(500),
        at: 500,
      }).shapes.map(({ id }) => id),
    ).toEqual(["a1", "a3", "a2"]);
  });
});

describe("regions that change together", () => {
  const changingAt = (start: ReturnType<typeof onDate>, at: number) =>
    region("reach", "The Reach", [
      shape("r1", REACH_CORNERS),
      shape("r2", REACH_CORNERS, start, at),
    ]);
  const together = (reach: MapRegion) => {
    const [aldermark] = kingdoms();
    return regionsChangingWith(
      [aldermark!, reach],
      "aldermark",
      aldermark!.shapes[1]!,
      size,
    ).map(({ region: { name }, shape: { id } }) => [name, id]);
  };

  it("are those that share a corner and change at the same event", () => {
    expect(together(changingAt(SIEGE, 430))).toEqual([["The Reach", "r2"]]);
  });

  it("are not those that change at the same moment for another reason", () => {
    expect(together(changingAt(onDate(430), 430))).toEqual([]);
    expect(together(changingAt(TREATY, 430))).toEqual([]);
  });

  it("are not those whose first borders start then", () => {
    expect(
      together(
        region("reach", "The Reach", [shape("r1", REACH_CORNERS, SIEGE, 430)]),
      ),
    ).toEqual([]);
  });
});

describe("what a save sends", () => {
  it("sends only the shapes' ids for those that didn't change", () => {
    const stored = kingdoms();
    const moved = drag(
      stored,
      "aldermark",
      { kind: "corner", shapeId: "a2", index: 1 },
      MOVED,
    );

    expect(regionInput(stored[0]!, moved[0]!)).toEqual({
      id: "aldermark",
      shapes: [
        { id: "a1" },
        { id: "a2", points: ALDERMARK_MOVED },
        { id: "a3" },
      ],
    });
    expect(regionInput(stored[1]!, moved[1]!)).toEqual({
      id: "reach",
      shapes: [
        { id: "r1" },
        { points: REACH_MOVED, start: { eventId: "siege" } },
        { points: REACH_CORNERS, start: { eventId: "treaty" } },
      ],
    });
  });

  it("sends nothing for a region put back as it was", () => {
    const stored = kingdoms();
    const handle = { kind: "corner", shapeId: "a2", index: 1 } as const;
    const moved = drag(stored, "aldermark", handle, MOVED, false);
    const back = drag(moved, "aldermark", handle, aldermarkTopRight!, false);
    expect(regionInput(stored[0]!, back[0]!)).toBeNull();
  });

  it("leaves out the start of a shape whose event was deleted", () => {
    const orphan = region("r", "R", [
      shape("s1", REACH_CORNERS),
      shape("s2", REACH_CORNERS, { ...onDate(430), needsEvent: true }, 430),
    ]);
    expect(regionInput(orphan, { ...orphan, name: "Renamed" })).toEqual({
      id: "r",
      name: "Renamed",
    });
  });

  it("sends a shape that someone else removed meanwhile as a new one", () => {
    const stored = region("r", "R", [
      shape("s1", ALDERMARK_CORNERS),
      shape("s2", REACH_CORNERS, onDate(430), 430),
    ]);
    const latest = { ...stored, shapes: stored.shapes.slice(0, 1) };
    const changed = {
      ...stored,
      shapes: [shape("s1", ALDERMARK_MOVED), stored.shapes[1]!],
    };
    expect(regionInput(stored, changed, latest)).toEqual({
      id: "r",
      shapes: [
        { id: "s1", points: ALDERMARK_MOVED },
        { points: REACH_CORNERS, start: { dateValue: 430 } },
      ],
    });
  });

  it("leaves borders changed meanwhile alone when only the name changed here", () => {
    const stored = region("r", "R", [shape("s1", ALDERMARK_CORNERS)], {
      shapesVersion: "v1",
    });
    const latest = {
      ...stored,
      shapes: [shape("s1", REACH_CORNERS)],
      shapesVersion: "v2",
    };
    expect(regionInput(stored, { ...stored, name: "Renamed" }, latest)).toEqual(
      { id: "r", name: "Renamed" },
    );
  });

  it("replaces borders changed meanwhile, naming the version they have now", () => {
    const stored = region(
      "r",
      "R",
      [shape("s1", ALDERMARK_CORNERS), shape("s2", REACH_CORNERS, SIEGE, 430)],
      { shapesVersion: "v1" },
    );
    const latest = {
      ...stored,
      shapes: [
        shape("s1", REACH_CORNERS),
        shape("s2", REACH_CORNERS, { ...onDate(430), needsEvent: true }, 430),
      ],
      shapesVersion: "v2",
    };
    const changed = {
      ...stored,
      shapes: [stored.shapes[0]!, shape("s2", ALDERMARK_MOVED, SIEGE, 430)],
    };
    expect(regionInput(stored, changed, latest)).toEqual({
      id: "r",
      shapesVersion: "v2",
      shapes: [
        { id: "s1", points: ALDERMARK_CORNERS },
        { id: "s2", points: ALDERMARK_MOVED },
      ],
    });
  });

  it("puts back a start that was changed meanwhile, along with the corners", () => {
    const stored = region("r", "R", [shape("s1", REACH_CORNERS, SIEGE, 430)]);
    const latest = {
      ...stored,
      shapes: [shape("s1", REACH_CORNERS, TREATY, 440)],
    };
    const changed = {
      ...stored,
      shapes: [shape("s1", ALDERMARK_CORNERS, SIEGE, 430)],
    };
    expect(regionInput(stored, changed, latest)).toEqual({
      id: "r",
      shapes: [
        { id: "s1", points: ALDERMARK_CORNERS, start: { eventId: "siege" } },
      ],
    });
  });

  it("keeps the link to an event whose delete was undone meanwhile", () => {
    const stored = region("r", "R", [
      shape("s1", REACH_CORNERS, { ...onDate(430), needsEvent: true }, 430),
    ]);
    const latest = {
      ...stored,
      shapes: [shape("s1", REACH_CORNERS, SIEGE, 430)],
    };
    const changed = {
      ...stored,
      shapes: [{ ...stored.shapes[0]!, points: ALDERMARK_CORNERS }],
    };
    expect(regionInput(stored, changed, latest)).toEqual({
      id: "r",
      shapes: [{ id: "s1", points: ALDERMARK_CORNERS }],
    });
  });

  it("sends all of a new region", () => {
    const drawn = region(
      "new-region",
      " Hollow Wood ",
      [shape("new-1", [SHARED_TOP, SHARED_BOTTOM, MOVED])],
      { layerId: "cult" },
    );
    expect(regionInput(null, drawn)).toEqual({
      name: "Hollow Wood",
      color: "orange",
      layerId: "cult",
      entitySlug: null,
      shapes: [{ points: [SHARED_TOP, SHARED_BOTTOM, MOVED], start: null }],
    });
  });
});
