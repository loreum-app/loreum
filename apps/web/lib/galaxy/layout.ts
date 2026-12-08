import {
  forceCenter,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  forceZ,
  type SimulationNodeDatum,
} from "d3-force-3d";
import { isActiveAt, otherEnd, pairKey, type GalaxyModel } from "./model";

/*
 * Where each entity sits in the galaxy. This is the only module that imports
 * d3-force-3d (the import-boundary test enforces it), and it runs in a Web
 * Worker through layout.worker.ts so a large world does not block the page.
 */

export type Vec3 = [number, number, number];

export interface LayoutInput {
  ids: string[];
  /** Each connected pair once; self-relationships are never drawn, so never listed. */
  links: [string, string][];
}

export interface LayoutOptions {
  seed: number;
  /** Positions from an earlier layout of this world; the simulation starts there and runs briefly. */
  warmStart?: Map<string, Vec3>;
}

/** The seed every world's layout uses, so a world looks the same on every visit. */
export const LAYOUT_SEED = 7;

const COLD_TICKS = 300;
const WARM_TICKS = 80;
// Low enough that a reheated layout keeps its shape (entities move a few
// units), high enough that new entities settle at their link length.
const WARM_ALPHA = 0.15;
// The charge, flattening, and gravity were tuned against the prototype's Star
// Wars data: compared with the prototype's own relaxation, they give a similar
// spread and link length with a thinner disc.
const CHARGE = -100;
const LINK_DISTANCE = 95;
// Pulls entities toward y = 0, flattening the cloud into a disc as the
// prototype's damping of vertical velocity does.
const FLATTEN = 0.08;
// A weak pull toward the centre axis, standing in for the prototype's central
// pull, so separate groups of entities do not drift apart.
const GRAVITY = 0.02;
const BELT_GAP = 80;
// The least horizontal distance between unconnected entities on the belts.
const BELT_SPACING = 40;
const BELT_STEP = 60;

/** The prototype's seeded generator (mulberry32): a uniform number in [0, 1). */
export function seededRandom(seed: number): () => number {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Every entity, and each pair of entities joined by at least one drawn relationship. */
export function layoutInput(model: GalaxyModel): LayoutInput {
  const links: [string, string][] = [];
  const seen = new Set<string>();
  for (const rel of model.drawn) {
    const key = pairKey(rel.sourceEntityId, rel.targetEntityId);
    if (seen.has(key)) continue;
    seen.add(key);
    links.push([rel.sourceEntityId, rel.targetEntityId]);
  }
  return { ids: model.payload.entities.map((e) => e.id), links };
}

/**
 * Identifies what the layout depends on: the set of entities and the set of
 * connected pairs, in any order. Labels, periods, and repeated relationships
 * between the same pair leave it unchanged. The cache stores it beside the
 * positions, and a different signature means the positions are out of date.
 */
export function layoutSignature(model: GalaxyModel): string {
  const { ids, links } = layoutInput(model);
  const canonical = JSON.stringify([
    [...ids].sort(),
    links.map(([a, b]) => pairKey(a, b)).sort(),
  ]);
  return `${ids.length}.${links.length}.${hash53(canonical)}`;
}

/** cyrb53: a fast 53-bit string hash, as 14 hex digits. Not cryptographic. */
function hash53(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0))
    .toString(16)
    .padStart(14, "0");
}

interface LayoutNode extends SimulationNodeDatum {
  id: string;
  x: number;
  y: number;
  z: number;
}

/**
 * Positions for every id, as a force layout of the connected entities with
 * the unconnected ones on a belt outside it. The result depends only on the
 * input, its order, the seed, and the warm start. With a warm start covering
 * at least half the connected entities, the simulation starts from those
 * positions and runs briefly, so existing entities barely move.
 */
