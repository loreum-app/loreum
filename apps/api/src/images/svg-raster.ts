import {
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from "@nestjs/common";
import * as csstree from "css-tree";
import { spawn } from "child_process";
import { extname, join } from "path";
import { SaxesParser } from "saxes";
import { MAX_IMAGE_BYTES } from "./image-files";
import { MAX_IMAGE_PIXELS } from "./image-variants";

/** Longest side of the PNG an SVG becomes, in pixels. */
export const SVG_RENDER_SIZE = 2048;

const SNIFF_BYTES = 4096;
const SVG_NS = "http://www.w3.org/2000/svg";
const XLINK_NS = "http://www.w3.org/1999/xlink";

// Caps on what an upload may contain. They are best-effort and catch obvious
// abuse early; the bound on rendering cost is the child process that is
// killed at RENDER_DEADLINE_MS, with at most MAX_PARALLEL_RENDERS at once.
// Shapes count once per time a reference draws them, so nested references
// cannot multiply past MAX_DRAWN_ELEMENTS.
const MAX_ELEMENTS = 10_000;
const MAX_DRAWN_ELEMENTS = 50_000;
const MAX_USE_ELEMENTS = 1_000;
const MAX_FILTER_ELEMENTS = 100;
const MAX_DEPTH = 100;
const RENDER_DEADLINE_MS = 10_000;
// Renders running at once in one API process; others wait.
const MAX_PARALLEL_RENDERS = 2;
const RENDER_CHILD = join(__dirname, `svg-render-child${extname(__filename)}`);

const LINKS =
  "This SVG links to a file or web address. Embed pictures as PNG, JPEG, GIF, or WebP data, and link only to parts of the same SVG.";
const DOCTYPE =
  "This SVG declares a document type or entities, which uploads do not allow.";
const NOT_UTF8 = "This SVG is not UTF-8 text.";
const TOO_COMPLEX = "This SVG is too complex to render.";
const CSS_UNREADABLE = "This SVG has CSS that could not be read.";
const UNREADABLE =
  "This SVG could not be read. It needs a width and height, or a viewBox.";

/**
 * Elements kept from an upload. Anything else, such as <script>,
 * <foreignObject>, animation, and editor metadata, is dropped with its
 * contents; none of it changes the static picture.
 */
const ALLOWED_ELEMENTS = new Set([
  "svg",
  "g",
  "defs",
  "symbol",
  "use",
  "switch",
  "a",
  "image",
  "path",
  "rect",
  "circle",
  "ellipse",
  "line",
  "polyline",
  "polygon",
  "text",
  "tspan",
  "textPath",
  "title",
  "desc",
  "style",
  "linearGradient",
  "radialGradient",
  "stop",
  "pattern",
  "clipPath",
  "mask",
  "filter",
  "feBlend",
  "feColorMatrix",
  "feComponentTransfer",
  "feComposite",
  "feDiffuseLighting",
  "feDisplacementMap",
  "feDistantLight",
  "feDropShadow",
  "feFlood",
  "feFuncA",
  "feFuncB",
  "feFuncG",
  "feFuncR",
  "feGaussianBlur",
  "feMerge",
  "feMergeNode",
  "feOffset",
  "fePointLight",
  "feSpecularLighting",
  "feSpotLight",
  "feTile",
]);

/**
 * Elements refused outright, because their cost can grow far faster than the
 * file: a marker is drawn at every vertex of every path that names it,
 * feImage renders any element as a filter input, and the cost of
 * feMorphology, feConvolveMatrix, and feTurbulence grows with settings that
 * transforms and the render scale multiply. Emblems rarely need them, and an
 * embedded picture can use <image> instead.
 */
const REFUSED_ELEMENTS = new Set([
  "marker",
  "feImage",
  "feMorphology",
  "feConvolveMatrix",
  "feTurbulence",
]);
const refusedElement = (name: string) =>
  `This SVG uses <${name}>, which uploads do not support.`;

/**
 * Elements whose href may name another element of the same document: <use>
 * draws it, <textPath> follows its path, and a gradient takes its stops.
 * Each is counted as drawing its target. href on any other element, such as
 * a <pattern> inheriting another pattern's content, is refused.
 */
const REFERENCING_ELEMENTS = new Set([
  "use",
  "textPath",
  "linearGradient",
  "radialGradient",
]);

// The widest blur allowed, in pixels of the rendered picture.
const MAX_BLUR_PIXELS = 100;
const BLUR_ELEMENTS = new Set(["feGaussianBlur", "feDropShadow"]);
const BLUR_AND_ENLARGE =
  "This SVG blurs content that it also enlarges, which uploads do not support.";

const PREFIXED_ATTRIBUTES = new Set(["xlink:href", "xml:space", "xml:lang"]);

// Pictures an SVG may embed. An embedded SVG is refused: its own links
// would not be checked.
const RASTER_DATA_URI =
  /^data:image\/(?:png|jpeg|jpg|gif|webp);base64,[a-z0-9+/=\s]*$/i;

// CSS functions that can load a resource. A plain url() is parsed as its own
// node and checked; written as a function (with escapes in its name) it is
// refused like the others.
const CSS_LOADING_FUNCTIONS = new Set([
  "url",
  "src",
  "image",
  "image-set",
  "-webkit-image-set",
  "cross-fade",
  "element",
]);

const CSS_TRANSFORM_PROPERTIES = new Set([
  "transform",
  "translate",
  "rotate",
  "scale",
]);

class Rejected extends Error {}

interface SvgElement {
  name: string;
  attributes: [string, string][];
  children: (SvgElement | string)[];
  /** Ids this element draws by reference: href and url(#id) values. */
  references: string[];
}

/** Whether bytes that are not a raster image look like an SVG document. */
export function looksLikeSvg(bytes: Uint8Array): boolean {
  const start = Buffer.from(bytes.subarray(0, SNIFF_BYTES)).toString("utf8");
  return /^\uFEFF?\s*</.test(start) && /<svg[\s>]/i.test(start);
}

/**
 * Turns an uploaded SVG into a PNG. The SVG is never stored or served: SVG
 * can carry script, which a browser runs when the file is opened on its own
 * address, and a picture of it cannot.
 *
 * The upload is parsed as strict UTF-8 XML with no document type, so no
 * entity can expand or load a file. Every reference in an element, an
 * attribute, or CSS must point inside the document or at an embedded PNG,
 * JPEG, GIF, or WebP. The renderer sees only the re-serialized result, with
 * CSS regenerated from the checked syntax tree, so it cannot load files or
 * make requests, and its work is bounded by element counts, a pixel limit,
 * and a timeout.
 *
 * Real parsers do the reading, `saxes` (the strict XML parser jsdom uses) for
 * the document and `css-tree` for its CSS: text screening cannot follow XML
 * character references, CSS escapes, or comments, which is how links get
 * past it.
 */
export async function rasterizeSvg(
  bytes: Uint8Array,
  options: { deadlineMs?: number } = {},
): Promise<{ buffer: Buffer; size: number }> {
  let clean: string;
  try {
    clean = sanitize(decodeUtf8(bytes));
  } catch (error) {
    if (error instanceof Rejected) {
      throw new UnsupportedMediaTypeException(error.message);
    }
    throw new UnsupportedMediaTypeException(UNREADABLE);
  }

  return renderInChild(Buffer.from(clean, "utf8"), options);
}

/**
 * Renders in a child process (svg-render-child) that is killed at the
 * deadline: one librsvg call cannot be interrupted, and in this process it
 * would hold one of libuv's few worker threads, which file, DNS, and crypto
 * calls share, for as long as it ran.
 */
async function renderInChild(
  svg: Buffer,
  options: { deadlineMs?: number },
): Promise<{ buffer: Buffer; size: number }> {
  await renders.acquire();
  try {
    const result = await runChild(
      svg,
      options.deadlineMs ?? RENDER_DEADLINE_MS,
    );
    if (result.kind === "png") {
      return { buffer: result.png, size: result.png.length };
    }
    switch (result.kind) {
      case "too-big":
        throw new PayloadTooLargeException(
          "This SVG is too detailed: its picture is over 8 MB.",
        );
      case "deadline":
      case "too-many-pixels":
        throw new UnsupportedMediaTypeException(TOO_COMPLEX);
      default:
        throw new UnsupportedMediaTypeException(UNREADABLE);
    }
  } finally {
    renders.release();
  }
}

type ChildResult =
  | { kind: "png"; png: Buffer }
  | { kind: "too-big" | "deadline" | "too-many-pixels" | "failed" };

function runChild(svg: Buffer, deadlineMs: number): Promise<ChildResult> {
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      [
        RENDER_CHILD,
        JSON.stringify({ size: SVG_RENDER_SIZE, maxPixels: MAX_IMAGE_PIXELS }),
      ],
      { stdio: ["pipe", "pipe", "pipe"] },
    );
    let settled: ChildResult | null = null;
    const finish = (result: ChildResult) => {
      if (settled) return;
      settled = result;
      clearTimeout(timer);
      if (child.exitCode === null) child.kill("SIGKILL");
      resolve(result);
    };
    const timer = setTimeout(() => finish({ kind: "deadline" }), deadlineMs);

    const output: Buffer[] = [];
    let outputBytes = 0;
    let errorText = "";
    child.stdout.on("data", (chunk: Buffer) => {
      outputBytes += chunk.length;
      if (outputBytes > MAX_IMAGE_BYTES) finish({ kind: "too-big" });
      else output.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      errorText = (errorText + chunk.toString("utf8")).slice(0, 200);
    });
    child.on("error", () => finish({ kind: "failed" }));
    child.on("close", (code) => {
      if (code === 0 && outputBytes > 0) {
        finish({ kind: "png", png: Buffer.concat(output) });
      } else {
        finish({
          kind:
            errorText.trim() === "too-many-pixels"
              ? "too-many-pixels"
              : "failed",
        });
      }
    });
    // The child may die before reading everything; its exit is reported
    // through "close" above.
    child.stdin.on("error", () => undefined);
    child.stdin.end(svg);
  });
}

