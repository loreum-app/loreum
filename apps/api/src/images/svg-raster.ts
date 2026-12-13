import {
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from "@nestjs/common";
import * as csstree from "css-tree";
import { SaxesParser } from "saxes";
import sharp from "sharp";
import { MAX_IMAGE_BYTES } from "./image-files";
import { MAX_IMAGE_PIXELS } from "./image-variants";

/** Longest side of the PNG an SVG becomes, in pixels. */
export const SVG_RENDER_SIZE = 2048;

const SNIFF_BYTES = 4096;
const SVG_NS = "http://www.w3.org/2000/svg";
const XLINK_NS = "http://www.w3.org/1999/xlink";

// Bounds on the work one upload can cause. Shapes count once per time a
// <use> draws them, so nested <use> cannot multiply past MAX_DRAWN_ELEMENTS.
const MAX_ELEMENTS = 10_000;
const MAX_DRAWN_ELEMENTS = 50_000;
const MAX_USE_ELEMENTS = 1_000;
const MAX_FILTER_ELEMENTS = 100;
const MAX_DEPTH = 100;
const RENDER_TIMEOUT_SECONDS = 10;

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
  "marker",
  "filter",
  "feBlend",
  "feColorMatrix",
  "feComponentTransfer",
  "feComposite",
  "feConvolveMatrix",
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
  "feImage",
  "feMerge",
  "feMergeNode",
  "feMorphology",
  "feOffset",
  "fePointLight",
  "feSpecularLighting",
  "feSpotLight",
  "feTile",
  "feTurbulence",
]);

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

class Rejected extends Error {}

interface SvgElement {
  name: string;
  attributes: [string, string][];
  children: (SvgElement | string)[];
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

  const source = Buffer.from(clean, "utf8");
  let png: Buffer;
  try {
    const { width, height } = await sharp(source, {
      limitInputPixels: MAX_IMAGE_PIXELS,
    }).metadata();
    if (!width || !height) throw new Error("the SVG has no size");
    // sharp renders an SVG at 72 dpi unless told otherwise.
    const density = Math.min(
      (72 * SVG_RENDER_SIZE) / Math.max(width, height),
      100_000,
    );
    png = await sharp(source, { density, limitInputPixels: MAX_IMAGE_PIXELS })
      .timeout({ seconds: RENDER_TIMEOUT_SECONDS })
      .png()
      .toBuffer();
  } catch (error) {
    throw new UnsupportedMediaTypeException(
      /timeout/i.test((error as Error).message) ? TOO_COMPLEX : UNREADABLE,
    );
  }
  if (png.length > MAX_IMAGE_BYTES) {
    throw new PayloadTooLargeException(
      "This SVG is too detailed: its picture is over 8 MB.",
    );
  }
  return { buffer: png, size: png.length };
}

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

  parser.on("doctype", () => {
    throw new Rejected(DOCTYPE);
  });
  // <?xml-stylesheet?> and other instructions can load files.
  parser.on("processinginstruction", () => {
    throw new Rejected(LINKS);
  });
  parser.on("opentag", (tag) => {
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
    const element: SvgElement = {
      name: tag.name,
      attributes: cleanAttributes(tag.name, tag.attributes),
      children: [],
    };
    const parent = stack.at(-1);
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
      element.children = [cleanCss(element.children.join(""), "stylesheet")];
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
  checkUseExpansion(root);
  return serialize(root);
}

function cleanAttributes(
  element: string,
  attributes: Record<string, string>,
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
      if (!isAllowedReference(value)) throw new Rejected(LINKS);
      kept.push([name, value]);
    } else if (name === "style") {
      kept.push([name, cleanCss(value, "declarationList")]);
    } else if (/[(\\]/.test(value)) {
      // Presentation attributes are CSS values, so any that could hold a
      // function or an escape is read as CSS. Without either, a value cannot
      // name a resource, so path data and the like are kept as written.
      kept.push([name, cleanCss(value, "value")]);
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
 * Parses CSS, refuses anything that could load a resource, and returns CSS
 * regenerated from the checked syntax tree. Text the parser cannot read is
 * refused: it would reach the renderer unchecked.
 */
function cleanCss(
  css: string,
  context: "stylesheet" | "declarationList" | "value",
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
        break;
      case "Function":
        if (CSS_LOADING_FUNCTIONS.has(cssName(node.name))) {
          throw new Rejected(LINKS);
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
 * Counts the elements the renderer would draw once each <use> is replaced by
 * what it refers to, and refuses cycles and documents that would draw more
 * than MAX_DRAWN_ELEMENTS.
 */
function checkUseExpansion(root: SvgElement) {
  const byId = new Map<string, SvgElement>();
  const index = (element: SvgElement) => {
    const id = element.attributes.find(([name]) => name === "id")?.[1];
    if (id !== undefined && !byId.has(id)) byId.set(id, element);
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
    if (element.name === "use") {
      const href = element.attributes.find(
        ([name]) => name === "href" || name === "xlink:href",
      )?.[1];
      const target = href?.trim().startsWith("#")
        ? byId.get(href.trim().slice(1))
        : undefined;
      if (target) total += count(target);
    }
    if (total > MAX_DRAWN_ELEMENTS) throw new Rejected(TOO_COMPLEX);
    visiting.delete(element);
    drawn.set(element, total);
    return total;
  };
  count(root);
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
