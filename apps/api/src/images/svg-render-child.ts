/**
 * Renders one sanitized SVG to a PNG in a process of its own (see
 * rasterizeSvg). A single librsvg call cannot be interrupted, so the API
 * kills this process when it runs past its deadline instead of letting it
 * hold a libuv worker thread and a CPU.
 *
 * Input: the SVG on stdin, and JSON `{ size, maxPixels }` as the first
 * argument. Output: the PNG on stdout. A picture it refuses ends with exit
 * code 1 and one of "no-size", "too-many-pixels", or "unreadable" as the last
 * line of stderr. Any other failure, such as running out of memory, ends
 * with exit code 70 and the error on stderr, so the API logs it and answers
 * 503 rather than blaming the file.
 *
 * Kept to syntax Node can run with its types stripped, so tests run it from
 * source.
 */
import sharp from "sharp";

/**
 * What a render error says about the picture: a code the API reports to the
 * client as the file's fault, or null for a failure of the renderer itself.
 * Only messages known to describe the input count as the file's fault.
 */
export function classifyRenderError(
  message: string,
): "too-many-pixels" | "unreadable" | null {
  if (/exceeds pixel limit/i.test(message)) return "too-many-pixels";
  if (
    /unsupported image format|corrupt header|XML parse error/i.test(message)
  ) {
    return "unreadable";
  }
  return null;
}

async function main() {
  // One libvips worker thread: each holds its own memory arena, and the
  // process runs under an address-space limit on Linux.
  sharp.concurrency(1);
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

// Runs only when started as the render process, not when a test imports it.
if (/svg-render-child\.[jt]s$/.test(process.argv[1] ?? "")) {
  main().catch((error: Error) => {
    const code = classifyRenderError(error.message);
    if (code) return fail(code);
    process.stderr.write(error.stack ?? error.message);
    process.exitCode = 70;
  });
}
