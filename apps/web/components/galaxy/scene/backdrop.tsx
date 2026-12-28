"use client";

import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef, type JSX } from "react";
import { CanvasTexture, DoubleSide, type Mesh, type Texture } from "three";
import { seededRandom } from "@/lib/galaxy/layout";
import type { SceneExtra, SceneExtraKind } from "@/lib/themes/scene";

/*
 * The theme's scene extras, ported from the approved prototype (galaxy-v5.html,
 * "scene extras"): a star field and dust for Loreum dark, floor grids for
 * Loreum light and Flat, compass rhumb lines for Fantasy, and polar rings with
 * a turning sweep for Console. Each is drawn in the extra's own color and
 * opacity from sceneTheme, and every random layout is seeded, so a world
 * looks the same on every visit.
 */

const SEED = 7;
// Where the floor-like extras sit below the galaxy, in world units.
const GRID_Y = -120;
// Floor lines are drawn first. Drawn over a relationship's line they cut it
// into pieces, which looked like the dashes of a membership.
const BEHIND_LINES = -1;
const RHUMB_Y = -100;
const POLAR_Y = -110;
const SWEEP_Y = -109;
// The Console sweep's turn, in radians per second.
const SWEEP_SPEED = 0.5;

interface ExtraProps {
  extra: SceneExtra;
  reducedMotion: boolean;
}

const EXTRAS: Record<SceneExtraKind, (props: ExtraProps) => JSX.Element> = {
  stars: Stars,
  dust: Dust,
  grid: Grid,
  flatgrid: FlatGrid,
  rhumb: (props) => <PolarLines {...props} rings={5} spokes={32} y={RHUMB_Y} />,
  polar: (props) => <PolarLines {...props} rings={6} spokes={12} y={POLAR_Y} />,
  sweep: Sweep,
};

/** One backdrop object per entry in `extras`, in order. */
export function Backdrop({
  extras,
  reducedMotion,
}: {
  extras: readonly SceneExtra[];
  reducedMotion: boolean;
}) {
  return (
    <>
      {extras.map((extra, index) => {
        const Extra = EXTRAS[extra.kind];
        return (
          <Extra
            key={`${extra.kind}-${index}`}
            extra={extra}
            reducedMotion={reducedMotion}
          />
        );
      })}
    </>
  );
}

/** A soft round dot, so points draw as glows instead of squares. */
function useDotTexture(): Texture {
  const texture = useMemo(() => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 32;
    const context = canvas.getContext("2d");
    if (context) {
      const gradient = context.createRadialGradient(16, 16, 0, 16, 16, 16);
      gradient.addColorStop(0, "#fff");
      gradient.addColorStop(1, "rgba(255,255,255,0)");
      context.fillStyle = gradient;
      context.fillRect(0, 0, 32, 32);
    }
    return new CanvasTexture(canvas);
  }, []);
  useEffect(() => () => texture.dispose(), [texture]);
  return texture;
}

function seededPoints(
  count: number,
  place: (random: () => number) => [number, number, number],
): Float32Array {
  const random = seededRandom(SEED);
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) positions.set(place(random), i * 3);
  return positions;
}

function PointField({
  extra,
  positions,
  size,
  fog,
}: {
  extra: SceneExtra;
  positions: Float32Array;
  size: number;
  fog: boolean;
}) {
  const dot = useDotTexture();
  return (
    <points>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[positions, 3]} />
      </bufferGeometry>
      <pointsMaterial
        color={extra.color}
        map={dot}
        size={size}
        transparent
        opacity={extra.opacity}
        depthWrite={false}
        fog={fog}
      />
    </points>
  );
}

/** A shell of distant stars, flattened a little, that fog never hides. */
function Stars({ extra }: ExtraProps) {
  const positions = useMemo(
    () =>
      seededPoints(2600, (random) => {
        const r = 1000 + random() * 1500;
        const t = random() * Math.PI * 2;
        const u = Math.acos(2 * random() - 1);
        return [
          r * Math.sin(u) * Math.cos(t),
          r * Math.sin(u) * Math.sin(t) * 0.6,
          r * Math.cos(u),
        ];
      }),
    [],
  );
  return (
    <PointField extra={extra} positions={positions} size={3} fog={false} />
  );
}