export function computeLayout(
  input: LayoutInput,
  options: LayoutOptions,
): Map<string, Vec3> {
  const rand = seededRandom(options.seed);
  const linkedIds = new Set(input.links.flat());
  const linked = input.ids.filter((id) => linkedIds.has(id));
  const loners = input.ids.filter((id) => !linkedIds.has(id));

  const warmStart = options.warmStart ?? new Map<string, Vec3>();
  const warmCount = linked.filter((id) => warmStart.has(id)).length;
  const warm = linked.length > 0 && warmCount * 2 >= linked.length;

  const nodes = placeStart(linked, input.links, warm ? warmStart : null, rand);
  const simulation = forceSimulation<LayoutNode>(nodes, 3)
    .randomSource(rand)
    .force("charge", forceManyBody<LayoutNode>().strength(CHARGE))
    .force(
      "link",
      forceLink<LayoutNode, { source: string; target: string }>(
        input.links.map(([source, target]) => ({ source, target })),
      )
        .id((node) => node.id)
        .distance(LINK_DISTANCE),
    )
    .force("flatten", forceY<LayoutNode>().strength(FLATTEN))
    .force("gravityX", forceX<LayoutNode>().strength(GRAVITY))
    .force("gravityZ", forceZ<LayoutNode>().strength(GRAVITY))
    .stop();

  if (warm) {
    simulation
      .alpha(WARM_ALPHA)
      .alphaDecay(
        1 - Math.pow(simulation.alphaMin() / WARM_ALPHA, 1 / WARM_TICKS),
      )
      .tick(WARM_TICKS);
    // A warm run skips the centring force, which would shift the whole
    // layout whenever an entity is added, and translates the result so the
    // entities already placed keep their average position.
    anchorTo(nodes, warmStart);
  } else {
    simulation.force("center", forceCenter<LayoutNode>()).tick(COLD_TICKS);
  }

  const positions = new Map<string, Vec3>(
    nodes.map((n) => [n.id, [n.x, n.y, n.z]]),
  );
  placeOnBelt(loners, positions);
  return new Map(input.ids.map((id) => [id, positions.get(id)!]));
}

function placeStart(
  linked: string[],
  links: [string, string][],
  warmStart: Map<string, Vec3> | null,
  rand: () => number,
): LayoutNode[] {
  const neighbours = new Map<string, string[]>();
  const addNeighbour = (from: string, to: string) => {
    const list = neighbours.get(from);
    if (list) list.push(to);
    else neighbours.set(from, [to]);
  };
  for (const [a, b] of links) {
    addNeighbour(a, b);
    addNeighbour(b, a);
  }
  return linked.map((id) => {
    // Draw the cold start for every node, used or not, so the random sequence
    // and therefore the layout do not depend on which ids were cached.
    const cold: Vec3 = [
      (rand() - 0.5) * 300,
      (rand() - 0.5) * 120,
      (rand() - 0.5) * 300,
    ];
    const start = warmStart ? warmPosition(id, neighbours, warmStart) : null;
    const [x, y, z] = start ?? cold;
    return { id, x, y, z };
  });
}

/**
 * An entity's cached position or, for a new entity, one link length outward
 * from the cached entities it connects to, where it pushes them least. Null
 * when none of its connections were cached either.
 */
function warmPosition(
  id: string,
  neighbours: Map<string, string[]>,
  warmStart: Map<string, Vec3>,
): Vec3 | null {
  const cached = warmStart.get(id);
  if (cached) return cached;
  const placed = (neighbours.get(id) ?? []).flatMap((other) => {
    const position = warmStart.get(other);
    return position ? [position] : [];
  });
  if (placed.length === 0) return null;
  const centre = mean(placed);
  const length = Math.hypot(...centre);
  // Connections centred on the origin give no outward direction; any will do.
  const outward: Vec3 = length > 1 ? centre : [1, 0, 0];
  const scale = LINK_DISTANCE / Math.max(length, 1);
  return [
    centre[0] + outward[0] * scale,
    centre[1] + outward[1] * scale,
    centre[2] + outward[2] * scale,
  ];
}

function mean(points: Vec3[]): Vec3 {
  const sum: Vec3 = [0, 0, 0];
  for (const p of points) {
    sum[0] += p[0];
    sum[1] += p[1];
    sum[2] += p[2];
  }
  return [
    sum[0] / points.length,
    sum[1] / points.length,
    sum[2] / points.length,
  ];
}

function anchorTo(nodes: LayoutNode[], warmStart: Map<string, Vec3>): void {
  const kept = nodes.filter((n) => warmStart.has(n.id));
  const before = mean(kept.map((n) => warmStart.get(n.id)!));
  const after = mean(kept.map((n): Vec3 => [n.x, n.y, n.z]));
  for (const n of nodes) {
    n.x += before[0] - after[0];
    n.y += before[1] - after[1];
    n.z += before[2] - after[2];
  }
}

/** How many entities fit on a belt of this radius at least BELT_SPACING apart. */
function beltCapacity(radius: number): number {
  // The chord between neighbours is 2·r·sin(π/m); solving chord >= spacing for m.
  return Math.max(
    1,
    Math.floor(Math.PI / Math.asin(BELT_SPACING / 2 / radius)),
  );
}

