import type { ImageCrop } from "@loreum/types";
import { initialOf, type NodeShape } from "@/lib/galaxy/scene-style";
import { CENTERED } from "@/lib/image-crop";
import { isUploadedImageUrl, sizedImageUrl } from "@/lib/images";
import type { SceneTheme } from "@/lib/themes/scene";

/*
 * Node and focus-ring artwork drawn on 2D canvases, ported from the approved
 * prototype (galaxy-v5.html, drawNode, drawRing, and greyscale). This module
 * imports nothing from Three.js: the legend draws its icons with it outside
 * the scene's lazily loaded chunk.
 *
 * The drawing is laid out on a 256-unit square and scaled to the requested
 * size. Every color comes from the SceneTheme and the node, and
 * `scene.nodeArtwork` chooses the drawing style, so no code here branches on
 * a theme name.
 */

export interface NodeArtFont {
  family: string;
  weight: number;
}

export interface NodeArtNode {
  name: string;
  shape: NodeShape;
  /** #rrggbb, from nodeColor. */
  color: string;
}

const DESIGN_SIZE = 256;
const CENTRE = 128;
const RADIUS = 92;

/**
 * How far a node drawing reaches from its centre, as a share of its sprite's
 * width: the shape's radius plus its outline and the heraldic seal's edge.
 */
export const NODE_EXTENT = (RADIUS + 10) / DESIGN_SIZE;
/** How far a focus or hover ring drawing reaches, as a share of its sprite's width. */
export const RING_EXTENT = 124 / DESIGN_SIZE;

/** The portrait width requested from the image API. */
export const PORTRAIT_WIDTH = 160;

