import type { Sprite, SpriteMaterial } from "three";
import type { RingBasis } from "@/lib/galaxy/layout";

/*
 * Mutable per-frame state the scene's parts share without React renders.
 * NodeSprites owns the nodes and writes their eased values each frame;
 * EdgeLines, CameraRig, and LabelLayer read them. CameraRig owns the shell
 * basis and the view counters.
 */

export interface NodeRuntime {
  sprite: Sprite;
  material: SpriteMaterial;
  /** World size before life, opacity, focus, and hover scale it. */
  base: number;
  /** Eased opacity, 0 to 1 and above; the material clamps it. */
  opacity: number;
  /** Eases from 1 while the entity lives to 0 once it has ended. */
  life: number;
  /** Eases from 0 to 1 while the entity is hovered or located. */
  hover: number;
}

export interface SceneRuntime {
  /** The nodes on screen, by entity id. */
  nodes: Map<string, NodeRuntime>;
  /** Camera-relative axes for the focus shells, set when a flight starts. */
  basis: RingBasis;
  /** Bumped whenever `basis` changes, so focus targets are recomputed. */
  basisVersion: number;
  setBasis(basis: RingBasis): void;
  /** Bumped on every OrbitControls change: a drag, zoom, damping, auto-rotation, or flight. */
  viewVersion: number;
  /** Bumped when the user lets go of the view (OrbitControls end). */
  viewEndVersion: number;
}

export function createSceneRuntime(): SceneRuntime {
  return {
    nodes: new Map(),
    basis: { right: [1, 0, 0], up: [0, 1, 0], back: [0, 0, 1] },
    basisVersion: 0,
    viewVersion: 0,
    viewEndVersion: 0,
    setBasis(basis) {
      this.basis = basis;
      this.basisVersion++;
    },
  };
}
