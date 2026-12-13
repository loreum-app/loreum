import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { rasterizeSvg } from "./svg-raster";

const NS = 'xmlns="http://www.w3.org/2000/svg"';
const XLINK = 'xmlns:xlink="http://www.w3.org/1999/xlink"';
// A 1x1 red PNG.
const PNG_DATA =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";
const SVG_DATA = `data:image/svg+xml;base64,${Buffer.from(
  `<svg ${NS} width="10" height="10"><image href="file:///etc/passwd" width="10" height="10"/></svg>`,
).toString("base64")}`;

const svg = (body: string, attributes = 'width="64" height="64"') =>
  Buffer.from(`<svg ${NS} ${XLINK} ${attributes}>${body}</svg>`);

const LINKS =
  "This SVG links to a file or web address. Embed pictures as PNG, JPEG, GIF, or WebP data, and link only to parts of the same SVG.";
const DOCTYPE =
  "This SVG declares a document type or entities, which uploads do not allow.";
const NOT_UTF8 = "This SVG is not UTF-8 text.";
const TOO_COMPLEX = "This SVG is too complex to render.";

describe("rasterizeSvg", () => {
  it("renders an emblem with gradients, text, internal references, and an embedded PNG", async () => {
    const emblem = svg(
      `<defs>
        <linearGradient id="gold"><stop offset="0" stop-color="#fc0"/><stop offset="1" stop-color="#a60"/></linearGradient>
        <path id="ray" d="M32 4 L36 32 L28 32 Z"/>
      </defs>
      <circle cx="32" cy="32" r="30" fill="url(#gold)" style="stroke: url('#gold'); stroke-width: 2"/>
      <use href="#ray"/><use xlink:href="#ray" transform="rotate(90 32 32)"/>
      <image href="${PNG_DATA}" x="28" y="28" width="8" height="8"/>
      <text x="32" y="60" text-anchor="middle" font-size="8">Order</text>`,
    );

    const { buffer } = await rasterizeSvg(emblem);

    const meta = await sharp(buffer).metadata();
    expect(meta.format).toBe("png");
    expect([meta.width, meta.height]).toEqual([2048, 2048]);
  });

  it("renders an SVG that has script and event handlers, which a picture cannot run", async () => {
    const hostile = svg(
      `<script>alert(document.cookie)</script><rect width="64" height="64" fill="red" onload="alert(1)"/>`,
    );

    const { buffer } = await rasterizeSvg(hostile);

    expect((await sharp(buffer).metadata()).format).toBe("png");
  });

  it("renders an SVG sized only by its viewBox", async () => {
    const { buffer } = await rasterizeSvg(
      svg('<rect width="10" height="5"/>', 'viewBox="0 0 10 5"'),
    );

    const meta = await sharp(buffer).metadata();
    expect([meta.width, meta.height]).toEqual([2048, 1024]);
  });

  it.each([
    [
      "a local file",
      `<image href="file:///etc/passwd" width="64" height="64"/>`,
    ],
    [
      "a web address",
      `<image xlink:href="http://169.254.169.254/latest" width="64" height="64"/>`,
    ],
    [
      "a web address written with character references",
      `<image href="&#104;ttp://example.test/a.png" width="64" height="64"/>`,
    ],
    [
      "a nested SVG data URI",
      `<image href="${SVG_DATA}" width="64" height="64"/>`,
    ],
    [
      "a CSS url() written with escapes in a style element",
      `<style>rect { fill: \\75 rl("file:///etc/passwd") }</style><rect width="64" height="64"/>`,
    ],
    [
      "a CSS url() written with escapes in a style attribute",
      `<rect width="64" height="64" style="fill: u\\72l('http://example.test/a.png')"/>`,
    ],
    [
      "a nested SVG data URI in CSS",
      `<rect width="64" height="64" style="fill: url(${SVG_DATA})"/>`,
    ],
    [
      "a presentation attribute pointing at a web address",
      `<rect width="64" height="64" filter="url(http://example.test/f.svg#blur)"/>`,
    ],
    [
      "an escaped @import",
      `<style>@\\69mport "http://example.test/a.css";</style>`,
    ],
    ["an @import", `<style>@import url(#x);</style>`],
  ])("refuses an SVG that links to %s", async (_label, body) => {
    await expect(rasterizeSvg(svg(body))).rejects.toThrow(LINKS);
  });

  it("refuses a stylesheet processing instruction", async () => {
    const source = Buffer.from(
      `<?xml-stylesheet href="http://example.test/a.css"?><svg ${NS} width="8" height="8"/>`,
    );

    await expect(rasterizeSvg(source)).rejects.toThrow(LINKS);
  });

  it.each([
    ["an external DTD", `<!DOCTYPE svg SYSTEM "http://example.test/evil.dtd">`],
    ["an entity", `<!DOCTYPE svg [<!ENTITY x "boom">]>`],
  ])("refuses a document type that declares %s", async (_label, doctype) => {
    const source = Buffer.from(
      `${doctype}<svg ${NS} width="8" height="8"><text>&x;</text></svg>`,
    );

    await expect(rasterizeSvg(source)).rejects.toThrow(DOCTYPE);
  });

  it.each([
    [
      "UTF-16",
      Buffer.from(`\ufeff<svg ${NS} width="8" height="8"/>`, "utf16le"),
    ],
    [
      "text with a NUL byte",
      Buffer.from(`<svg ${NS} width="8" height="8">\0</svg>`),
    ],
    [
      "invalid UTF-8",
      Buffer.concat([
        Buffer.from(`<svg ${NS} width="8" height="8"><text>`),
        Buffer.from([0xc3, 0x28]),
        Buffer.from("</text></svg>"),
      ]),
    ],
    [
      "a declared encoding other than UTF-8",
      Buffer.from(
        `<?xml version="1.0" encoding="ISO-8859-1"?><svg ${NS} width="8" height="8"/>`,
      ),
    ],
  ])("refuses %s", async (_label, source) => {
    await expect(rasterizeSvg(source)).rejects.toThrow(NOT_UTF8);
  });

  it("refuses <use> nesting that would expand into billions of shapes", async () => {
    let defs = '<rect id="l0" width="1" height="1"/>';
    for (let level = 1; level <= 10; level++) {
      const uses = Array.from(
        { length: 10 },
        () => `<use href="#l${level - 1}"/>`,
      ).join("");
      defs += `<g id="l${level}">${uses}</g>`;
    }

    await expect(
      rasterizeSvg(svg(`<defs>${defs}</defs><use href="#l10"/>`)),
    ).rejects.toThrow(TOO_COMPLEX);
  });

  it("refuses a <use> that refers to its own ancestor", async () => {
    await expect(
      rasterizeSvg(svg('<g id="loop"><use href="#loop"/></g>')),
    ).rejects.toThrow(TOO_COMPLEX);
  });

  it("refuses an SVG with too many filter primitives", async () => {
    const blurs = '<feGaussianBlur stdDeviation="5"/>'.repeat(200);

    await expect(
      rasterizeSvg(
        svg(
          `<filter id="f">${blurs}</filter><rect width="64" height="64" filter="url(#f)"/>`,
        ),
      ),
    ).rejects.toThrow(TOO_COMPLEX);
  });

  it("refuses an SVG with too many elements", async () => {
    const dots = '<circle r="1"/>'.repeat(20_000);

    await expect(rasterizeSvg(svg(dots))).rejects.toThrow(TOO_COMPLEX);
  });

  it("refuses an SVG with no size", async () => {
    await expect(rasterizeSvg(svg("<rect/>", ""))).rejects.toThrow(
      "This SVG could not be read. It needs a width and height, or a viewBox.",
    );
  });
});