function shapePath(
  ctx: CanvasRenderingContext2D,
  shape: NodeShape,
  cx: number,
  cy: number,
  r: number,
): void {
  ctx.beginPath();
  switch (shape) {
    case "circle":
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      break;
    case "hex":
      for (let i = 0; i < 6; i++) {
        const a = (Math.PI / 3) * i;
        const x = cx + Math.cos(a) * r;
        const y = cy + Math.sin(a) * r * 0.94;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      break;
    case "square": {
      const half = r * 0.86;
      ctx.roundRect(cx - half, cy - half, half * 2, half * 2, r * 0.28);
      break;
    }
    case "diamond":
      ctx.moveTo(cx, cy - r);
      ctx.lineTo(cx + r, cy);
      ctx.lineTo(cx, cy + r);
      ctx.lineTo(cx - r, cy);
      break;
    case "seal":
      // A wax seal's wavy rim.
      for (let i = 0; i <= 72; i++) {
        const a = (i / 72) * Math.PI * 2;
        const rr =
          r * (0.93 + 0.05 * Math.sin(a * 9) + 0.025 * Math.sin(a * 23 + 1));
        const x = cx + Math.cos(a) * rr;
        const y = cy + Math.sin(a) * rr;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      break;
    case "star":
      // A sixteen-point compass star.
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2 - Math.PI / 2;
        const rr = i % 2 ? r * 0.62 : i % 4 ? r * 0.82 : r;
        const x = cx + Math.cos(a) * rr;
        const y = cy + Math.sin(a) * rr;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      break;
    case "shield": {
      const w = r * 0.82;
      ctx.moveTo(cx - w, cy - r * 0.82);
      ctx.lineTo(cx + w, cy - r * 0.82);
      ctx.lineTo(cx + w, cy - r * 0.1);
      ctx.quadraticCurveTo(cx + w, cy + r * 0.62, cx, cy + r);
      ctx.quadraticCurveTo(cx - w, cy + r * 0.62, cx - w, cy - r * 0.1);
      break;
    }
  }
  ctx.closePath();
}

function rgbOf(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.slice(1, 7), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function rgba(hex: string, alpha: number): string {
  const [r, g, b] = rgbOf(hex);
  return `rgb(${r} ${g} ${b} / ${alpha})`;
}

/** `from` moved `amount` (0 to 1) of the way toward `to`, as a CSS color. */
function mix(from: string, to: string, amount: number): string {
  const a = rgbOf(from);
  const b = rgbOf(to);
  const channel = (i: 0 | 1 | 2) => Math.round(a[i] + (b[i] - a[i]) * amount);
  return `rgb(${channel(0)} ${channel(1)} ${channel(2)})`;
}

function isDark(hex: string): boolean {
  const [r, g, b] = rgbOf(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 128;
}

/**
 * The square of an image a node shows: the largest square, positioned along
 * the overflowing axis at the crop's percentages, the same rule
 * `object-position` applies to an `<img>` with `object-fit: cover`.
 */
export function squareCrop(
  image: { width: number; height: number },
  crop: ImageCrop | null,
): { x: number; y: number; side: number } {
  const { x, y } = crop ?? CENTERED;
  const side = Math.min(image.width, image.height);
  return {
    x: ((image.width - side) * x) / 100,
    y: ((image.height - side) * y) / 100,
    side,
  };
}

/** Uploaded images need the session cookie; other hosts get an anonymous request. */
export function portraitCrossOrigin(
  url: string,
): "use-credentials" | "anonymous" {
  return isUploadedImageUrl(url) ? "use-credentials" : "anonymous";
}

/**
 * Loads an entity's portrait for drawing on a canvas. Resolves to null when
 * the image fails to load or its host refuses cross-origin use, so the node
 * shows its initial instead.
 */
export async function loadPortrait(
  url: string,
): Promise<HTMLImageElement | null> {
  const src = sizedImageUrl(url, PORTRAIT_WIDTH);
  const image = new Image();
  image.crossOrigin = portraitCrossOrigin(src);
  image.decoding = "async";
  image.src = src;
  try {
    await image.decode();
    return image;
  } catch {
    return null;
  }
}

function newCanvas(size: number): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
} {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("A 2D canvas context is unavailable");
  return { canvas, ctx };
}

/**
 * Draws one node: its shape in the theme's artwork set, with the entity's
 * portrait inside, or its initial when there is no portrait. Returns a new
 * square canvas `size` px wide.
 */
export function drawNode(
  scene: SceneTheme,
  font: NodeArtFont,
  node: NodeArtNode,
  image: HTMLImageElement | null,
  crop: ImageCrop | null,
  size = 160,
): HTMLCanvasElement {
  const { canvas, ctx } = newCanvas(size);
  ctx.scale(size / DESIGN_SIZE, size / DESIGN_SIZE);
  const art: NodeArtContext = { ctx, scene, font, node, image, crop };
  switch (scene.nodeArtwork) {
    case "standard":
      drawStandard(art);
      break;
    case "flat":
      drawFlat(art);
      break;
    case "console":
      drawConsole(art);
      break;
    case "heraldic":
      drawHeraldic(art);
      break;
  }
  return canvas;
}

/**
 * Identifies a node drawing without a portrait: nodes with the same key look
 * the same, so the scene draws one texture for all of them. It covers every
 * SceneTheme value and node field drawNode reads.
 */
export function nodeArtKey(
  scene: SceneTheme,
  font: NodeArtFont,
  node: NodeArtNode,
): string {
  return JSON.stringify([
    scene.nodeArtwork,
    scene.node.card,
    scene.node.ink,
    font.family,
    font.weight,
    node.shape,
    node.color,
    initialOf(node.name),
  ]);
}

export interface RingSpin {
  readonly focus: number;
  readonly hover: number;
}

// Shared constants, so the scene reads them every frame without allocating.
const NO_SPIN: RingSpin = { focus: 0, hover: 0 };
const RETICLE_SPIN: RingSpin = { focus: 0.6, hover: -1 };

/**
 * How fast the focus and hover rings turn, in radians per second. Only the
 * console reticle turns, the hover ring against the focus ring.
 */
export function ringSpin(artwork: SceneTheme["nodeArtwork"]): RingSpin {
  return artwork === "console" ? RETICLE_SPIN : NO_SPIN;
}

interface NodeArtContext {
  ctx: CanvasRenderingContext2D;
  scene: SceneTheme;
  font: NodeArtFont;
  node: NodeArtNode;
  image: HTMLImageElement | null;
  crop: ImageCrop | null;
}

function drawInitial(
  { ctx, font, node }: NodeArtContext,
  color: string,
  px: number,
  dy: number,
): void {
  ctx.fillStyle = color;
  ctx.font = `${font.weight} ${px}px ${font.family}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(initialOf(node.name), CENTRE, CENTRE + dy);
}

/** Draws the cropped portrait into the square of half-width `r` around the centre. */
function drawPortrait({ ctx, image, crop }: NodeArtContext, r: number): void {
  if (!image) return;
  const source = squareCrop(
    { width: image.naturalWidth, height: image.naturalHeight },
    crop,
  );
  ctx.drawImage(
    image,
    source.x,
    source.y,
    source.side,
    source.side,
    CENTRE - r,
    CENTRE - r,
    r * 2,
    r * 2,
  );
}

/** A card in the theme's card color, ringed in the node's color, glowing on a dark card. */
function drawStandard(art: NodeArtContext): void {
  const { ctx, scene, node, image } = art;
  ctx.save();
  if (isDark(scene.node.card)) {
    ctx.shadowColor = node.color;
    ctx.shadowBlur = 26;
  } else {
    ctx.shadowColor = "rgb(0 0 0 / 0.22)";
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 6;
  }
  shapePath(ctx, node.shape, CENTRE, CENTRE, RADIUS);
  ctx.fillStyle = scene.node.card;
  ctx.fill();
  ctx.restore();

  if (image) {
    ctx.save();
    shapePath(ctx, node.shape, CENTRE, CENTRE, RADIUS - 12);
    ctx.clip();
    drawPortrait(art, RADIUS - 12);
    ctx.restore();
  } else {
    drawInitial(art, node.color, 92, 6);
  }

  shapePath(ctx, node.shape, CENTRE, CENTRE, RADIUS);
  ctx.lineWidth = 8;
  ctx.strokeStyle = node.color;
  ctx.stroke();
}

/** A solid shape in the node's color, outlined in the card color, with a white initial. */
function drawFlat(art: NodeArtContext): void {
  const { ctx, scene, node, image } = art;
  shapePath(ctx, node.shape, CENTRE, CENTRE, RADIUS);
  ctx.fillStyle = node.color;
  ctx.fill();
  if (image) {
    ctx.save();
    shapePath(ctx, node.shape, CENTRE, CENTRE, RADIUS - 16);
    ctx.clip();
    drawPortrait(art, RADIUS - 16);
    ctx.restore();
  } else {
    drawInitial(art, "#ffffff", 88, 6);
  }
  shapePath(ctx, node.shape, CENTRE, CENTRE, RADIUS);
  ctx.lineWidth = 10;
  ctx.strokeStyle = scene.node.card;
  ctx.stroke();
}

/**
 * A dark plate outlined in the node's color with four corner ticks; a
 * portrait is shown in grey, tinted with the node's color, under scan lines.
 */
function drawConsole(art: NodeArtContext): void {
  const { ctx, scene, node, image } = art;
  shapePath(ctx, node.shape, CENTRE, CENTRE, RADIUS);
  ctx.fillStyle = rgba(scene.node.card, 0.92);
  ctx.fill();
  if (image) {
    ctx.save();
    shapePath(ctx, node.shape, CENTRE, CENTRE, RADIUS - 16);
    ctx.clip();
    ctx.filter = "grayscale(1) contrast(1.25) brightness(1.7)";
    drawPortrait(art, RADIUS);
    ctx.filter = "none";
    ctx.globalCompositeOperation = "multiply";
    ctx.fillStyle = node.color;
    ctx.fillRect(0, 0, DESIGN_SIZE, DESIGN_SIZE);
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = "rgb(0 0 0 / 0.22)";
    for (let y = 0; y < DESIGN_SIZE; y += 5) ctx.fillRect(0, y, DESIGN_SIZE, 2);
    ctx.restore();
  } else {
    drawInitial(art, node.color, 76, 6);
  }
  shapePath(ctx, node.shape, CENTRE, CENTRE, RADIUS);
  ctx.lineWidth = 6;
  ctx.strokeStyle = node.color;
  ctx.stroke();
  shapePath(ctx, node.shape, CENTRE, CENTRE, RADIUS - 12);
  ctx.lineWidth = 1.5;
  ctx.globalAlpha = 0.5;
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.lineWidth = 5;
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + Math.PI / 4;
    ctx.beginPath();
    ctx.moveTo(
      CENTRE + Math.cos(a) * (RADIUS + 8),
      CENTRE + Math.sin(a) * (RADIUS + 8),
    );
    ctx.lineTo(
      CENTRE + Math.cos(a) * (RADIUS + 24),
      CENTRE + Math.sin(a) * (RADIUS + 24),
    );
    ctx.stroke();
  }
}

/** Wax seals for characters and inked parchment charges for the other shapes. */
function drawHeraldic(art: NodeArtContext): void {
  const { ctx, scene, node, image } = art;
  ctx.save();
  ctx.shadowColor = rgba(scene.node.ink, 0.45);
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 4;

  if (node.shape === "seal") {
    shapePath(ctx, "seal", CENTRE, CENTRE, RADIUS + 6);
    const wax = ctx.createRadialGradient(
      CENTRE - 30,
      CENTRE - 34,
      10,
      CENTRE,
      CENTRE,
      RADIUS + 10,
    );
    wax.addColorStop(0, mix(node.color, "#ffffff", 0.22));
    wax.addColorStop(0.6, node.color);
    wax.addColorStop(1, mix(node.color, "#000000", 0.45));
    ctx.fillStyle = wax;
    ctx.fill();
    ctx.restore();

    // The pressed rim and its highlight.
    ctx.beginPath();
    ctx.arc(CENTRE, CENTRE, RADIUS * 0.74, 0, Math.PI * 2);
    ctx.lineWidth = 5;
    ctx.strokeStyle = mix(node.color, "#000000", 0.6);
    ctx.globalAlpha = 0.55;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(CENTRE, CENTRE, RADIUS * 0.74 - 2, -2.4, -0.9);
    ctx.lineWidth = 2;
    ctx.strokeStyle = "#ffffff";
    ctx.globalAlpha = 0.35;
    ctx.stroke();
    ctx.globalAlpha = 1;

    if (image) {
      const r = RADIUS * 0.68;
      ctx.save();
      ctx.beginPath();
      ctx.arc(CENTRE, CENTRE, r, 0, Math.PI * 2);
      ctx.clip();
      ctx.filter = "sepia(.85) contrast(1.05)";
      drawPortrait(art, r);
      ctx.filter = "none";
      ctx.globalCompositeOperation = "multiply";
      ctx.fillStyle = rgba(node.color, 0.35);
      ctx.fillRect(0, 0, DESIGN_SIZE, DESIGN_SIZE);
      ctx.restore();
    } else {
      // Pressed into the wax: a light edge above a dark letter.
      drawInitial(art, "rgb(255 255 255 / 0.35)", 86, 8);
      drawInitial(art, mix(node.color, "#000000", 0.55), 86, 5);
    }
    return;
  }

  shapePath(ctx, node.shape, CENTRE, CENTRE, RADIUS);
  ctx.fillStyle = scene.node.card;
  ctx.fill();
  ctx.restore();

  ctx.save();
  shapePath(ctx, node.shape, CENTRE, CENTRE, RADIUS);
  ctx.clip();
  ctx.fillStyle = node.color;
  ctx.globalAlpha = 0.22;
  if (node.shape === "shield") {
    ctx.fillRect(CENTRE, 0, CENTRE, DESIGN_SIZE);
  } else {
    ctx.beginPath();
    ctx.arc(CENTRE, CENTRE, RADIUS * 0.5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  if (image) {
    ctx.filter = "sepia(.8)";
    drawPortrait(art, RADIUS);
    ctx.filter = "none";
  }
  ctx.restore();

  shapePath(ctx, node.shape, CENTRE, CENTRE, RADIUS);
  ctx.lineWidth = 6;
  ctx.strokeStyle = scene.node.ink;
  ctx.stroke();
  shapePath(ctx, node.shape, CENTRE, CENTRE, RADIUS - 11);
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = node.color;
  ctx.stroke();
  if (!image) {
    drawInitial(
      art,
      scene.node.ink,
      node.shape === "star" ? 54 : 74,
      node.shape === "shield" ? 0 : 5,
    );
  }
}

/**
 * The marker drawn around the focused or hovered entity, in the theme's
 * signal color: corner brackets around a faint circle for the standard
 * artwork, a thick ring for flat, a segmented reticle with four pointers for
 * console (the scene turns it, see ringSpin), and a hand-inked double ring
 * for heraldic.
 */
export function drawRing(scene: SceneTheme): HTMLCanvasElement {
  const { canvas, ctx } = newCanvas(DESIGN_SIZE);
  ctx.strokeStyle = scene.signal;
  ctx.lineCap = "round";
  if (scene.nodeArtwork === "heraldic") {
    ctx.lineWidth = 4;
    for (const [r, tilt] of [
      [110, 0.1],
      [104, -0.2],
    ] as const) {
      ctx.beginPath();
      ctx.ellipse(
        CENTRE + tilt * 6,
        CENTRE - tilt * 4,
        r,
        r * 0.97,
        tilt,
        0.15,
        Math.PI * 2 + 0.05,
      );
      ctx.stroke();
    }
    return canvas;
  }
  if (scene.nodeArtwork === "flat") {
    ctx.lineWidth = 9;
    ctx.beginPath();
    ctx.arc(CENTRE, CENTRE, 112, 0, Math.PI * 2);
    ctx.stroke();
    return canvas;
  }
  if (scene.nodeArtwork === "console") {
    ctx.lineWidth = 6;
    for (let i = 0; i < 8; i++) {
      ctx.beginPath();
      ctx.arc(
        CENTRE,
        CENTRE,
        112,
        (i / 8) * Math.PI * 2 + 0.08,
        ((i + 1) / 8) * Math.PI * 2 - 0.08,
      );
      ctx.stroke();
    }
    ctx.fillStyle = scene.signal;
    for (let i = 0; i < 4; i++) {
      ctx.save();
      ctx.translate(CENTRE, CENTRE);
      ctx.rotate((i * Math.PI) / 2);
      ctx.beginPath();
      ctx.moveTo(0, -100);
      ctx.lineTo(-8, -122);
      ctx.lineTo(8, -122);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    return canvas;
  }
  ctx.lineWidth = 5;
  const reach = 112;
  const arm = 34;
  for (const [sx, sy] of [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ] as const) {
    ctx.beginPath();
    ctx.moveTo(CENTRE + sx * reach, CENTRE + sy * (reach - arm));
    ctx.lineTo(CENTRE + sx * reach, CENTRE + sy * reach);
    ctx.lineTo(CENTRE + sx * (reach - arm), CENTRE + sy * reach);
    ctx.stroke();
  }
  ctx.globalAlpha = 0.5;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(CENTRE, CENTRE, 100, 0, Math.PI * 2);
  ctx.stroke();
  return canvas;
}

/** A faded grey copy of a node's artwork, shown once the entity has died or been destroyed. */
export function greyscale(source: HTMLCanvasElement): HTMLCanvasElement {
  const { canvas, ctx } = newCanvas(source.width);
  ctx.drawImage(source, 0, 0);
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const data = pixels.data;
  for (let i = 0; i < data.length; i += 4) {
    const luma = data[i]! * 0.3 + data[i + 1]! * 0.59 + data[i + 2]! * 0.11;
    const grey = luma * 0.85 + 30;
    data[i] = grey;
    data[i + 1] = grey;
    data[i + 2] = grey;
    data[i + 3] = data[i + 3]! * 0.8;
  }
  ctx.putImageData(pixels, 0, 0);
  return canvas;
}
