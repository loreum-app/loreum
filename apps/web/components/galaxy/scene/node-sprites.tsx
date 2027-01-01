"use client";

import { useFrame, type RootState } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useRef } from "react";
import {
  CanvasTexture,
  Group,
  SRGBColorSpace,
  Sprite,
  SpriteMaterial,
  type Texture,
} from "three";
import type { GalaxyEntity } from "@loreum/types";
import {
  focusNeighbors,
  focusTargets,
  type FocusArrangement,
  type FocusNeighbor,
  type Vec3,
} from "@/lib/galaxy/layout";
import { hasEndedAt, hasStartedAt, type GalaxyModel } from "@/lib/galaxy/model";
import { nodeColor, nodeShape } from "@/lib/galaxy/scene-style";
import type { SceneTheme } from "@/lib/themes/scene";
import {
  EASE,
  easeFactor,
  nodeBaseSize,
  nodeOpacityTarget,
  nodeScale,
  occluderFade,
  type NodeOpacityInput,
} from "./frame-rules";
import { iconReach } from "./label-plan";
import {
  drawNode,
  drawRing,
  NODE_EXTENT,
  greyscale,
  loadPortrait,
  nodeArtKey,
  ringSpin,
  type NodeArtFont,
} from "./node-art";
import { createPortraitQueue, MAP_PORTRAIT_LIMITS } from "./portrait-queue";
import { usePortraitRequests } from "./use-portrait-requests";
import {
  createIconScratch,
  projectIcon,
  type IconScratch,
} from "./project-icon";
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
  arrangement: FocusArrangement;
  scene: SceneTheme;
  displayFont: string;
  reducedMotion: boolean;
  runtime: SceneRuntime;
}

/**
 * A node drawing and, once an entity using it has ended, its grey copy.
 * Drawings without a portrait are shared by every node that looks the same;
 * a portrait drawing belongs to one node.
 */
interface NodeArt {
  /** The nodeArtKey it is shared under, or null for a portrait drawing. */
  key: string | null;
  live: Texture;
  liveCanvas: HTMLCanvasElement;
  dead: Texture | null;
  /** How many nodes use it; its textures are disposed when none do. */
  users: number;
}

/** The node runtime plus what only this component needs to manage its textures. */
interface OwnedNode extends NodeRuntime {
  entity: GalaxyEntity;
  art: NodeArt;
  showingDead: boolean;
  /** The theme and font the art was drawn with. */
  drawnWith: { scene: SceneTheme; font: string };
}

/** Focus targets and neighbour kinds, kept while the inputs that shape them are unchanged. */
interface FocusFrame {
  focusId: string;
  model: GalaxyModel;
  home: Map<string, Vec3>;
  arrangement: FocusArrangement;
  basisVersion: number;
  year: number;
  /** The neighbour kinds in order, to tell when the shells change. */
  pattern: string;
  targets: Map<string, Vec3>;
  neighbors: Map<string, FocusNeighbor>;
}

/** The entities with an active relationship to the hovered one, while nothing is focused. */
interface LinkedTo {
  id: string;
  model: GalaxyModel;
  year: number;
  neighbors: Map<string, FocusNeighbor>;
}

const NODE_TEXTURE_SIZE = 160;

