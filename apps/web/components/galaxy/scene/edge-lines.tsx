"use client";

import { Line } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { useLayoutEffect, useMemo, useRef, type ComponentRef } from "react";
import {
  AdditiveBlending,
  Color,
  NormalBlending,
  type InterleavedBufferAttribute,
} from "three";
import type { GalaxyRelationship } from "@loreum/types";
import { isActiveAt, type GalaxyModel } from "@/lib/galaxy/model";
import { nodeColor } from "@/lib/galaxy/scene-style";
import type { SceneTheme } from "@/lib/themes/scene";
import {
  curvePoint,
  CURVE_SEGMENTS as SEGMENTS,
  EASE,
  easeFactor,
  edgeOpacityTarget,
} from "./frame-rules";
import type { LineRuntime, SceneRuntime } from "./scene-runtime";

export interface EdgeLinesProps {
  model: GalaxyModel;
  focusId: string | null;
  hoverId: string | null;
  /** The pair key of the line under the pointer. */
  hoverLine: string | null;
  locateId: string | null;
  year: number;
  matchIds: Set<string> | null;
  scene: SceneTheme;
  reducedMotion: boolean;
  runtime: SceneRuntime;
}

interface Pair {
  key: string;
  a: string;
  b: string;
  relationships: GalaxyRelationship[];
}

/** A fat line object as drei's Line creates it (Line2, or LineSegments2 with `segments`). */
type FatLine = ComponentRef<typeof Line>;

const HIDDEN_OPACITY = 0.005;
// A hovered line is drawn like the focus's lines.
const HOVERED_LINE_OPACITY = 0.95;
// Highlight lines at least this opaque are drawn fully opaque.
const SOLID_OPACITY = 0.9;
// drei's Line builds its geometry from these once; the frame loop then
// rewrites the buffer in place. One shared array serves every highlight line.
const HIGHLIGHT_POINTS: [number, number, number][] = Array.from(
  { length: SEGMENTS + 1 },
  () => [0, 0, 0],
);

/** The interleaved array behind a fat line's segment starts and ends. */
function segmentBuffer(line: FatLine, name: string) {
  const attribute = line.geometry.getAttribute(
    name,
  ) as InterleavedBufferAttribute;
  return attribute.data;
}

/**
 * Relationship lines, one curve per connected pair. Pairs that include the
 * focused or hovered entity, and the line under the pointer, are drawn as
 * wide lines, in the signal color except for a hovered entity's other
 * connections while something is focused, which keep the edge color. All
 * other pairs share one segments object whose buffers are rewritten each
 * frame, with each pair's opacity in its vertex colors. Each frame also marks
 * which lines the pointer can pick (runtime.lines).
 */