/** A counting semaphore: callers past `limit` wait their turn. */
class Semaphore {
  private active = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(private readonly limit: number) {}

  async acquire() {
    if (this.active < this.limit) {
      this.active += 1;
      return;
    }
    await new Promise<void>((resolve) => this.waiting.push(resolve));
  }

  release() {
    const next = this.waiting.shift();
    if (next) next();
    else this.active -= 1;
  }
}

const renders = new Semaphore(MAX_PARALLEL_RENDERS);

function decodeUtf8(bytes: Uint8Array): string {
  const head = bytes.subarray(0, 4);
  const utf16or32Bom =
    (head[0] === 0xfe && head[1] === 0xff) ||
    (head[0] === 0xff && head[1] === 0xfe) ||
    (head[0] === 0 && head[1] === 0 && head[2] === 0xfe && head[3] === 0xff);
  if (utf16or32Bom || bytes.includes(0)) throw new Rejected(NOT_UTF8);
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Rejected(NOT_UTF8);
  }
  const declared = /^\s*<\?xml\s[^>]*?\bencoding\s*=\s*["']([^"']*)["']/.exec(
    text,
  );
  if (declared && !/^utf-?8$/i.test(declared[1] ?? "")) {
    throw new Rejected(NOT_UTF8);
  }
  return text;
}

