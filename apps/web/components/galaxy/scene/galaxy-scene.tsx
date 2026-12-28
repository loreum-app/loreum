"use client";

import { Canvas, useThree } from "@react-three/fiber";
import {
  Component,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type JSX,
  type ReactNode,
} from "react";
import type { FocusArrangement, Vec3 } from "@/lib/galaxy/layout";
import type { GalaxyModel } from "@/lib/galaxy/model";
import type { SceneTheme } from "@/lib/themes/scene";
import { Backdrop } from "./backdrop";
import { BloomFrameRateCutoff, BloomPass } from "./bloom-pass";
import { CameraRig } from "./camera-rig";
import { useLostContextReport } from "./context-loss";
import { EdgeLines } from "./edge-lines";
import { LabelLayer } from "./label-layer";
import { NodeSprites } from "./node-sprites";
import { createSceneRuntime } from "./scene-runtime";

export interface GalaxySceneProps {
  model: GalaxyModel;
  home: Map<string, Vec3>;
  /** The entities drawn; null for the whole world. */
  visibleIds: Set<string> | null;
  /** The entities the overview keeps in view: those drawn before the reader asked for others by name. */
  framedIds: Set<string> | null;
  focusId: string | null;
  hoverId: string | null;
  /** The pair key of the line that is highlighted and named. */
  hoverLine: string | null;
  /** The pair key of the line under the pointer (GalaxyState.hoverLine). */
  pointedLine: string | null;
  locateId: string | null;
  /** Each increase shows the located entity again (GalaxyState.locateRequest). */
  locateRequest: number;
  year: number;
  /** Null when no filter is active. */
  matchIds: Set<string> | null;
  /** How the focus's connections are arranged (GalaxyState.arrangement). */
  arrangement: FocusArrangement;
  /** Each increase turns the camera to face the disc (GalaxyState.faceViewRequest). */
  faceViewRequest: number;
  /** Each increase frames the focus, or the whole galaxy, again (GalaxyState.frameRequest). */
  frameRequest: number;
  /** The camera zooms by the change in this count (GalaxyState.zoomSteps). */
  zoomSteps: number;
  /** Called when the camera reaches or leaves the end of its zoom range. */
  onZoomLimit: (limit: "in" | "out" | null) => void;
  /** sceneTheme(theme, mode) from useProjectTheme(). */
  scene: SceneTheme;
  /** The display font family, already loaded (document.fonts.load) by the caller. */
  displayFont: string;
  /** The area the panels leave free, in px relative to the scene's container. */
  freeRect: () => { left: number; top: number; right: number; bottom: number };
  reducedMotion: boolean;
  onPick: (id: string | null) => void;
  onHover: (id: string | null) => void;
  onHoverLine: (key: string | null) => void;
  /**
   * Called for a click or tap on a relationship line, with the pointer's
   * place in the viewport. Leave it out where lines don't respond to clicks;
   * a click on a line then counts as a click on empty space.
   */
  onPickLine?: (key: string, at: { x: number; y: number }) => void;
  /** Called once when WebGL fails or its context is lost and not restored. */
  onContextLost: () => void;
}

/**
 * The 3D relationship galaxy with its theme backdrop, bloom where the theme
 * has it, and a label overlay. It fills its container and runs only in the
 * browser: load it with next/dynamic and `ssr: false`. When WebGL cannot
 * start, fails while rendering, or loses its context for good, it calls
 * `onContextLost` once so the caller can show the list instead. Bloom is
 * turned off for the rest of the visit when the frame rate stays low.
 */
