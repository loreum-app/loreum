"use client";

import { useFrame } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useRef } from "react";
import {
  CanvasTexture,
  Group,
  SRGBColorSpace,
  Sprite,
  SpriteMaterial,
  type Texture,
} from "three";
import { holdsAt } from "@loreum/references";
import type { GalaxyEntity } from "@loreum/types";
import { focusTargets, type Vec3 } from "@/lib/galaxy/layout";
import {
  hasEndedAt,
  isActiveAt,
  otherEnd,
  type GalaxyModel,
} from "@/lib/galaxy/model";
import { nodeColor, nodeShape } from "@/lib/galaxy/scene-style";
import type { SceneTheme } from "@/lib/themes/scene";
import {
  EASE,
  easeFactor,
  nodeBaseSize,
  nodeOpacityTarget,
  nodeScale,
  type Neighbor,
  type NodeOpacityInput,
} from "./frame-rules";
import {
  drawNode,
  drawRing,
  greyscale,
  loadPortrait,
  type NodeArtFont,
} from "./node-art";
import type { NodeRuntime, SceneRuntime } from "./scene-runtime";

export interface NodeSpritesProps {
  model: GalaxyModel;
  home: Map<string, Vec3>;
  visibleIds: Set<string> | null;
  focusId: string | null;
  hoverId: string | null;
  locateId: string | null;
  year: number;
  matchIds: Set<string> | null;
  scene: SceneTheme;
  displayFont: string;
  reducedMotion: boolean;
  runtime: SceneRuntime;
}

/** The node runtime plus what only this component needs to manage its textures. */
interface OwnedNode extends NodeRuntime {
  entity: GalaxyEntity;
  live: Texture;
  /** Kept only for entities that can end, to draw their grey texture on first death. */
  liveCanvas: HTMLCanvasElement | null;
  /** Created the first time the entity is shown as ended. */
  dead: Texture | null;
  showingDead: boolean;
  /** The theme and font the textures were drawn with. */
  drawnWith: { scene: SceneTheme; font: string };
}

/** Focus targets and neighbour kinds, kept while the inputs that shape them are unchanged. */
interface FocusFrame {
  focusId: string;
  model: GalaxyModel;
  home: Map<string, Vec3>;
  basisVersion: number;
  year: number;
  /** Which of the focus's relationships are active, one character each. */
  pattern: string;
  targets: Map<string, Vec3>;
  neighbors: Map<string, Exclude<Neighbor, null>>;
}

const NODE_TEXTURE_SIZE = 160;
// Sprites ease toward their target; below this they are hidden outright.
const HIDDEN_OPACITY = 0.005;

