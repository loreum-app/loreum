import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { Logger } from "@nestjs/common";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MAX_PARALLEL_RENDERS,
  MAX_WAITING_RENDERS,
  RENDER_ADDRESS_SPACE_KB,
  RetryLaterException,
  renderCommand,
  renderEnv,
  renderSvg,
} from "./svg-render";
import { classifyRenderError } from "./svg-render-child";

const BUSY =
  "Too many SVG files are being turned into pictures right now. Try again in a minute.";
const CANCELLED = "The upload was cancelled before its picture was made.";
const FAILED =
  "Pictures from SVG files can't be made right now. Try again in a minute.";

// 9,000 overlapping translucent gradient circles: over a minute of
// rendering, so it holds its slot until its deadline or an abort.
const HEAVY = Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><defs><radialGradient id="g"><stop offset="0" stop-color="red"/><stop offset="1" stop-color="blue" stop-opacity="0.3"/></radialGradient></defs>${'<circle cx="50" cy="50" r="70" fill="url(#g)" opacity="0.5"/>'.repeat(9000)}</svg>`,
);

/** A render script that does something other than render. */
function script(body: string): string {
  const dir = mkdtempSync(join(tmpdir(), "svg-render-"));
  const file = join(dir, "child.cjs");
  writeFileSync(file, body);
  return file;
}

describe("renderCommand", () => {
  it("starts the render under an address-space limit on Linux, with every value passed as an argument", () => {
    expect(renderCommand("linux", "/app/svg-render-child.js")).toEqual([
      "/bin/sh",
      [
        "-c",
        'ulimit -v "$1" && shift && exec "$@"',
        "sh",
        String(RENDER_ADDRESS_SPACE_KB),
        process.execPath,
        "--disable-wasm-trap-handler",
        "--wasm-max-mem-pages=4096",
        "--max-old-space-size=256",
        "/app/svg-render-child.js",
        '{"size":2048,"maxPixels":50000000}',
      ],
    ]);
  });

  it("starts Node directly elsewhere, where there is no limit to set", () => {
    expect(renderCommand("win32", "C:\\app\\svg-render-child.js")).toEqual([
      process.execPath,
      [
        "--max-old-space-size=256",
        "C:\\app\\svg-render-child.js",
        '{"size":2048,"maxPixels":50000000}',
      ],
    ]);
  });
});

describe("renderEnv", () => {
  const env = {
    PATH: "/usr/bin",
    SystemRoot: "C:\\Windows",
    TEMP: "C:\\Temp",
    DATABASE_URL: "postgres://user:secret@db/loreum",
    R2_SECRET_ACCESS_KEY: "r2-secret",
    SMTP_PASS: "smtp-secret",
    JWT_SECRET: "jwt-secret",
  };

  it("passes only PATH on Linux, with glibc's arenas limited", () => {
    expect(renderEnv(env, "linux")).toEqual({
      PATH: "/usr/bin",
      MALLOC_ARENA_MAX: "2",
    });
  });

  it("adds what Windows needs to start a process, and no secrets", () => {
    expect(renderEnv(env, "win32")).toEqual({
      PATH: "/usr/bin",
      SystemRoot: "C:\\Windows",
      TEMP: "C:\\Temp",
      MALLOC_ARENA_MAX: "2",
    });
  });
});

describe("classifyRenderError", () => {
  it.each([
    ["Input image exceeds pixel limit", "too-many-pixels"],
    ["Input buffer contains unsupported image format", "unreadable"],
    [
      "Input buffer has corrupt header: glib: XML parse error: Error domain 1 code 73",
      "unreadable",
    ],
    ["vips__malloc: out of memory --- size == 64MB", null],
    ["std::bad_alloc", null],
    ["VipsImage: unable to allocate memory", null],
  ])("reads %j as %j", (message, code) => {
    expect(classifyRenderError(message)).toBe(code);
  });
});

describe("renderSvg", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("answers 503 and logs the exit code and output when the render process fails", async () => {
    const logged = vi
      .spyOn(Logger.prototype, "error")
      .mockImplementation(() => undefined);

    const failure = renderSvg(HEAVY, {
      script: script('process.stderr.write("native crash"); process.exit(3);'),
    });

    await expect(failure).rejects.toThrow(FAILED);
    await expect(failure).rejects.toBeInstanceOf(RetryLaterException);
    expect(logged.mock.calls).toEqual([
      [
        'SVG render process failed: exit code 3, signal none, stderr "native crash"',
      ],
    ]);
  });

  it.runIf(process.platform === "linux")(
    "stops a render process that tries to use more memory than its limit",
    async () => {
      vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);

      await expect(
        renderSvg(HEAVY, {
          script: script(
            'Buffer.alloc(4 * 1024 ** 3, 1); process.stdout.write("x");',
          ),
        }),
      ).rejects.toThrow(FAILED);
    },
  );

  describe("while every render slot is busy", () => {
    function occupySlots() {
      const running = Array.from({ length: MAX_PARALLEL_RENDERS }, () => {
        const controller = new AbortController();
        const done = renderSvg(HEAVY, { signal: controller.signal }).catch(
          (error: Error) => error,
        );
        return { controller, done };
      });
      return {
        async release() {
          running.forEach(({ controller }) => controller.abort());
          await Promise.all(running.map(({ done }) => done));
        },
      };
    }

    it("queues a few renders, refuses the next with 503 and Retry-After, and drops queued ones whose client left", async () => {
      const slots = occupySlots();
      const queued = Array.from({ length: MAX_WAITING_RENDERS }, () => {
        const controller = new AbortController();
        const done = renderSvg(HEAVY, { signal: controller.signal }).catch(
          (error: Error) => error,
        );
        return { controller, done };
      });

      const refused = await renderSvg(HEAVY).catch((error: Error) => error);
      queued.forEach(({ controller }) => controller.abort());
      const dropped = await Promise.all(queued.map(({ done }) => done));
      await slots.release();

      expect(refused).toBeInstanceOf(RetryLaterException);
      expect((refused as RetryLaterException).message).toBe(BUSY);
      expect((refused as RetryLaterException).retryAfterSeconds).toBe(30);
      expect(dropped.map((error) => (error as Error).message)).toEqual(
        queued.map(() => CANCELLED),
      );
    });

    it("refuses a render that waits longer than its limit", async () => {
      const slots = occupySlots();
      const started = Date.now();

      const refused = await renderSvg(HEAVY, { maxWaitMs: 200 }).catch(
        (error: Error) => error,
      );
      await slots.release();

      expect((refused as Error).message).toBe(BUSY);
      expect(Date.now() - started).toBeLessThan(2000);
    });
  });

  it("kills a running render when its client leaves", async () => {
    const controller = new AbortController();
    const started = Date.now();
    const render = renderSvg(HEAVY, { signal: controller.signal });

    setTimeout(() => controller.abort(), 300);

    await expect(render).rejects.toThrow(CANCELLED);
    expect(Date.now() - started).toBeLessThan(2000);
  });
});