export function GalaxyScene(props: GalaxySceneProps): JSX.Element {
  const { scene, onContextLost } = props;
  const runtime = useMemo(() => createSceneRuntime(), []);
  const labelRoot = useRef<HTMLDivElement>(null);
  const [bloomAllowed, setBloomAllowed] = useState(true);

  const latestOnContextLost = useRef(onContextLost);
  useLayoutEffect(() => {
    latestOnContextLost.current = onContextLost;
  });
  const reported = useRef(false);
  const reportContextLost = useCallback(() => {
    if (reported.current) return;
    reported.current = true;
    latestOnContextLost.current();
  }, []);

  return (
    <SceneErrorBoundary onError={reportContextLost}>
      <div className="relative size-full">
        <Canvas
          dpr={[1, 2]}
          gl={{ antialias: true, alpha: true }}
          camera={{ fov: 50, near: 1, far: 6000, position: [0, 90, 560] }}
          // The node artwork carries the theme's exact colors, so no tone mapping.
          flat
        >
          {scene.background !== null && (
            <color attach="background" args={[scene.background]} />
          )}
          <fogExp2 attach="fog" args={[scene.fog.color, scene.fog.density]} />
          <ContextLossWatcher onLost={reportContextLost} />
          <Backdrop extras={scene.extras} reducedMotion={props.reducedMotion} />
          <CameraRig
            model={props.model}
            home={props.home}
            framedIds={props.framedIds}
            year={props.year}
            focusId={props.focusId}
            locateId={props.locateId}
            locateRequest={props.locateRequest}
            arrangement={props.arrangement}
            faceViewRequest={props.faceViewRequest}
            frameRequest={props.frameRequest}
            zoomSteps={props.zoomSteps}
            onZoomLimit={props.onZoomLimit}
            reducedMotion={props.reducedMotion}
            freeRect={props.freeRect}
            fogDensity={scene.fog.density}
            runtime={runtime}
            hoverLine={props.pointedLine}
            onPick={props.onPick}
            onHover={props.onHover}
            onHoverLine={props.onHoverLine}
            onPickLine={props.onPickLine}
          />
          <NodeSprites
            model={props.model}
            home={props.home}
            visibleIds={props.visibleIds}
            focusId={props.focusId}
            hoverId={props.hoverId}
            locateId={props.locateId}
            year={props.year}
            matchIds={props.matchIds}
            arrangement={props.arrangement}
            scene={scene}
            displayFont={props.displayFont}
            reducedMotion={props.reducedMotion}
            runtime={runtime}
          />
          <EdgeLines
            model={props.model}
            focusId={props.focusId}
            hoverId={props.hoverId}
            hoverLine={props.hoverLine}
            locateId={props.locateId}
            year={props.year}
            matchIds={props.matchIds}
            scene={scene}
            reducedMotion={props.reducedMotion}
            runtime={runtime}
          />
          <LabelLayer
            container={labelRoot}
            model={props.model}
            visibleIds={props.visibleIds}
            focusId={props.focusId}
            hoverId={props.hoverId}
            hoverLine={props.hoverLine}
            locateId={props.locateId}
            year={props.year}
            matchIds={props.matchIds}
            arrangement={props.arrangement}
            scene={scene}
            runtime={runtime}
          />
          {bloomAllowed && scene.bloom > 0 && (
            <>
              <BloomPass strength={scene.bloom} />
              <BloomFrameRateCutoff onDecline={() => setBloomAllowed(false)} />
            </>
          )}
        </Canvas>
        <div
          ref={labelRoot}
          aria-hidden
          className="pointer-events-none absolute inset-0 overflow-hidden will-change-transform"
          style={{ "--galaxy-label-halo": scene.labelHalo } as CSSProperties}
        />
      </div>
    </SceneErrorBoundary>
  );
}

/** Reports a context loss that the browser doesn't restore in time. */
function ContextLossWatcher({ onLost }: { onLost: () => void }): null {
  const gl = useThree((state) => state.gl);
  useLostContextReport(gl.domElement, onLost);
  return null;
}

/**
 * Catches a failure to create the WebGL context, which the Canvas rethrows
 * here, and any error inside the scene, and reports it instead of breaking
 * the page.
 */
class SceneErrorBoundary extends Component<
  { onError: () => void; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(error: unknown): void {
    console.warn("The galaxy scene stopped:", error);
    this.props.onError();
  }

  render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}