function canvasTexture(canvas: HTMLCanvasElement): Texture {
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

function artFont(scene: SceneTheme, family: string): NodeArtFont {
  return { family, weight: scene.labelWeight };
}

/**
 * One sprite per visible entity, eased each frame toward its home or focus
 * position and toward the opacity and size the slider year, focus, filters,
 * and hover give it, plus the focus and hover rings.
 */
export function NodeSprites(props: NodeSpritesProps) {
  const { model, home, visibleIds, scene, displayFont, runtime } = props;
  const groupRef = useRef<Group>(null);
  // The frame loop and asynchronous portrait loads read the latest props.
  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
  });

  const owned = useRef(new Map<string, OwnedNode>());
  const portraits = useRef(new Map<string, Promise<HTMLImageElement | null>>());
  const loadedPortraits = useRef(new Map<string, HTMLImageElement | null>());
  const focusFrame = useRef<FocusFrame | null>(null);
  const scratch = useRef<NodeOpacityInput>({
    started: false,
    isFocus: false,
    focused: false,
    neighbor: null,
    matches: true,
    hovered: false,
  });

  // Draws (or redraws) a node's live texture with the current theme, font,
  // and whatever portrait has loaded, disposing the textures it replaces.
  const draw = useRef((node: OwnedNode) => {
    const { scene: theme, displayFont: family } = latest.current;
    const url = node.entity.imageUrl;
    const portrait = url ? (loadedPortraits.current.get(url) ?? null) : null;
    const canvas = drawNode(
      theme,
      artFont(theme, family),
      {
        name: node.entity.name,
        shape: nodeShape(theme.nodeArtwork, node.entity.type),
        color: nodeColor(theme, node.entity),
      },
      portrait,
      node.entity.imageCrop,
      NODE_TEXTURE_SIZE,
    );
    const live = canvasTexture(canvas);
    node.live.dispose();
    node.dead?.dispose();
    node.live = live;
    node.dead = null;
    node.liveCanvas = node.entity.life.end !== null ? canvas : null;
    node.showingDead = false;
    node.material.map = live;
    node.material.needsUpdate = true;
    node.drawnWith = { scene: theme, font: family };
  });

  const requestPortrait = useRef((url: string) => {
    if (portraits.current.has(url)) return;
    const loading = loadPortrait(url);
    portraits.current.set(url, loading);
    void loading.then((image) => {
      loadedPortraits.current.set(url, image);
      if (!image) return;
      for (const node of owned.current.values()) {
        if (node.entity.imageUrl === url) draw.current(node);
      }
    });
  });

  // Adds sprites for entities entering the visible set and disposes those leaving it.
  useEffect(() => {
    const group = groupRef.current;
    if (!group) return;
    const wanted = new Set<string>();
    for (const entity of model.payload.entities) {
      if (!home.has(entity.id)) continue;
      if (visibleIds && !visibleIds.has(entity.id)) continue;
      wanted.add(entity.id);
    }
    for (const [id, node] of owned.current) {
      const entity = model.byId.get(id);
      if (wanted.has(id) && entity) {
        // A refetched payload replaces entity objects; redraw when the art changed.
        if (entity !== node.entity) {
          const artChanged =
            entity.name !== node.entity.name ||
            entity.type !== node.entity.type ||
            entity.itemType?.color !== node.entity.itemType?.color ||
            entity.imageUrl !== node.entity.imageUrl ||
            entity.imageCrop?.x !== node.entity.imageCrop?.x ||
            entity.imageCrop?.y !== node.entity.imageCrop?.y ||
            entity.life.end !== node.entity.life.end;
          node.entity = entity;
          if (entity.imageUrl) requestPortrait.current(entity.imageUrl);
          if (artChanged) draw.current(node);
        }
        node.base = nodeBaseSize(model.degree.get(id) ?? 0);
        continue;
      }
      group.remove(node.sprite);
      node.material.dispose();
      node.live.dispose();
      node.dead?.dispose();
      owned.current.delete(id);
      runtime.nodes.delete(id);
    }
    for (const id of wanted) {
      if (owned.current.has(id)) continue;
      const entity = model.byId.get(id)!;
      const material = new SpriteMaterial({
        transparent: true,
        depthWrite: false,
        opacity: 0,
      });
      const sprite = new Sprite(material);
      sprite.userData.entityId = id;
      sprite.renderOrder = 2;
      sprite.visible = false;
      const [x, y, z] = home.get(id)!;
      sprite.position.set(x, y, z);
      group.add(sprite);
      const node: OwnedNode = {
        sprite,
        material,
        base: nodeBaseSize(model.degree.get(id) ?? 0),
        opacity: 0,
        life: 1,
        hover: 0,
        entity,
        // Replaced by draw() straight away; an empty texture keeps the type simple.
        live: new CanvasTexture(document.createElement("canvas")),
        liveCanvas: null,
        dead: null,
        showingDead: false,
        drawnWith: { scene: latest.current.scene, font: "" },
      };
      draw.current(node);
      if (entity.imageUrl) requestPortrait.current(entity.imageUrl);
      owned.current.set(id, node);
      runtime.nodes.set(id, node);
    }
    // A new focus frame is needed when entities or their homes change.
    focusFrame.current = null;
  }, [model, home, visibleIds, runtime]);

  // Redraws every node when the theme or the display font changes.
  useEffect(() => {
    for (const node of owned.current.values()) {
      if (
        node.drawnWith.scene !== scene ||
        node.drawnWith.font !== displayFont
      ) {
        draw.current(node);
      }
    }
  }, [scene, displayFont]);

  // Releases every texture and material when the scene unmounts.
  useEffect(() => {
    const nodes = owned.current;
    const shared = runtime.nodes;
    return () => {
      for (const node of nodes.values()) {
        node.sprite.removeFromParent();
        node.material.dispose();
        node.live.dispose();
        node.dead?.dispose();
      }
      nodes.clear();
      shared.clear();
    };
  }, [runtime]);

  const focusRing = useRef<Sprite>(null);
  const hoverRing = useRef<Sprite>(null);

  // The ring texture follows the theme; the old one is released on change.
  useEffect(() => {
    const texture = canvasTexture(drawRing(scene));
    for (const ring of [focusRing.current, hoverRing.current]) {
      if (!ring) continue;
      const material = ring.material;
      material.map = texture;
      material.needsUpdate = true;
    }
    return () => texture.dispose();
  }, [scene]);

  useFrame((state, delta) => {
    const props = latest.current;
    const frame = currentFocusFrame(
      focusFrame,
      props.model,
      props.home,
      props.focusId,
      props.year,
      runtime,
    );
    stepNodes(
      owned.current,
      frame,
      props,
      Math.min(delta, 0.05),
      scratch.current,
    );
    stepRings(
      owned.current,
      focusRing.current,
      hoverRing.current,
      props,
      state.clock.elapsedTime,
    );
  }, -3);

  return (
    <group ref={groupRef}>
      <sprite ref={focusRing} renderOrder={3} visible={false}>
        <spriteMaterial transparent depthWrite={false} depthTest={false} />
      </sprite>
      <sprite ref={hoverRing} renderOrder={3} visible={false}>
        <spriteMaterial transparent depthWrite={false} depthTest={false} />
      </sprite>
    </group>
  );
}

