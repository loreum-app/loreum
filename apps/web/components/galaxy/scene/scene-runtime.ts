import type { Sprite, SpriteMaterial } from "three";
import type { RingBasis } from "@/lib/galaxy/layout";

/*
 * Mutable per-frame state the scene's parts share without React renders.
 * NodeSprites owns the nodes and writes their eased values each frame;
 * EdgeLines, CameraRig, and LabelLayer read them. EdgeLines owns the lines,
 * which CameraRig reads to pick them. CameraRig owns the shell and disc bases
 * and the view counters.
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
  /**
   * The eased share of its opacity the node is drawn with, below 1 while it
   * covers the focus (occluderFade). Picking reads `opacity`, so a faded
   * node still picks.
   */
  fade: number;
  /** The node covers the focus and is not hovered, so it has no label. */
  faded: boolean;
}

/** One relationship line: a connected pair of entities. */
export interface LineRuntime {
  /** The pair's key (pairKey). */
  key: string;
  a: string;
  b: string;
  /**
   * The line is drawn, however faintly, or belongs to the focus, so the
   * pointer can hover and pick it.
   */
  pickable: boolean;
}

export interface SceneRuntime {
  /** The nodes on screen, by entity id. */
  nodes: Map<string, NodeRuntime>;
  /** Every relationship line; EdgeLines owns it and updates `pickable` each frame. */
  lines: LineRuntime[];
  /** Camera-relative axes for the focus shells, set when a flight starts. */
  basis: RingBasis;
  /**
   * Camera-relative axes for the focus disc, set when the disc is chosen or
   * an entity is focused while it is.
   */
  discBasis: RingBasis;
  /** Bumped whenever `basis` or `discBasis` changes, so focus targets are recomputed. */
  basisVersion: number;
  setBasis(basis: RingBasis): void;
  setDiscBasis(basis: RingBasis): void;
  /** Bumped whenever a node's `faded` changes, so labels are placed again. */
  fadeVersion: number;
  /** Bumped on every OrbitControls change: a drag, zoom, damping, auto-rotation, or flight. */
  viewVersion: number;
  /** Bumped when the user lets go of the view (OrbitControls end). */
  viewEndVersion: number;
}

export function createSceneRuntime(): SceneRuntime {
  return {
    nodes: new Map(),
    lines: [],
    basis: { right: [1, 0, 0], up: [0, 1, 0], back: [0, 0, 1] },
    discBasis: { right: [1, 0, 0], up: [0, 1, 0], back: [0, 0, 1] },
    basisVersion: 0,
    fadeVersion: 0,
    viewVersion: 0,
    viewEndVersion: 0,
    setBasis(basis) {
      this.basis = basis;
      this.basisVersion++;
    },
    setDiscBasis(basis) {
      this.discBasis = basis;
      this.basisVersion++;
    },
  };
}
