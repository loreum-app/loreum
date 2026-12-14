/**
 * Renders one sanitized SVG to a PNG in a process of its own (see
 * rasterizeSvg). A single librsvg call cannot be interrupted, so the API
 * kills this process when it runs past its deadline instead of letting it
 * hold a libuv worker thread and a CPU.
 *
 * Input: the SVG on stdin, and JSON `{ size, maxPixels }` as the first
 * argument. Output: the PNG on stdout, or one of "no-size",
 * "too-many-pixels", or "unreadable" on stderr with exit code 1.
 *
 * Kept to syntax Node can run with its types stripped, so tests run it from
 * source.
 */
import sharp from "sharp";

async function main() {
  const { size, maxPixels } = JSON.parse(process.argv[2] ?? "{}") as {
    size: number;
    maxPixels: number;
  };
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  const svg = Buffer.concat(chunks);

  // The declared size only sets the scale; the pixel limit applies to the
  // picture actually rendered, so a large but simple SVG is fine.
  const { width, height } = await sharp(svg, {
    limitInputPixels: false,
  }).metadata();
  if (!width || !height) return fail("no-size");
  // sharp renders an SVG at 72 dpi unless told otherwise.
  const density = Math.min((72 * size) / Math.max(width, height), 100_000);
  const png = await sharp(svg, { density, limitInputPixels: maxPixels })
    .png()
    .toBuffer();
  process.stdout.write(png);
}

function fail(code: string) {
  process.stderr.write(`\n${code}\n`);
  process.exitCode = 1;
}

main().catch((error: Error) => {
  fail(/pixel limit/i.test(error.message) ? "too-many-pixels" : "unreadable");
});