/**
 * The focus frame for the current focus, reusing the last one while the
 * focus, homes, ring basis, and the focus's active connections are unchanged.
 * Null when nothing is focused, so every node heads home.
 */
function currentFocusFrame(
  cache: { current: FocusFrame | null },
  model: GalaxyModel,
  home: Map<string, Vec3>,
  focusId: string | null,
  year: number,
  runtime: SceneRuntime,
): FocusFrame | null {
  if (focusId === null || !home.has(focusId)) {
    cache.current = null;
    return null;
  }
  const cached = cache.current;
  const sameFocus =
    cached !== null &&
    cached.focusId === focusId &&
    cached.model === model &&
    cached.home === home &&
    cached.basisVersion === runtime.basisVersion;
  if (sameFocus && cached.year === year) return cached;

  // While the slider plays, the year changes every frame but the ring only
  // changes when one of the focus's connections starts or ends.
  let pattern = "";
  for (const rel of model.relationshipsOf.get(focusId) ?? []) {
    pattern += isActiveAt(model, rel, year) ? "1" : "0";
  }
  if (sameFocus && cached.pattern === pattern) {
    cached.year = year;
    return cached;
  }

  const neighbors = new Map<string, Exclude<Neighbor, null>>();
  for (const rel of model.relationshipsOf.get(focusId) ?? []) {
    const other = otherEnd(rel, focusId);
    if (other === focusId || neighbors.get(other) === "active") continue;
    neighbors.set(other, isActiveAt(model, rel, year) ? "active" : "inactive");
  }
  const frame: FocusFrame = {
    focusId,
    model,
    home,
    basisVersion: runtime.basisVersion,
    year,
    pattern,
    targets: focusTargets(model, home, focusId, year, runtime.basis),
    neighbors,
  };
  cache.current = frame;
  return frame;
}

