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
import { lineLook, type GalaxyModel } from "@/lib/galaxy/model";
import { nodeColor } from "@/lib/galaxy/scene-style";
import type { SceneTheme } from "@/lib/themes/scene";
import {
  curvePoint,
  CURVE_SEGMENTS as SEGMENTS,
  EASE,
  easeFactor,
  edgeOpacityTarget,
  HIDDEN_LINE_OPACITY as HIDDEN_OPACITY,
  linePickable,
  pointedLineOpacityTarget,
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

// A dash and the gap after it, in world units. At the closest focus view a
// unit is about 3 px. Every line has the dashed material, and writeDashes
// makes one solid: changing the material compiles another shader, which made
// playback stutter each time a relationship began or ended. The dashed shader
// also leaves out the round caps, whose overlaps bead a translucent line.
const DASH_SIZE = 5;
const DASH_GAP = 3.5;
// From further away than this, dashes grow with the distance, so they keep
// their size on screen and don't shrink to dots in a large world's overview.
const DASH_DISTANCE = 900;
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
 * frame, with each pair's opacity in its vertex colors. Memberships are dashed
 * (lineLook). Each frame also marks which lines the pointer can pick
 * (runtime.lines).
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
  const dashed = useMemo(() => new Uint8Array(pairs.length), [pairs]);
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

  useFrame(({ camera }, delta) => {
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
    const distances = backgroundLine
      ? segmentBuffer(backgroundLine, "instanceDistanceStart")
      : null;
    let written = 0;
    const dashScale = Math.min(1, DASH_DISTANCE / camera.position.length());
    if (backgroundLine) backgroundLine.material.dashScale = dashScale;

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
      const look = lineLook(model, pair.relationships, year);
      const active = look !== null;
      // A line fading out keeps its look until it is gone.
      if (active) dashed[i] = look === "dashed" ? 1 : 0;
      const mine = focus !== null && (pair.a === focus || pair.b === focus);
      const touchesHover =
        hovered !== null && (pair.a === hovered || pair.b === hovered);
      const endsMatch =
        matchIds === null || (matchIds.has(pair.a) && matchIds.has(pair.b));
      const pointed = pair.key === pointedLine;
      const want = pointed
        ? pointedLineOpacityTarget(active)
        : edgeOpacityTarget(
            active,
            focus !== null,
            mine,
            endsMatch,
            focus === null && hovered !== null,
            touchesHover,
            theme.edge.baseOpacity,
          );
      opacity[i]! += (want - opacity[i]!) * step;
      // A line to a node faded for covering the focus dims with it, unless
      // the pointer is on the line.
      const op = pointed ? opacity[i]! : opacity[i]! * Math.min(a.fade, b.fade);
      line.pickable = linePickable(
        opacity[i]!,
        a.sprite.visible,
        b.sprite.visible,
      );

      const pa = a.sprite.position;
      const pb = b.sprite.position;
      if (mine || touchesHover || pointed) {
        const highlight = highlightLines.current.get(i);
        if (!highlight) continue;
        highlight.visible = op > HIDDEN_OPACITY;
        if (!highlight.visible) continue;
        const material = highlight.material;
        material.dashScale = dashScale;
        material.opacity = op >= SOLID_OPACITY ? 1 : op;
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
        const along = segmentBuffer(highlight, "instanceDistanceStart");
        writeDashes(
          array.array as Float32Array,
          along.array as Float32Array,
          0,
          dashed[i] === 1,
        );
        along.needsUpdate = true;
        continue;
      }
      if (op <= HIDDEN_OPACITY || !positions || !colors || !distances) continue;
      writeCurve(
        pa,
        pb,
        positions.array as Float32Array,
        written * SEGMENTS * 6,
        point,
      );
      writeDashes(
        positions.array as Float32Array,
        distances.array as Float32Array,
        written,
        dashed[i] === 1,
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
    if (backgroundLine && positions && colors && distances) {
      backgroundLine.geometry.instanceCount = written * SEGMENTS;
      backgroundLine.visible = written > 0;
      // Only the lines drawn are sent to the GPU, not the room for every pair.
      positions.clearUpdateRanges();
      positions.addUpdateRange(0, written * SEGMENTS * 6);
      positions.needsUpdate = true;
      colors.clearUpdateRanges();
      colors.addUpdateRange(0, written * SEGMENTS * 8);
      colors.needsUpdate = true;
      distances.clearUpdateRanges();
      distances.addUpdateRange(0, written * SEGMENTS * 2);
      distances.needsUpdate = true;
    }
  }, -2);

  const blending =
    scene.edge.blending === "additive" ? AdditiveBlending : NormalBlending;

  // drei's Line applies its props to the line and to its material alike, so
  // visibility is set only from the frame loop: a `visible` prop would also
  // hide the material for good.
  return (
    <group>
      {pairs.length > 0 && (
        <Line
          ref={background}
          segments
          points={backgroundStart.points}
          vertexColors={backgroundStart.colors}
          lineWidth={scene.edge.width}
          dashed
          dashSize={DASH_SIZE}
          gapSize={DASH_GAP}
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
          dashed
          dashSize={DASH_SIZE}
          gapSize={DASH_GAP}
          opacity={0}
          // Always transparent, even when solid: opaque objects are drawn
          // before the backdrop's floor lines, which would then cut them.
          transparent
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
 * Writes the pair's `slot` in `out`: how far along the curve each segment
 * starts and ends, which dashes are measured from. A solid line is all at 0,
 * inside the first dash. The library's own computeLineDistances makes a new
 * buffer on every call.
 */
function writeDashes(
  segments: Float32Array,
  out: Float32Array,
  slot: number,
  dashed: boolean,
): void {
  const first = slot * SEGMENTS;
  if (!dashed) {
    out.fill(0, first * 2, (first + SEGMENTS) * 2);
    return;
  }
  let along = 0;
  for (let s = first; s < first + SEGMENTS; s++) {
    const at = s * 6;
    out[s * 2] = along;
    along += Math.hypot(
      segments[at + 3]! - segments[at]!,
      segments[at + 4]! - segments[at + 1]!,
      segments[at + 5]! - segments[at + 2]!,
    );
    out[s * 2 + 1] = along;
  }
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