/**
 * Unconnected entities go on belts outside every connected one, so they stay
 * findable without tangling the web. The first belt is BELT_GAP beyond the
 * outermost connected entity; when it is full, the rest go on further belts
 * BELT_STEP apart, so many unconnected entities widen the galaxy slowly.
 */
function placeOnBelt(loners: string[], positions: Map<string, Vec3>): void {
  let maxLinkedRadius = 0;
  for (const [x, y, z] of positions.values()) {
    maxLinkedRadius = Math.max(maxLinkedRadius, Math.hypot(x, y, z));
  }
  let radius = maxLinkedRadius + BELT_GAP;
  let placed = 0;
  while (placed < loners.length) {
    const count = Math.min(beltCapacity(radius), loners.length - placed);
    for (let j = 0; j < count; j++) {
      const i = placed + j;
      const angle = (j / count) * Math.PI * 2;
      positions.set(loners[i]!, [
        Math.cos(angle) * radius,
        -40 + Math.sin(i * 2.3) * 14,
        Math.sin(angle) * radius,
      ]);
    }
    placed += count;
    radius += BELT_STEP;
  }
}

/** What the page posts to the layout worker; maps travel as entry arrays. */
export interface LayoutRequest extends LayoutInput {
  seed: number;
  warmStart: [string, Vec3][] | null;
}

export interface LayoutResponse {
  positions: [string, Vec3][];
}

/** The layout worker's whole job, kept here so it runs and tests without a worker. */
export function runLayoutRequest(request: LayoutRequest): LayoutResponse {
  const positions = computeLayout(
    { ids: request.ids, links: request.links },
    {
      seed: request.seed,
      warmStart: request.warmStart ? new Map(request.warmStart) : undefined,
    },
  );
  return { positions: [...positions] };
}

/**
 * Camera-relative axes, fixed at one moment (a focus flight starting, or the
 * disc being chosen): right and up across the screen and back toward the
 * camera. They orient the focus shells or the disc, which then stay fixed in
 * the world and turn with it as the camera orbits.
 */
export interface RingBasis {
  right: Vec3;
  up: Vec3;
  back: Vec3;
}

/**
 * How a focus's connections are arranged around it: on two spheres, or on
 * two flat rings facing the camera as it was when the disc was chosen.
 */
export type FocusArrangement = "sphere" | "disc";

/** The distance of active and inactive connections from the focus, in world units. */
export const FOCUS_RADIUS = { active: 120, inactive: 185 } as const;

// Where the disc's first connection sits, in radians from the right.
const DISC_START_ANGLE = 0.3;
// Each shell's lattice is tried at this many turns about the up axis.
const SHELL_TURNS = 32;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const PUSHED_OUT_BASE = 460;
const PUSHED_OUT_PER_DISTANCE = 0.5;
const PUSHED_BACK = 200;

function combine(basis: RingBasis, r: number, u: number, b: number): Vec3 {
  const { right, up, back } = basis;
  return [
    right[0] * r + up[0] * u + back[0] * b,
    right[1] * r + up[1] * u + back[1] * b,
    right[2] * r + up[2] * u + back[2] * b,
  ];
}

/**
 * `count` points spread evenly over a unit sphere, as [right, up, back]
 * coordinates of the basis: a Fibonacci lattice from the top down, turned
 * about the up axis. Of SHELL_TURNS evenly spaced turns it takes the first
 * whose point nearest the centre on screen (across right and up) is farthest
 * from it, so no connection covers the focus when the camera arrives. The
 * result depends only on `count`.
 */
function shellPoints(count: number): Vec3[] {
  let best: Vec3[] = [];
  let bestClearance = -1;
  for (let k = 0; k < SHELL_TURNS; k++) {
    const turn = (k / SHELL_TURNS) * Math.PI * 2;
    const points: Vec3[] = [];
    let clearance = Infinity;
    for (let i = 0; i < count; i++) {
      const u = 1 - (2 * i + 1) / count;
      const across = Math.sqrt(1 - u * u);
      const angle = turn + i * GOLDEN_ANGLE;
      const r = across * Math.cos(angle);
      points.push([r, u, across * Math.sin(angle)]);
      clearance = Math.min(clearance, Math.hypot(r, u));
    }
    if (clearance > bestClearance) {
      best = points;
      bestClearance = clearance;
    }
  }
  return best;
}

/** How an entity connected to the focus relates to it at the slider year. */
export type FocusNeighbor = "active" | "inactive";

/**
 * Every entity connected to the focus, once each in relationship order,
 * "active" when any of its relationships with the focus is active at the
 * slider year. Self-relationships are left out.
 */