/** A thin spiral disc of dust under the galaxy. */
function Dust({ extra }: ExtraProps) {
  const positions = useMemo(
    () =>
      seededPoints(1800, (random) => {
        const r = Math.pow(random(), 0.6) * 440;
        const t = random() * Math.PI * 2 + r * 0.012;
        return [r * Math.cos(t), (random() - 0.5) * 18 - 40, r * Math.sin(t)];
      }),
    [],
  );
  return <PointField extra={extra} positions={positions} size={1.6} fog />;
}

/** A floor grid whose centre lines use `color` and the rest `minorColor`. */
function Grid({ extra }: ExtraProps) {
  return (
    <gridHelper
      args={[1400, 39, extra.color, extra.minorColor ?? extra.color]}
      position-y={GRID_Y}
      renderOrder={BEHIND_LINES}
      material-transparent
      material-opacity={extra.opacity}
      material-depthWrite={false}
    />
  );
}

function LineField({
  extra,
  positions,
}: {
  extra: SceneExtra;
  positions: Float32Array;
}) {
  return (
    <lineSegments renderOrder={BEHIND_LINES}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[positions, 3]} />
      </bufferGeometry>
      <lineBasicMaterial
        color={extra.color}
        transparent
        opacity={extra.opacity}
        depthWrite={false}
      />
    </lineSegments>
  );
}

/** A plain floor grid in one color. */
function FlatGrid({ extra }: ExtraProps) {
  const positions = useMemo(() => {
    const size = 1400;
    const divisions = 28;
    const half = size / 2;
    const lines: number[] = [];
    for (let i = 0; i <= divisions; i++) {
      const p = -half + (i / divisions) * size;
      lines.push(p, GRID_Y, -half, p, GRID_Y, half);
      lines.push(-half, GRID_Y, p, half, GRID_Y, p);
    }
    return new Float32Array(lines);
  }, []);
  return <LineField extra={extra} positions={positions} />;
}

/** Rings 80 units apart with spokes from the centre, flat at height `y`. */
function PolarLines({
  extra,
  rings,
  spokes,
  y,
}: ExtraProps & { rings: number; spokes: number; y: number }) {
  const positions = useMemo(() => {
    const lines: number[] = [];
    const ringSegments = 96;
    for (let ring = 1; ring <= rings; ring++) {
      const radius = ring * 80;
      for (let i = 0; i < ringSegments; i++) {
        const a = (i / ringSegments) * Math.PI * 2;
        const b = ((i + 1) / ringSegments) * Math.PI * 2;
        lines.push(
          Math.cos(a) * radius,
          y,
          Math.sin(a) * radius,
          Math.cos(b) * radius,
          y,
          Math.sin(b) * radius,
        );
      }
    }
    const outer = rings * 80;
    for (let i = 0; i < spokes; i++) {
      const a = (i / spokes) * Math.PI * 2;
      lines.push(0, y, 0, Math.cos(a) * outer, y, Math.sin(a) * outer);
    }
    return new Float32Array(lines);
  }, [rings, spokes, y]);
  return <LineField extra={extra} positions={positions} />;
}

/** A faint wedge turning over the polar rings; it holds still under reduced motion. */
function Sweep({ extra, reducedMotion }: ExtraProps) {
  const wedge = useRef<Mesh>(null);
  useFrame((state) => {
    const mesh = wedge.current;
    if (!mesh) return;
    mesh.rotation.z = reducedMotion
      ? 0
      : -state.clock.elapsedTime * SWEEP_SPEED;
  });
  return (
    <mesh
      ref={wedge}
      rotation-x={-Math.PI / 2}
      position-y={SWEEP_Y}
      renderOrder={BEHIND_LINES}
    >
      <circleGeometry args={[480, 32, 0, 0.5]} />
      <meshBasicMaterial
        color={extra.color}
        transparent
        opacity={extra.opacity}
        side={DoubleSide}
        depthWrite={false}
      />
    </mesh>
  );
}