// One queue for the page, so every map mounted in it shares the API's image
// limits, and a map mounted again reuses the portraits already loaded and
// retries those that failed.
const portraitQueue = createPortraitQueue(loadPortrait, MAP_PORTRAIT_LIMITS);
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
  const portraits = usePortraitRequests(portraitQueue);

  const focusFrame = useRef<FocusFrame | null>(null);
  const scratch = useRef<NodeOpacityInput>({
    started: false,
    isFocus: false,
    focused: false,
    neighbor: null,
    matches: true,
    hovered: false,
    pointing: false,
    linked: false,
  });
  const linkedTo = useRef<LinkedTo | null>(null);

  const sharedArt = useRef(new Map<string, NodeArt>());

  // The art for an entity with the current theme, font, and whatever
  // portrait has loaded: the shared drawing when one looks the same, or a
  // new drawing. The caller releases it with releaseArt.
  const acquireArt = useRef((entity: GalaxyEntity): NodeArt => {
    const { scene: theme, displayFont: family } = latest.current;
    const url = entity.imageUrl;
    const portrait = url ? portraits.loaded(url) : null;
    const font = artFont(theme, family);
    const look = {
      name: entity.name,
      shape: nodeShape(theme.nodeArtwork, entity.type),
      color: nodeColor(theme, entity),
    };
    const key = portrait ? null : nodeArtKey(theme, font, look);
    const shared = key === null ? undefined : sharedArt.current.get(key);
    if (shared) {
      shared.users++;
      return shared;
    }
    const canvas = drawNode(
      theme,
      font,
      look,
      portrait,
      entity.imageCrop,
      NODE_TEXTURE_SIZE,
    );
    const art: NodeArt = {
      key,
      live: canvasTexture(canvas),
      liveCanvas: canvas,
      dead: null,
      users: 1,
    };
    if (key !== null) sharedArt.current.set(key, art);
    return art;
  });

  const releaseArt = useRef((art: NodeArt) => {
    art.users--;
    if (art.users > 0) return;
    art.live.dispose();
    art.dead?.dispose();
    if (art.key !== null) sharedArt.current.delete(art.key);
  });

  // Gives a node its art for the current theme, font, and portrait,
  // releasing the art it had.
  const draw = useRef((node: OwnedNode) => {
    const previous = node.art;
    node.art = acquireArt.current(node.entity);
    releaseArt.current(previous);
    node.showingDead = false;
    node.material.map = node.art.live;
    node.material.needsUpdate = true;
    node.drawnWith = {
      scene: latest.current.scene,
      font: latest.current.displayFont,
    };
  });

  // Redraws the nodes showing a portrait once it loads.
  const redrawPortrait = useRef((url: string) => {
    for (const node of owned.current.values()) {
      if (node.entity.imageUrl === url) draw.current(node);
    }
  });
  useEffect(
    () => portraits.listen((url) => redrawPortrait.current(url)),
    [portraits],
  );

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
            entity.imageCrop?.y !== node.entity.imageCrop?.y;
          node.entity = entity;
          if (entity.imageUrl) {
            portraits.request(entity.imageUrl, model.degree.get(id) ?? 0);
          }
          if (artChanged) draw.current(node);
        }
        node.base = nodeBaseSize(model.degree.get(id) ?? 0);
        continue;
      }
      group.remove(node.sprite);
      node.material.dispose();
      releaseArt.current(node.art);
      owned.current.delete(id);
      runtime.nodes.delete(id);
    }
    for (const id of wanted) {
      if (owned.current.has(id)) continue;
      const entity = model.byId.get(id)!;
      const art = acquireArt.current(entity);
      const material = new SpriteMaterial({
        map: art.live,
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
        fade: 1,
        faded: false,
        entity,
        art,
        showingDead: false,
        drawnWith: {
          scene: latest.current.scene,
          font: latest.current.displayFont,
        },
      };
      if (entity.imageUrl) {
        portraits.request(entity.imageUrl, model.degree.get(id) ?? 0);
      }
      owned.current.set(id, node);
      runtime.nodes.set(id, node);
    }
    // A new focus frame is needed when entities or their homes change.
    focusFrame.current = null;
  }, [model, home, visibleIds, runtime, portraits]);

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
    const release = releaseArt.current;
    return () => {
      for (const node of nodes.values()) {
        node.sprite.removeFromParent();
        node.material.dispose();
        release(node.art);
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

  const fadeScratch = useRef<IconScratch>(createIconScratch());

  useFrame((state, delta) => {
    const props = latest.current;
    const dt = Math.min(delta, 0.05);
    const frame = currentFocusFrame(
      focusFrame,
      props.model,
      props.home,
      props.focusId,
      props.year,
      props.arrangement,
      runtime,
    );
    stepNodes(
      owned.current,
      frame,
      currentLinks(linkedTo, props),
      props,
      dt,
      scratch.current,
    );
    stepFade(owned.current, props, state, dt, runtime, fadeScratch.current);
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
 * The focus frame for the current focus. It is recomputed only when the
 * focus, model, homes, arrangement, bases, or year changes, and while the year
 * changes (the slider playing) the targets are kept unless one of the
 * focus's connections becomes active or inactive. Null when nothing is
 * focused, so every node heads home.
 */
function currentFocusFrame(
  cache: { current: FocusFrame | null },
  model: GalaxyModel,
  home: Map<string, Vec3>,
  focusId: string | null,
  year: number,
  arrangement: FocusArrangement,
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
    cached.arrangement === arrangement &&
    cached.basisVersion === runtime.basisVersion;
  if (sameFocus && cached.year === year) return cached;

  const neighbors = focusNeighbors(model, focusId, year);
  const pattern = [...neighbors.values()].join(",");
  if (sameFocus && cached.pattern === pattern) {
    cached.year = year;
    return cached;
  }
  const frame: FocusFrame = {
    focusId,
    model,
    home,
    arrangement,
    basisVersion: runtime.basisVersion,
    year,
    pattern,
    targets: focusTargets(
      model,
      home,
      focusId,
      year,
      runtime.basis,
      neighbors,
      arrangement,
      runtime.discBasis,
    ),
    neighbors,
  };
  cache.current = frame;
  return frame;
}

/** The hovered (or located) entity's links at the slider year, or null while something is focused or nothing is hovered. */
function currentLinks(
  cache: { current: LinkedTo | null },
  { model, year, focusId, hoverId, locateId }: NodeSpritesProps,
): LinkedTo | null {
  const id = locateId ?? hoverId;
  if (focusId !== null || id === null) {
    cache.current = null;
    return null;
  }
  const cached = cache.current;
  if (cached?.id === id && cached.model === model && cached.year === year) {
    return cached;
  }
  const next = { id, model, year, neighbors: focusNeighbors(model, id, year) };
  cache.current = next;
  return next;
}

/** Eases every node toward its target position, opacity, life, and hover for one frame. */
function stepNodes(
  nodes: Map<string, OwnedNode>,
  frame: FocusFrame | null,
  links: LinkedTo | null,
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
    input.started = hasStartedAt(model, id, year);
    input.isFocus = isFocus;
    input.focused = focusId !== null;
    input.neighbor = frame?.neighbors.get(id) ?? null;
    input.matches = matchIds === null || matchIds.has(id);
    input.hovered = id === hovered;
    input.pointing = links !== null;
    input.linked =
      links !== null &&
      (id === links.id || links.neighbors.get(id) === "active");
    node.opacity += (nodeOpacityTarget(input) - node.opacity) * opacityStep;
    const ended = hasEndedAt(model, id, year);
    node.life += ((ended ? 0 : 1) - node.life) * lifeStep;
    node.hover += ((id === hovered ? 1 : 0) - node.hover) * hoverStep;

    const showDead = node.life < 0.5;
    if (showDead !== node.showingDead) {
      if (showDead && !node.art.dead) {
        node.art.dead = canvasTexture(greyscale(node.art.liveCanvas));
      }
      node.material.map =
        showDead && node.art.dead ? node.art.dead : node.art.live;
      node.material.needsUpdate = true;
      node.showingDead = showDead;
    }
    node.material.opacity = Math.min(1, node.opacity) * node.fade;
    node.sprite.visible = node.opacity > HIDDEN_OPACITY;
    node.sprite.scale.setScalar(
      nodeScale(node.base, node.life, node.opacity, node.hover, isFocus),
    );
  }
}

/**
 * Fades every node whose icon overlaps the focus's on screen, unless it is
 * hovered, and eases each node's fade toward its target. Bumps the runtime's
 * fadeVersion when a node starts or stops being faded.
 */
function stepFade(
  nodes: Map<string, OwnedNode>,
  props: NodeSpritesProps,
  state: RootState,
  dt: number,
  runtime: SceneRuntime,
  scratch: IconScratch,
): void {
  const { focusId, hoverId, locateId, reducedMotion } = props;
  const hovered = locateId ?? hoverId;
  const step = reducedMotion ? 1 : easeFactor(EASE.opacity, dt);
  const focusNode = focusId === null ? undefined : nodes.get(focusId);
  let focusX = 0;
  let focusY = 0;
  let focusRadius = -1;
  const { camera, size } = state;
  if (focusNode) {
    camera.updateMatrixWorld();
    if (
      projectIcon(
        focusNode.sprite.position,
        focusNode.sprite.scale.x * iconReach(focusId!, focusId, null),
        camera,
        size,
        scratch,
      )
    ) {
      focusX = scratch.icon.x;
      focusY = scratch.icon.y;
      focusRadius = scratch.icon.radius;
    }
  }
  for (const [id, node] of nodes) {
    let want = 1;
    if (
      focusRadius >= 0 &&
      id !== focusId &&
      node.sprite.visible &&
      projectIcon(
        node.sprite.position,
        node.sprite.scale.x * NODE_EXTENT,
        camera,
        size,
        scratch,
      )
    ) {
      want = occluderFade(
        Math.hypot(scratch.icon.x - focusX, scratch.icon.y - focusY),
        scratch.icon.radius,
        focusRadius,
        id === hovered,
      );
    }
    const faded = want < 1;
    if (faded !== node.faded) {
      node.faded = faded;
      runtime.fadeVersion++;
    }
    node.fade += (want - node.fade) * step;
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
  const { focusId, hoverId, locateId, reducedMotion, scene } = props;
  const hovered = locateId ?? hoverId;
  const spin = ringSpin(scene.nodeArtwork);
  const turned = reducedMotion ? 0 : elapsed;
  const focusNode = focusId === null ? undefined : nodes.get(focusId);
  if (focusRing) {
    focusRing.visible = focusNode !== undefined;
    if (focusNode) {
      const pulse = reducedMotion ? 0 : Math.sin(elapsed * 2.2) * 0.03;
      focusRing.position.copy(focusNode.sprite.position);
      focusRing.scale.setScalar(focusNode.sprite.scale.x * (1.32 + pulse));
      focusRing.material.opacity = 0.95;
      focusRing.material.rotation = turned * spin.focus;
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
      hoverRing.material.rotation = turned * spin.hover;
    }
  }
}