export function focusNeighbors(
  model: GalaxyModel,
  focusId: string,
  at: number,
): Map<string, FocusNeighbor> {
  const neighbors = new Map<string, FocusNeighbor>();
  for (const rel of model.relationshipsOf.get(focusId) ?? []) {
    const other = otherEnd(rel, focusId);
    if (other === focusId || neighbors.get(other) === "active") continue;
    neighbors.set(other, isActiveAt(model, rel, at) ? "active" : "inactive");
  }
  return neighbors;
}

/**
 * The ids in their given order, except that each one is followed, where
 * possible, by the next unplaced id it is connected to, so related entities
 * sit next to each other on a ring.
 */
function relatedOrder(model: GalaxyModel, ids: string[]): string[] {
  const left = [...ids];
  const order: string[] = [];
  while (left.length > 0) {
    const last = order.at(-1);
    const linked =
      last === undefined
        ? -1
        : left.findIndex((id) => model.pairs.has(pairKey(last, id)));
    const [next] = left.splice(Math.max(linked, 0), 1);
    order.push(next!);
  }
  return order;
}

/**
 * Where each entity moves while one is focused: the focus at the origin, its
 * connections around it (active ones at the slider year nearer), and every
 * other entity pushed out along its direction from the focus and back from
 * the camera along `basis`.
 *
 * As a sphere, the connections are spread over two spheres oriented by
 * `basis`. As a disc, they are evenly spaced on two rings in the right-up
 * plane of `discBasis`, with related connections next to each other.
 * Connections keep their places for the same focus, neighbour order, and
 * bases. With no focus, or a focus that has no position, every entity stays
 * at home. `neighbors`, when given, is focusNeighbors(model, focusId, at)
 * already computed.
 */
export function focusTargets(
  model: GalaxyModel,
  home: Map<string, Vec3>,
  focusId: string | null,
  at: number,
  basis: RingBasis,
  neighbors: Map<string, FocusNeighbor> | null = null,
  arrangement: FocusArrangement = "sphere",
  discBasis: RingBasis = basis,
): Map<string, Vec3> {
  const focusHome = focusId === null ? undefined : home.get(focusId);
  if (focusId === null || focusHome === undefined) return new Map(home);

  // Connections without a position (outside the layout) stay off the shells.
  const connected = [
    ...(neighbors ?? focusNeighbors(model, focusId, at)),
  ].filter(([id]) => home.has(id));
  const targets = new Map<string, Vec3>([[focusId, [0, 0, 0]]]);
  const placeShell = (kind: FocusNeighbor, radius: number) => {
    const members = connected.filter(([, k]) => k === kind);
    const points = shellPoints(members.length);
    members.forEach(([id], i) => {
      const [r, u, b] = points[i]!;
      targets.set(id, combine(basis, r * radius, u * radius, b * radius));
    });
  };
  const placeRing = (kind: FocusNeighbor, radius: number, start: number) => {
    const members = relatedOrder(
      model,
      connected.filter(([, k]) => k === kind).map(([id]) => id),
    );
    members.forEach((id, i) => {
      const angle = start + (i / members.length) * Math.PI * 2;
      targets.set(
        id,
        combine(
          discBasis,
          Math.cos(angle) * radius,
          Math.sin(angle) * radius,
          0,
        ),
      );
    });
  };
  if (arrangement === "sphere") {
    placeShell("active", FOCUS_RADIUS.active);
    placeShell("inactive", FOCUS_RADIUS.inactive);
  } else {
    placeRing("active", FOCUS_RADIUS.active, DISC_START_ANGLE);
    // Half a step round, so inactive connections sit between the active ones.
    const inactiveCount = connected.filter(([, k]) => k === "inactive").length;
    placeRing(
      "inactive",
      FOCUS_RADIUS.inactive,
      DISC_START_ANGLE + Math.PI / Math.max(inactiveCount, 1),
    );
  }

  for (const [id, position] of home) {
    if (targets.has(id)) continue;
    const offset: Vec3 = [
      position[0] - focusHome[0],
      position[1] - focusHome[1],
      position[2] - focusHome[2],
    ];
    const distance = Math.hypot(...offset);
    const scale =
      distance === 0
        ? 0
        : (PUSHED_OUT_BASE + distance * PUSHED_OUT_PER_DISTANCE) / distance;
    targets.set(id, [
      offset[0] * scale - basis.back[0] * PUSHED_BACK,
      offset[1] * scale - basis.back[1] * PUSHED_BACK,
      offset[2] * scale - basis.back[2] * PUSHED_BACK,
    ]);
  }
  return targets;
}