function sanitize(text: string): string {
  const parser = new SaxesParser();
  const stack: SvgElement[] = [];
  let root: SvgElement | undefined;
  let skipping = 0;
  let elements = 0;
  let uses = 0;
  let filters = 0;
  // Rendered pixels per user unit, set from the root element.
  let pixelsPerUnit = SVG_RENDER_SIZE;
  let blurs = false;
  let enlarges = false;

  parser.on("doctype", () => {
    throw new Rejected(DOCTYPE);
  });
  // <?xml-stylesheet?> and other instructions can load files.
  parser.on("processinginstruction", () => {
    throw new Rejected(LINKS);
  });
  parser.on("opentag", (tag) => {
    if (skipping === 0 && REFUSED_ELEMENTS.has(tag.name)) {
      throw new Rejected(refusedElement(tag.name));
    }
    if (
      skipping > 0 ||
      !ALLOWED_ELEMENTS.has(tag.name) ||
      stack.at(-1)?.name === "style"
    ) {
      skipping += 1;
      return;
    }
    elements += 1;
    if (tag.name === "use") uses += 1;
    if (tag.name === "filter" || tag.name.startsWith("fe")) filters += 1;
    if (
      elements > MAX_ELEMENTS ||
      uses > MAX_USE_ELEMENTS ||
      filters > MAX_FILTER_ELEMENTS ||
      stack.length >= MAX_DEPTH
    ) {
      throw new Rejected(TOO_COMPLEX);
    }
    const parent = stack.at(-1);
    if (!parent) pixelsPerUnit = renderScale(tag.attributes);
    if (
      tag.name === "filter" &&
      tag.attributes.primitiveUnits?.trim() === "objectBoundingBox"
    ) {
      throw new Rejected(
        'This SVG uses primitiveUnits="objectBoundingBox" on a filter, which uploads do not support.',
      );
    }
    if (BLUR_ELEMENTS.has(tag.name)) {
      blurs = true;
      checkBlur(tag.name, tag.attributes.stdDeviation, pixelsPerUnit);
    }
    if (enlargesContent(tag.name, tag.attributes, !parent)) enlarges = true;
    const references: string[] = [];
    const element: SvgElement = {
      name: tag.name,
      attributes: cleanAttributes(tag.name, tag.attributes, references),
      children: [],
      references,
    };
    if (parent) {
      parent.children.push(element);
    } else {
      const xmlns = tag.attributes.xmlns;
      if (root || (xmlns !== undefined && xmlns !== SVG_NS)) {
        throw new Error("not an SVG document");
      }
      root = element;
    }
    stack.push(element);
  });
  parser.on("closetag", () => {
    if (skipping > 0) {
      skipping -= 1;
      return;
    }
    const element = stack.pop();
    // A stylesheet can arrive in several text and CDATA pieces; it is checked
    // whole, since a url( can be split between them.
    if (element?.name === "style") {
      const text = element.children.join("");
      element.children = [cleanCss(text, "stylesheet", element.references)];
    }
  });
  const addText = (value: string) => {
    const parent = stack.at(-1);
    if (skipping > 0 || !parent) return;
    parent.children.push(value);
  };
  parser.on("text", addText);
  parser.on("cdata", addText);

  parser.write(text).close();

  if (!root || root.name !== "svg") throw new Error("not an SVG document");
  root.attributes = [
    ["xmlns", SVG_NS],
    ["xmlns:xlink", XLINK_NS],
    ...root.attributes,
  ];
  // A blur's cost grows with its radius in rendered pixels, which anything
  // that enlarges content multiplies.
  if (blurs && enlarges) throw new Rejected(BLUR_AND_ENLARGE);
  checkExpansion(root, elements);
  return serialize(root);
}