/** Eases every node toward its target position, opacity, life, and hover for one frame. */
function stepNodes(
  nodes: Map<string, OwnedNode>,
  frame: FocusFrame | null,
  props: NodeSpritesProps,
  dt: number,
  input: NodeOpacityInput,
): void {
  const {
    focusId,
    hoverId,
    locateId,
    year,
    matchIds,
    reducedMotion,
    model,
    home,
  } = props;
  const hovered = locateId ?? hoverId;
  const positionStep = reducedMotion ? 1 : easeFactor(EASE.position, dt);
  const opacityStep = reducedMotion ? 1 : easeFactor(EASE.opacity, dt);
  const lifeStep = reducedMotion ? 1 : easeFactor(EASE.life, dt);
  const hoverStep = reducedMotion ? 1 : easeFactor(EASE.hover, dt);

  for (const [id, node] of nodes) {
    const target = frame?.targets.get(id) ?? home.get(id);
    if (target) {
      const p = node.sprite.position;
      p.x += (target[0] - p.x) * positionStep;
      p.y += (target[1] - p.y) * positionStep;
      p.z += (target[2] - p.z) * positionStep;
    }
    const isFocus = id === focusId;
    const startedFrom = model.startedFrom.get(id);
    input.started = startedFrom ? holdsAt(startedFrom, year) : true;
    input.isFocus = isFocus;
    input.focused = focusId !== null;
    input.neighbor = frame?.neighbors.get(id) ?? null;
    input.matches = matchIds === null || matchIds.has(id);
    input.hovered = id === hovered;
    node.opacity += (nodeOpacityTarget(input) - node.opacity) * opacityStep;
    const ended = hasEndedAt(node.entity, year);
    node.life += ((ended ? 0 : 1) - node.life) * lifeStep;
    node.hover += ((id === hovered ? 1 : 0) - node.hover) * hoverStep;

    const showDead = node.life < 0.5;
    if (showDead !== node.showingDead) {
      if (showDead && !node.dead && node.liveCanvas) {
        node.dead = canvasTexture(greyscale(node.liveCanvas));
      }
      node.material.map = showDead && node.dead ? node.dead : node.live;
      node.material.needsUpdate = true;
      node.showingDead = showDead;
    }
    node.material.opacity = Math.min(1, node.opacity);
    node.sprite.visible = node.opacity > HIDDEN_OPACITY;
    node.sprite.scale.setScalar(
      nodeScale(node.base, node.life, node.opacity, node.hover, isFocus),
    );
  }
}

/** Places the focus ring around the focus and the hover ring around the hovered node. */
function stepRings(
  nodes: Map<string, OwnedNode>,
  focusRing: Sprite | null,
  hoverRing: Sprite | null,
  props: NodeSpritesProps,
  elapsed: number,
): void {
  const { focusId, hoverId, locateId, reducedMotion } = props;
  const hovered = locateId ?? hoverId;
  const focusNode = focusId === null ? undefined : nodes.get(focusId);
  if (focusRing) {
    focusRing.visible = focusNode !== undefined;
    if (focusNode) {
      const pulse = reducedMotion ? 0 : Math.sin(elapsed * 2.2) * 0.03;
      focusRing.position.copy(focusNode.sprite.position);
      focusRing.scale.setScalar(focusNode.sprite.scale.x * (1.32 + pulse));
      focusRing.material.opacity = 0.95;
    }
  }
  const hoverNode =
    hovered === null || hovered === focusId ? undefined : nodes.get(hovered);
  if (hoverRing) {
    hoverRing.visible = hoverNode !== undefined;
    if (hoverNode) {
      hoverRing.position.copy(hoverNode.sprite.position);
      hoverRing.scale.setScalar(hoverNode.sprite.scale.x * 1.3);
      hoverRing.material.opacity = 0.55 * hoverNode.hover;
    }
  }
}
