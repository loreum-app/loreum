"use client";

import { Canvas, useThree } from "@react-three/fiber";
import {
  Component,
  useCallback,
  useEffect,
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
import { EdgeLines } from "./edge-lines";
import { LabelLayer } from "./label-layer";
import { NodeSprites } from "./node-sprites";
import { createSceneRuntime } from "./scene-runtime";

export interface GalaxySceneProps {
  model: GalaxyModel;
  home: Map<string, Vec3>;
  visibleIds: Set<string> | null;
  focusId: string | null;
  hoverId: string | null;
  locateId: string | null;
  year: number;
  /** Null when no filter is active. */
  matchIds: Set<string> | null;
  /** How the focus's connections are arranged (GalaxyState.arrangement). */
  arrangement: FocusArrangement;
  /** Each increase turns the camera to face the disc (GalaxyState.faceViewRequest). */
  faceViewRequest: number;
  /** sceneTheme(theme, mode) from useProjectTheme(). */
  scene: SceneTheme;
  /** The display font family, already loaded (document.fonts.load) by the caller. */
  displayFont: string;
  /** The area the panels leave free, in px relative to the scene's container. */
  freeRect: () => { left: number; top: number; right: number; bottom: number };
  reducedMotion: boolean;
  onPick: (id: string | null) => void;
  onHover: (id: string | null) => void;
  /** Called once when WebGL fails or its context is lost and not restored. */
  onContextLost: () => void;
}

/** How long a lost WebGL context has to come back before the scene gives up. */
const RESTORE_TIMEOUT_MS = 5000;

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
            year={props.year}
            focusId={props.focusId}
            arrangement={props.arrangement}
            faceViewRequest={props.faceViewRequest}
            reducedMotion={props.reducedMotion}
            freeRect={props.freeRect}
            fogDensity={scene.fog.density}
            runtime={runtime}
            onPick={props.onPick}
            onHover={props.onHover}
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
          className="pointer-events-none absolute inset-0 overflow-hidden"
          style={{ "--galaxy-label-halo": scene.labelHalo } as CSSProperties}
        />
      </div>
    </SceneErrorBoundary>
  );
}

/**
 * Keeps the scene through a brief context loss. Three.js restores its state
 * when the browser gives the context back; if that does not happen within
 * RESTORE_TIMEOUT_MS, the scene reports the loss.
 */
function ContextLossWatcher({ onLost }: { onLost: () => void }): null {
  const gl = useThree((state) => state.gl);
  useEffect(() => {
    const canvas = gl.domElement;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const lost = (event: Event) => {
      // Without preventDefault the browser never restores the context.
      event.preventDefault();
      clearTimeout(timer);
      timer = setTimeout(onLost, RESTORE_TIMEOUT_MS);
    };
    const restored = () => clearTimeout(timer);
    canvas.addEventListener("webglcontextlost", lost);
    canvas.addEventListener("webglcontextrestored", restored);
    return () => {
      canvas.removeEventListener("webglcontextlost", lost);
      canvas.removeEventListener("webglcontextrestored", restored);
      clearTimeout(timer);
    };
  }, [gl, onLost]);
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