function cleanAttributes(
  element: string,
  attributes: Record<string, string>,
  references: string[],
): [string, string][] {
  const kept: [string, string][] = [];
  for (const [name, value] of Object.entries(attributes)) {
    // The root gets the two namespaces the output uses; no others are kept.
    if (name.startsWith("xmlns")) continue;
    if (name.includes(":") && !PREFIXED_ATTRIBUTES.has(name)) continue;
    if (/^on/i.test(name)) continue;
    if (name === "href" || name === "xlink:href") {
      // A link a reader would follow; the renderer never loads it.
      if (element === "a") continue;
      const target = value.trim();
      if (element === "image") {
        if (!RASTER_DATA_URI.test(target)) throw new Rejected(LINKS);
      } else if (REFERENCING_ELEMENTS.has(element)) {
        if (!/^#\S+$/.test(target)) throw new Rejected(LINKS);
        references.push(target.slice(1));
      } else {
        throw new Rejected(
          `This SVG uses href on <${element}>, which uploads do not support.`,
        );
      }
      kept.push([name, value]);
    } else if (name === "style") {
      kept.push([name, cleanCss(value, "declarationList", references)]);
    } else if (/[(\\]/.test(value)) {
      // Presentation attributes are CSS values, so any that could hold a
      // function or an escape is read as CSS. Without either, a value cannot
      // name a resource, so path data and the like are kept as written.
      kept.push([name, cleanCss(value, "value", references)]);
    } else {
      kept.push([name, value]);
    }
  }
  return kept;
}

function isAllowedReference(value: string): boolean {
  const reference = value.trim();
  return /^#[^\s]*$/.test(reference) || RASTER_DATA_URI.test(reference);
}

/**
 * Parses CSS, refuses anything that could load a resource, adds the ids its
 * url(#id) values name to `references`, and returns CSS regenerated from the
 * checked syntax tree. Text the parser cannot read is
 * refused: it would reach the renderer unchecked.
 */
function cleanCss(
  css: string,
  context: "stylesheet" | "declarationList" | "value",
  references: string[],
): string {
  const ast = csstree.parse(css, {
    context,
    onParseError: () => {
      throw new Rejected(CSS_UNREADABLE);
    },
  });
  csstree.walk(ast, (node) => {
    switch (node.type) {
      case "Raw":
        throw new Rejected(CSS_UNREADABLE);
      case "Url":
        if (!isAllowedReference(node.value)) throw new Rejected(LINKS);
        // The decoded value, so the id matches however the CSS wrote it.
        if (node.value.startsWith("#")) references.push(node.value.slice(1));
        break;
      case "Function":
        if (CSS_LOADING_FUNCTIONS.has(cssName(node.name))) {
          throw new Rejected(LINKS);
        }
        break;
      case "Declaration":
        // Checked by name, decoded, so an escaped name is caught too. The
        // transform attribute is supported; these properties are not.
        if (CSS_TRANSFORM_PROPERTIES.has(cssName(node.property))) {
          throw new Rejected(
            "This SVG uses a CSS transform property, which uploads do not support. Use the transform attribute instead.",
          );
        }
        break;
      case "Atrule":
        // @import, @font-face, and the rest can load resources or change how
        // later rules are read; only conditional @media blocks are kept.
        if (cssName(node.name) !== "media") throw new Rejected(LINKS);
        break;
    }
  });
  return csstree.generate(ast);
}

function cssName(name: string): string {
  return csstree.ident.decode(name).toLowerCase();
}

/**
 * Rendered pixels per user unit, at most: the picture's longer side is
 * SVG_RENDER_SIZE pixels, and dividing by the shorter side gives the larger
 * of the two axes' scales. Without a readable size, the largest plausible
 * scale, so a blur is never under-counted. A root preserveAspectRatio other
 * than the default could stretch one axis further, so it is refused.
 */
function renderScale(attributes: Record<string, string>): number {
  const aspect = attributes.preserveAspectRatio?.trim();
  if (aspect && aspect !== "xMidYMid" && aspect !== "xMidYMid meet") {
    throw new Rejected(
      "This SVG sets preserveAspectRatio on its root element, which uploads do not support.",
    );
  }
  const viewBox = (attributes.viewBox ?? "")
    .split(/[\s,]+/)
    .filter(Boolean)
    .map(Number);
  const extent =
    viewBox.length === 4
      ? Math.min(viewBox[2]!, viewBox[3]!)
      : Math.min(
          parseFloat(attributes.width ?? ""),
          parseFloat(attributes.height ?? ""),
        );
  return Number.isFinite(extent) && extent > 0
    ? SVG_RENDER_SIZE / Math.min(extent, SVG_RENDER_SIZE * 1000)
    : SVG_RENDER_SIZE;
}

// The blur radius a primitive uses when stdDeviation is left out.
const DEFAULT_BLUR: Record<string, string> = {
  feGaussianBlur: "0",
  feDropShadow: "2",
};

function checkBlur(
  element: string,
  stdDeviation: string | undefined,
  pixelsPerUnit: number,
) {
  const radii = (stdDeviation ?? DEFAULT_BLUR[element] ?? "0")
    .split(/[\s,]+/)
    .filter(Boolean);
  for (const radius of radii) {
    const pixels = Math.abs(Number(radius)) * pixelsPerUnit;
    if (!Number.isFinite(pixels) || pixels > MAX_BLUR_PIXELS) {
      throw new Rejected(TOO_COMPLEX);
    }
  }
}

/**
 * Whether an element can draw its content larger than its user units: a
 * nested viewport, a viewBox fitted to a new size, units relative to an
 * element's bounding box, or a transform that scales up.
 */
function enlargesContent(
  name: string,
  attributes: Record<string, string>,
  isRoot: boolean,
): boolean {
  const is = (attribute: string, value: string) =>
    attributes[attribute]?.trim() === value;
  if (name === "svg" && !isRoot) return true;
  if ((name === "symbol" || name === "pattern") && attributes.viewBox) {
    return true;
  }
  if (
    is("patternContentUnits", "objectBoundingBox") ||
    is("maskContentUnits", "objectBoundingBox") ||
    is("clipPathUnits", "objectBoundingBox")
  ) {
    return true;
  }
  return [attributes.transform, attributes.patternTransform].some(
    (transform) => transform !== undefined && maxScale(transform) > 1 + 1e-9,
  );
}

/**
 * The most a transform list stretches any direction: the largest singular
 * value of its combined linear part. Unknown syntax counts as unbounded.
 */
function maxScale(transform: string): number {
  let [a, b, c, d] = [1, 0, 0, 1];
  const functions = /([a-zA-Z]+)\s*\(([^)]*)\)/g;
  if (transform.replace(functions, "").replace(/[\s,]/g, "") !== "") {
    return Infinity;
  }
  for (const [, name, args] of transform.matchAll(functions)) {
    const n = args!
      .split(/[\s,]+/)
      .filter(Boolean)
      .map(Number);
    if (n.some((value) => !Number.isFinite(value))) return Infinity;
    const angle = ((n[0] ?? 0) * Math.PI) / 180;
    let m: [number, number, number, number];
    switch (name) {
      case "matrix":
        m = [n[0] ?? 1, n[1] ?? 0, n[2] ?? 0, n[3] ?? 1];
        break;
      case "translate":
        m = [1, 0, 0, 1];
        break;
      case "scale":
        m = [n[0] ?? 1, 0, 0, n[1] ?? n[0] ?? 1];
        break;
      case "rotate":
        m = [
          Math.cos(angle),
          Math.sin(angle),
          -Math.sin(angle),
          Math.cos(angle),
        ];
        break;
      case "skewX":
        m = [1, 0, Math.tan(angle), 1];
        break;
      case "skewY":
        m = [1, Math.tan(angle), 0, 1];
        break;
      default:
        return Infinity;
    }
    [a, b, c, d] = [
      a * m[0] + c * m[1],
      b * m[0] + d * m[1],
      a * m[2] + c * m[3],
      b * m[2] + d * m[3],
    ];
  }
  const sum = a * a + b * b + c * c + d * d;
  const det = a * d - b * c;
  return Math.sqrt(
    (sum + Math.sqrt(Math.max(0, sum * sum - 4 * det * det))) / 2,
  );
}

/**
 * Counts the elements the renderer would draw once every reference is
 * followed: a <use> draws its target, and a url(#id) property draws the
 * pattern, mask, clip path, or filter it names each time an element uses it.
 * A rule in a stylesheet can apply to every element, so each id a stylesheet
 * names counts once per element. Refuses cycles and documents that would
 * draw more than MAX_DRAWN_ELEMENTS.
 */
function checkExpansion(root: SvgElement, elementCount: number) {
  const byId = new Map<string, SvgElement>();
  const stylesheetIds: string[] = [];
  const index = (element: SvgElement) => {
    const id = element.attributes.find(([name]) => name === "id")?.[1];
    if (id !== undefined && !byId.has(id)) byId.set(id, element);
    if (element.name === "style") stylesheetIds.push(...element.references);
    for (const child of element.children) {
      if (typeof child !== "string") index(child);
    }
  };
  index(root);

  const drawn = new Map<SvgElement, number>();
  const visiting = new Set<SvgElement>();
  const count = (element: SvgElement): number => {
    const known = drawn.get(element);
    if (known !== undefined) return known;
    if (visiting.has(element)) throw new Rejected(TOO_COMPLEX);
    visiting.add(element);
    let total = 1;
    for (const child of element.children) {
      if (typeof child !== "string") total += count(child);
    }
    const references = element.name === "style" ? [] : element.references;
    for (const id of references) {
      const target = byId.get(id);
      if (target) total += count(target);
      if (total > MAX_DRAWN_ELEMENTS) throw new Rejected(TOO_COMPLEX);
    }
    if (total > MAX_DRAWN_ELEMENTS) throw new Rejected(TOO_COMPLEX);
    visiting.delete(element);
    drawn.set(element, total);
    return total;
  };
  let total = count(root);
  for (const id of new Set(stylesheetIds)) {
    const target = byId.get(id);
    if (target) total += count(target) * elementCount;
    if (total > MAX_DRAWN_ELEMENTS) throw new Rejected(TOO_COMPLEX);
  }
}

function serialize(element: SvgElement): string {
  const attributes = element.attributes
    .map(([name, value]) => ` ${name}="${escapeXml(value, true)}"`)
    .join("");
  const children = element.children
    .map((child) =>
      typeof child === "string" ? escapeXml(child, false) : serialize(child),
    )
    .join("");
  return `<${element.name}${attributes}>${children}</${element.name}>`;
}

function escapeXml(value: string, attribute: boolean): string {
  const escaped = value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  return attribute
    ? escaped
        .replace(/"/g, "&quot;")
        .replace(/\t/g, "&#9;")
        .replace(/\n/g, "&#10;")
        .replace(/\r/g, "&#13;")
    : escaped;
}
