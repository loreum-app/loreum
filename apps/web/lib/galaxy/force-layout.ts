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
import {
  LINK_DISTANCE,
  mean,
  neighbourMap,
  placeOnBelt,
  seededRandom,
  warmPosition,
  type LayoutInput,
  type LayoutRequest,
  type LayoutResponse,
  type Vec3,
} from "./layout";

/*
 * The force layout. This is the only module that imports d3-force-3d (the
 * import-boundary test enforces it). It runs in a Web Worker through
 * layout.worker.ts, so a large world does not block the page, and
 * useGalaxyLayout imports it on demand only when no worker can run.
 */

export interface LayoutOptions {
  seed: number;
  /** Positions from an earlier layout of this world; the simulation starts there and runs briefly. */
  warmStart?: Map<string, Vec3>;
}

const COLD_TICKS = 300;
const WARM_TICKS = 80;
// Low enough that a reheated layout keeps its shape (entities move a few
// units), high enough that new entities settle at their link length.
const WARM_ALPHA = 0.15;
// The charge, flattening, and gravity were tuned against the prototype's Star
// Wars data: compared with the prototype's own relaxation, they give a similar
// spread and link length with a thinner disc.
const CHARGE = -100;
// Pulls entities toward y = 0, flattening the cloud into a disc as the
// prototype's damping of vertical velocity does.
const FLATTEN = 0.08;
// A weak pull toward the centre axis, standing in for the prototype's central
// pull, so separate groups of entities do not drift apart.
const GRAVITY = 0.02;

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
  const neighbours = neighbourMap(links);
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