export function EdgeLines(props: EdgeLinesProps) {
  const { model, focusId, hoverId, hoverLine, locateId, scene, runtime } =
    props;
  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
  });

  const pairs = useMemo<Pair[]>(
    () =>
      [...model.pairs].map(([key, relationships]) => {
        const first = relationships[0]!;
        return {
          key,
          a: first.sourceEntityId,
          b: first.targetEntityId,
          relationships,
        };
      }),
    [model],
  );
  const opacity = useMemo(() => new Float32Array(pairs.length), [pairs]);
  const lines = useMemo<LineRuntime[]>(
    () =>
      pairs.map((pair) => ({
        key: pair.key,
        a: pair.a,
        b: pair.b,
        pickable: false,
      })),
    [pairs],
  );
  useLayoutEffect(() => {
    runtime.lines = lines;
    return () => {
      if (runtime.lines === lines) runtime.lines = [];
    };
  }, [runtime, lines]);

  // Each pair's background color in the renderer's working color space:
  // the theme's edge color, or with mixTypeColors (Flat) its two ends' colors
  // mixed evenly and then 55% of the way toward the edge color.
  const pairColors = useMemo(() => {
    const colors = new Float32Array(pairs.length * 3);
    const edge = new Color(scene.edge.color);
    const end = new Color();
    const mixed = new Color();
    pairs.forEach((pair, i) => {
      if (scene.edge.mixTypeColors) {
        mixed.set(nodeColor(scene, model.byId.get(pair.a)!));
        end.set(nodeColor(scene, model.byId.get(pair.b)!));
        mixed.lerp(end, 0.5).lerp(edge, 0.55);
      } else {
        mixed.copy(edge);
      }
      colors[i * 3] = mixed.r;
      colors[i * 3 + 1] = mixed.g;
      colors[i * 3 + 2] = mixed.b;
    });
    return colors;
  }, [pairs, scene, model]);

  // Starting geometry for the background segments, sized for every pair.
  const backgroundStart = useMemo(() => {
    const count = pairs.length * SEGMENTS * 2;
    return {
      points: Array.from({ length: count }, (): [number, number, number] => [
        0, 0, 0,
      ]),
      colors: Array.from(
        { length: count },
        (): [number, number, number, number] => [0, 0, 0, 0],
      ),
    };
  }, [pairs]);

  const highlighted = useMemo(() => {
    const touching = (id: string | null) =>
      id === null
        ? []
        : pairs.flatMap((pair, index) =>
            pair.a === id || pair.b === id ? [index] : [],
          );
    const pointed = pairs.findIndex((pair) => pair.key === hoverLine);
    return [
      ...new Set([
        ...touching(focusId),
        ...touching(locateId ?? hoverId),
        ...(pointed === -1 ? [] : [pointed]),
      ]),
    ];
  }, [pairs, focusId, hoverId, hoverLine, locateId]);
  const highlightLines = useRef(new Map<number, FatLine>());

  const background = useRef<FatLine>(null);
  const point = useMemo(() => new Float32Array(6), []);
  const highlightColors = useMemo(
    () => ({
      signal: new Color(scene.signal),
      edge: new Color(scene.edge.color),
    }),
    [scene],
  );

  useFrame((_, delta) => {
    const {
      focusId: focus,
      hoverId: hover,
      hoverLine: pointedLine,
      locateId: locate,
      year,
      matchIds,
      reducedMotion,
      scene: theme,
    } = latest.current;
    const dt = Math.min(delta, 0.05);
    const step = reducedMotion ? 1 : easeFactor(EASE.edge, dt);
    const hovered = locate ?? hover;
    const nodes = runtime.nodes;

    const backgroundLine = background.current;
    const positions = backgroundLine
      ? segmentBuffer(backgroundLine, "instanceStart")
      : null;
    const colors = backgroundLine
      ? segmentBuffer(backgroundLine, "instanceColorStart")
      : null;
    let written = 0;

    for (let i = 0; i < pairs.length; i++) {
      const pair = pairs[i]!;
      const a = nodes.get(pair.a);
      const b = nodes.get(pair.b);
      const line = lines[i]!;
      if (!a || !b) {
        opacity[i] = 0;
        line.pickable = false;
        continue;
      }
      let active = false;
      for (const rel of pair.relationships) {
        if (isActiveAt(model, rel, year)) {
          active = true;
          break;
        }
      }
      const mine = focus !== null && (pair.a === focus || pair.b === focus);
      const touchesHover =
        hovered !== null && (pair.a === hovered || pair.b === hovered);
      const endsMatch =
        matchIds === null || (matchIds.has(pair.a) && matchIds.has(pair.b));
      const pointed = pair.key === pointedLine;
      const want = pointed
        ? HOVERED_LINE_OPACITY
        : edgeOpacityTarget(
            active,
            focus !== null,
            mine,
            endsMatch,
            focus === null && touchesHover,
            theme.edge.baseOpacity,
          );
      opacity[i]! += (want - opacity[i]!) * step;
      // A line to a node faded for covering the focus dims with it, unless
      // the pointer is on the line.
      const op = pointed ? opacity[i]! : opacity[i]! * Math.min(a.fade, b.fade);
      // The focus's lines stay pickable at any year, so its inactive
      // connections on the outer ring can be read too.
      line.pickable =
        a.sprite.visible &&
        b.sprite.visible &&
        (mine || opacity[i]! > HIDDEN_OPACITY);

      const pa = a.sprite.position;
      const pb = b.sprite.position;
      if (mine || touchesHover || pointed) {
        const highlight = highlightLines.current.get(i);
        if (!highlight) continue;
        highlight.visible = op > HIDDEN_OPACITY;
        if (!highlight.visible) continue;
        // Nearly opaque lines are drawn opaque: blending a translucent line
        // doubles up where its round segment caps overlap, beading the joints.
        const material = highlight.material;
        const solid = op >= SOLID_OPACITY;
        // Depth writes stay off, so the node sprites still draw over the line ends.
        if (material.transparent === solid) {
          material.transparent = !solid;
          material.needsUpdate = true;
        }
        material.opacity = solid ? 1 : op;
        // The focus's connections and the line under the pointer are in the
        // signal color; while something is focused, the hovered entity's
        // other connections keep the edge color at the focus width.
        material.color.copy(
          mine || pointed || focus === null
            ? highlightColors.signal
            : highlightColors.edge,
        );
        const array = segmentBuffer(highlight, "instanceStart");
        writeCurve(pa, pb, array.array as Float32Array, 0, point);
        array.needsUpdate = true;
        continue;
      }
      if (op <= HIDDEN_OPACITY || !positions || !colors) continue;
      writeCurve(
        pa,
        pb,
        positions.array as Float32Array,
        written * SEGMENTS * 6,
        point,
      );
      const colorArray = colors.array as Float32Array;
      const r = pairColors[i * 3]!;
      const g = pairColors[i * 3 + 1]!;
      const bl = pairColors[i * 3 + 2]!;
      for (let s = 0; s < SEGMENTS * 2; s++) {
        const at = (written * SEGMENTS * 2 + s) * 4;
        colorArray[at] = r;
        colorArray[at + 1] = g;
        colorArray[at + 2] = bl;
        colorArray[at + 3] = op;
      }
      written++;
    }
    if (backgroundLine && positions && colors) {
      backgroundLine.geometry.instanceCount = written * SEGMENTS;
      backgroundLine.visible = written > 0;
      positions.needsUpdate = true;
      colors.needsUpdate = true;
    }
  }, -2);

  const blending =
    scene.edge.blending === "additive" ? AdditiveBlending : NormalBlending;

  // drei's Line applies its props to the line and to its material alike, so
  // visibility (and, for highlight lines, transparency) is set only from the
  // frame loop: a `visible` prop would also hide the material for good.
  return (
    <group>
      {pairs.length > 0 && (
        <Line
          ref={background}
          segments
          points={backgroundStart.points}
          vertexColors={backgroundStart.colors}
          lineWidth={scene.edge.width}
          transparent
          depthWrite={false}
          fog
          blending={blending}
          frustumCulled={false}
          renderOrder={1}
        />
      )}
      {highlighted.map((index) => (
        <Line
          key={pairs[index]!.key}
          ref={(line: FatLine | null) => {
            if (line) highlightLines.current.set(index, line);
            else highlightLines.current.delete(index);
          }}
          points={HIGHLIGHT_POINTS}
          lineWidth={scene.edge.focusWidth}
          opacity={0}
          depthWrite={false}
          fog
          frustumCulled={false}
          renderOrder={1}
        />
      ))}
    </group>
  );
}

/**
 * Writes a pair's curve as SEGMENTS straight segments (start xyz, end xyz)
 * into `out` from `offset`, using `point` (six floats) as scratch.
 */
function writeCurve(
  a: { x: number; y: number; z: number },
  b: { x: number; y: number; z: number },
  out: Float32Array,
  offset: number,
  point: Float32Array,
): void {
  curvePoint(a.x, a.y, a.z, b.x, b.y, b.z, 0, point, 0);
  for (let s = 1; s <= SEGMENTS; s++) {
    curvePoint(a.x, a.y, a.z, b.x, b.y, b.z, s / SEGMENTS, point, 3);
    const at = offset + (s - 1) * 6;
    out[at] = point[0]!;
    out[at + 1] = point[1]!;
    out[at + 2] = point[2]!;
    out[at + 3] = point[3]!;
    out[at + 4] = point[4]!;
    out[at + 5] = point[5]!;
    point[0] = point[3]!;
    point[1] = point[4]!;
    point[2] = point[5]!;
  }
}
