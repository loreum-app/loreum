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

  it("renders an Inkscape emblem with inline styles, editor metadata, and linked gradients", async () => {
    const inkscape =
      Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<!-- Created with Inkscape (http://www.inkscape.org/) -->
<svg xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
  xmlns:svg="http://www.w3.org/2000/svg" ${NS} ${XLINK}
  xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd"
  xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape"
  width="100" height="100" viewBox="0 0 100 100" version="1.1" id="svg8" inkscape:version="1.3" sodipodi:docname="emblem.svg">
  <sodipodi:namedview id="base" pagecolor="#ffffff" inkscape:zoom="2"/>
  <metadata id="metadata5"><rdf:RDF><dc:title>Emblem</dc:title></rdf:RDF></metadata>
  <defs id="defs2">
    <linearGradient inkscape:collect="always" id="linearGradient1"><stop style="stop-color:#ffcc00;stop-opacity:1" offset="0" id="stop1"/><stop style="stop-color:#ffcc00;stop-opacity:1" offset="1" id="stop2"/></linearGradient>
    <linearGradient inkscape:collect="always" xlink:href="#linearGradient1" id="linearGradient2" x1="0" y1="0" x2="100" y2="0" gradientUnits="userSpaceOnUse" gradientTransform="matrix(1,0,0,1,0,0)"/>
  </defs>
  <g inkscape:label="Layer 1" inkscape:groupmode="layer" id="layer1">
    <rect style="fill:url(#linearGradient2);fill-opacity:1;stroke:#000000;stroke-width:0;stroke-linecap:round;stroke-linejoin:round;stroke-miterlimit:4;stroke-dasharray:none" id="rect1" width="100" height="100" x="0" y="0"/>
    <circle style="fill:#1a1aff;fill-opacity:1;stroke:none" id="circle1" cx="50" cy="20" r="8" transform="rotate(0 50 50)"/>
  </g>
</svg>`);

    const { buffer } = await rasterizeSvg(inkscape);

    const pixel = async (x: number, y: number) => {
      const { data } = await sharp(buffer)
        .extract({ left: x, top: y, width: 1, height: 1 })
        .removeAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      return [...data];
    };
    expect(await pixel(1024, 1600)).toEqual([255, 204, 0]);
    expect(await pixel(1024, 410)).toEqual([26, 26, 255]);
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
    [
      "a CSS url() split across two CDATA sections",
      `<style><![CDATA[rect { fill: u]]><![CDATA[rl(http://example.test/a.png) }]]></style><rect width="64" height="64"/>`,
    ],
    [
      "a CSS url() after escaped comment markers",
      `<rect width="64" height="64" style="fill: \\2f\\2a; stroke: url(http://example.test/a.png)"/>`,
    ],
    [
      "a CSS url() whose address is written with escapes",
      `<rect width="64" height="64" style="fill: url(\\66ile:///etc/passwd)"/>`,
    ],
    [
      "a font loaded with @font-face",
      `<style>@font-face { font-family: X; src: local(Arial) }</style>`,
    ],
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

  it("refuses a filter with more than eight primitives", async () => {
    const offsets = '<feOffset dx="1"/>'.repeat(9);

    await expect(
      rasterizeSvg(
        svg(
          `<filter id="f">${offsets}</filter><rect width="64" height="64" filter="url(#f)"/>`,
        ),
      ),
    ).rejects.toThrow(TOO_COMPLEX);
  });

  it("refuses more than 32 filter primitives across all filters", async () => {
    // Five filters of eight: each within its own limit, 40 in all.
    const filters = Array.from(
      { length: 5 },
      (_, i) => `<filter id="f${i}">${'<feOffset dx="1"/>'.repeat(8)}</filter>`,
    ).join("");

    await expect(
      rasterizeSvg(
        svg(`${filters}<rect width="64" height="64" filter="url(#f0)"/>`),
      ),
    ).rejects.toThrow(TOO_COMPLEX);
  });

  it("renders a filter of a few primitives", async () => {
    const { buffer } = await rasterizeSvg(
      svg(
        '<filter id="f"><feOffset dx="2" dy="2"/><feFlood flood-color="black"/><feComposite operator="in" in2="SourceAlpha"/><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter><circle cx="32" cy="32" r="20" fill="gold" filter="url(#f)"/>',
      ),
    );

    expect((await sharp(buffer).metadata()).format).toBe("png");
  });

  it("refuses an SVG with too many elements", async () => {
    const dots = '<circle r="1"/>'.repeat(20_000);

    await expect(rasterizeSvg(svg(dots))).rejects.toThrow(TOO_COMPLEX);
  });

  it("refuses a marker drawn at each of half a million path vertices", async () => {
    // From a reported denial of service: this rendered for over 75 seconds.
    const shapes = '<rect width="1" height="1"/>'.repeat(5000);
    const path = "M0 0" + "l0.0001 0".repeat(500_000);
    const started = Date.now();

    await expect(
      rasterizeSvg(
        svg(
          `<marker id="m" markerWidth="1" markerHeight="1">${shapes}</marker><path d="${path}" marker-mid="url(#m)" stroke="black"/>`,
          'width="100" height="100"',
        ),
      ),
    ).rejects.toThrow("This SVG uses <marker>, which uploads do not support.");
    expect(Date.now() - started).toBeLessThan(5000);
  });

  it("refuses feImage", async () => {
    await expect(
      rasterizeSvg(
        svg(
          '<filter id="f"><feImage href="#r"/></filter><rect id="r" width="8" height="8" filter="url(#f)"/>',
        ),
      ),
    ).rejects.toThrow("This SVG uses <feImage>, which uploads do not support.");
  });

  it("counts every element that paints with a pattern as drawing the pattern again", async () => {
    // 1,100 elements and no <use>: under the element and <use> caps.
    const tile = '<rect width="1" height="1"/>'.repeat(1000);
    const painted = '<rect width="64" height="64" fill="url(#p)"/>'.repeat(100);

    await expect(
      rasterizeSvg(
        svg(
          `<pattern id="p" width="10" height="10" patternUnits="userSpaceOnUse">${tile}</pattern>${painted}`,
        ),
      ),
    ).rejects.toThrow(TOO_COMPLEX);
  });

  it("counts a pattern named in a stylesheet as drawn by every element", async () => {
    const tile = '<rect width="1" height="1"/>'.repeat(600);
    const shapes = '<circle r="2"/>'.repeat(100);

    await expect(
      rasterizeSvg(
        svg(
          `<style>circle { fill: url(#p) }</style><pattern id="p" width="10" height="10" patternUnits="userSpaceOnUse">${tile}</pattern>${shapes}`,
        ),
      ),
    ).rejects.toThrow(TOO_COMPLEX);
  });

  it.each([
    ["feTurbulence", '<feTurbulence baseFrequency="0.05" numOctaves="2"/>'],
    ["feMorphology", '<feMorphology radius="1"/>'],
    [
      "feConvolveMatrix",
      '<feConvolveMatrix order="3" kernelMatrix="0 0 0 0 1 0 0 0 0"/>',
    ],
  ])(
    "refuses %s, whose cost grows with its settings",
    async (name, primitive) => {
      await expect(
        rasterizeSvg(
          svg(
            `<filter id="f">${primitive}</filter><rect width="64" height="64" filter="url(#f)"/>`,
          ),
        ),
      ).rejects.toThrow(
        `This SVG uses <${name}>, which uploads do not support.`,
      );
    },
  );

  it("refuses filter primitives measured in bounding-box units", async () => {
    await expect(
      rasterizeSvg(
        svg(
          '<filter id="f" primitiveUnits="objectBoundingBox"><feGaussianBlur stdDeviation="0.1"/></filter><rect width="64" height="64" filter="url(#f)"/>',
        ),
      ),
    ).rejects.toThrow(
      'This SVG uses primitiveUnits="objectBoundingBox" on a filter, which uploads do not support.',
    );
  });

  it("renders a soft shadow of a few pixels", async () => {
    const { buffer } = await rasterizeSvg(
      svg(
        '<filter id="f"><feGaussianBlur stdDeviation="1"/></filter><circle cx="32" cy="32" r="20" filter="url(#f)"/>',
      ),
    );

    expect((await sharp(buffer).metadata()).format).toBe("png");
  });

  it("measures a blur in rendered pixels, so a small number in a tiny viewBox is refused", async () => {
    // One user unit becomes 2,048 pixels, so this blur is 2,048 pixels wide.
    await expect(
      rasterizeSvg(
        svg(
          '<filter id="f"><feGaussianBlur stdDeviation="1"/></filter><rect width="1" height="1" filter="url(#f)"/>',
          'viewBox="0 0 1 1"',
        ),
      ),
    ).rejects.toThrow(TOO_COMPLEX);
  });

  it("refuses a blur in a document that scales content up", async () => {
    await expect(
      rasterizeSvg(
        svg(
          '<filter id="f"><feGaussianBlur stdDeviation="1"/></filter><g transform="translate(1 1) scale(500)"><rect width="1" height="1" filter="url(#f)"/></g>',
        ),
      ),
    ).rejects.toThrow(
      "This SVG blurs content that it also enlarges, which uploads do not support.",
    );
  });

  it("refuses href on a pattern, which would inherit another pattern's content uncounted", async () => {
    const tile = '<rect width="1" height="1"/>'.repeat(10);

    await expect(
      rasterizeSvg(
        svg(
          `<pattern id="a" width="4" height="4" patternUnits="userSpaceOnUse">${tile}</pattern><pattern id="b" href="#a"/><rect width="64" height="64" fill="url(#b)"/>`,
        ),
      ),
    ).rejects.toThrow(
      "This SVG uses href on <pattern>, which uploads do not support.",
    );
  });

  it("counts a reference whose id needs escaping in CSS", async () => {
    // css-tree writes this back as url(#p\)), which a pattern on the
    // regenerated text would misread; the decoded value names the pattern.
    const tile = '<rect width="1" height="1"/>'.repeat(1000);
    const painted = '<rect width="64" height="64" fill="url(\'#p)\')"/>'.repeat(
      100,
    );

    await expect(
      rasterizeSvg(
        svg(
          `<pattern id="p)" width="10" height="10" patternUnits="userSpaceOnUse">${tile}</pattern>${painted}`,
        ),
      ),
    ).rejects.toThrow(TOO_COMPLEX);
  });

  it("stops a render that runs past its deadline, and renders the next one", async () => {
    const emblem = svg('<circle cx="32" cy="32" r="30" fill="gold"/>');
    const started = Date.now();

    await expect(rasterizeSvg(emblem, { deadlineMs: 1 })).rejects.toThrow(
      TOO_COMPLEX,
    );
    expect(Date.now() - started).toBeLessThan(2000);

    const { buffer } = await rasterizeSvg(emblem);
    expect((await sharp(buffer).metadata()).format).toBe("png");
  });

  it("kills a render that stays within every cap but runs past the deadline", async () => {
    // 9,000 overlapping translucent gradient circles: under the element cap,
    // and over a minute of rendering at 2,048 pixels.
    const circles =
      '<circle cx="50" cy="50" r="70" fill="url(#g)" opacity="0.5"/>'.repeat(
        9000,
      );
    const heavy = svg(
      `<defs><radialGradient id="g"><stop offset="0" stop-color="red"/><stop offset="1" stop-color="blue" stop-opacity="0.3"/></radialGradient></defs>${circles}`,
      'width="100" height="100"',
    );
    const started = Date.now();

    await expect(rasterizeSvg(heavy, { deadlineMs: 1000 })).rejects.toThrow(
      TOO_COMPLEX,
    );
    expect(Date.now() - started).toBeLessThan(4000);
  });

  it("refuses a CSS transform property, however its name is written", async () => {
    await expect(
      rasterizeSvg(
        svg(
          '<style>rect { tr\\61nsform: scale(100) }</style><rect width="1" height="1"/>',
        ),
      ),
    ).rejects.toThrow(
      "This SVG uses a CSS transform property, which uploads do not support. Use the transform attribute instead.",
    );
  });

  it("measures a blur against the shorter side of a long, thin viewBox", async () => {
    // 2,048 pixels across 1,000 units is 2 per unit, but across the
    // 1-unit side it is 2,048: a 1-unit blur could be 2,048 pixels.
    await expect(
      rasterizeSvg(
        svg(
          '<filter id="f"><feGaussianBlur stdDeviation="1"/></filter><rect width="1000" height="1" filter="url(#f)"/>',
          'viewBox="0 0 1000 1"',
        ),
      ),
    ).rejects.toThrow(TOO_COMPLEX);
  });

  it("refuses a root preserveAspectRatio that stretches one axis", async () => {
    await expect(
      rasterizeSvg(
        svg(
          '<rect width="1" height="1"/>',
          'viewBox="0 0 1 1" width="1000" height="1" preserveAspectRatio="none"',
        ),
      ),
    ).rejects.toThrow(
      "This SVG sets preserveAspectRatio on its root element, which uploads do not support.",
    );
  });

  it("measures a drop shadow without stdDeviation at its default radius", async () => {
    // feDropShadow blurs by 2 units unless told otherwise: 4,096 pixels here.
    await expect(
      rasterizeSvg(
        svg(
          '<filter id="f"><feDropShadow/></filter><rect width="1" height="1" filter="url(#f)"/>',
          'viewBox="0 0 1 1"',
        ),
      ),
    ).rejects.toThrow(TOO_COMPLEX);
  });

  it("renders an SVG whose declared size is far larger than the picture it becomes", async () => {
    const { buffer } = await rasterizeSvg(
      svg(
        '<rect width="10000" height="10000" fill="red"/>',
        'width="10000" height="10000"',
      ),
    );

    const meta = await sharp(buffer).metadata();
    expect([meta.width, meta.height]).toEqual([2048, 2048]);
  });

  it("refuses an SVG with no size", async () => {
    await expect(rasterizeSvg(svg("<rect/>", ""))).rejects.toThrow(
      "This SVG could not be read. It needs a width and height, or a viewBox.",
    );
  });

  it.each([
    ["letters", "a".repeat(100_000)],
    ["unclosed functions", "a(".repeat(50_000)],
  ])(
    "checks a transform of many %s quickly",
    async (_label, transform) => {
      const start = performance.now();
      await rasterizeSvg(
        svg(`<g transform="${transform}"><rect width="8" height="8"/></g>`),
      ).catch(() => undefined);
      expect(performance.now() - start).toBeLessThan(2000);
    },
    60_000,
  );

  it("refuses a blur under a transform list whose scale it reads past a skew", async () => {
    await expect(
      rasterizeSvg(
        svg(
          '<filter id="f"><feGaussianBlur stdDeviation="1"/></filter><g transform="skewX(10),scale(3)"><rect width="1" height="1" filter="url(#f)"/></g>',
        ),
      ),
    ).rejects.toThrow(
      "This SVG blurs content that it also enlarges, which uploads do not support.",
    );
  });
});
