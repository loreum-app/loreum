import { spawn } from "child_process";
import { extname, join } from "path";
import {
  Logger,
  PayloadTooLargeException,
  ServiceUnavailableException,
  UnsupportedMediaTypeException,
} from "@nestjs/common";
import { MAX_IMAGE_BYTES } from "./image-files";
import { MAX_IMAGE_PIXELS } from "./image-variants";

/** Longest side of the PNG an SVG becomes, in pixels. */
export const SVG_RENDER_SIZE = 2048;

/** How long one render may run before its process is killed. */
export const RENDER_DEADLINE_MS = 10_000;
/** Renders running at once in one API process. */
export const MAX_PARALLEL_RENDERS = 2;
/** Renders that may wait for a turn; more are refused with 503. */
export const MAX_WAITING_RENDERS = 6;
/** How long a render may wait for a turn before it is refused with 503. */
export const MAX_RENDER_WAIT_MS = 20_000;
/** Seconds a refused client is told to wait before trying again. */
export const RENDER_RETRY_AFTER_SECONDS = 30;

/**
 * Address space the render process may use on Linux, in KiB. Node and sharp
 * need about 1.5 GiB of address space to start; libvips renders in tiles, so
 * even a 20,000-pixel picture fits well inside 3 GiB, while a render that
 * tries to hold gigabytes fails. Node's --max-old-space-size does not cover
 * libvips, so the operating system enforces this limit.
 */
export const RENDER_ADDRESS_SPACE_KB = 3 * 1024 * 1024;

/** WebAssembly memory one render process may reserve, in 64 KiB pages (256 MiB). */
const WASM_MAX_MEMORY_PAGES = 4096;

const RENDER_CHILD = join(__dirname, `svg-render-child${extname(__filename)}`);

export const TOO_COMPLEX = "This SVG is too complex to render.";
export const UNREADABLE =
  "This SVG could not be read. It needs a width and height, or a viewBox.";
const RENDERER_FAILED =
  "Pictures from SVG files can't be made right now. Try again in a minute.";
const BUSY =
  "Too many SVG files are being turned into pictures right now. Try again in a minute.";

const logger = new Logger("SvgRender");

/** A 503 that tells the client when to try again. */
export class RetryLaterException extends ServiceUnavailableException {
  constructor(
    message: string,
    readonly retryAfterSeconds = RENDER_RETRY_AFTER_SECONDS,
  ) {
    super(message);
  }
}

export interface RenderOptions {
  /** Overrides RENDER_DEADLINE_MS. */
  deadlineMs?: number;
  /** Overrides MAX_RENDER_WAIT_MS. */
  maxWaitMs?: number;
  /** Aborts when the client has gone: a waiting render is dropped, a running one killed. */
  signal?: AbortSignal;
  /** The render script to run; tests replace it to make a render crash. */
  script?: string;
}

/**
 * Renders a sanitized SVG to a PNG in a child process that is killed at the
 * deadline: one librsvg call cannot be interrupted, and in the API process it
 * would hold one of libuv's few worker threads, which file, DNS, and crypto
 * calls share. At most MAX_PARALLEL_RENDERS run at once and
 * MAX_WAITING_RENDERS wait; beyond that, or after waiting MAX_RENDER_WAIT_MS,
 * the request gets 503 with Retry-After.
 */
export async function renderSvg(
  svg: Buffer,
  options: RenderOptions = {},
): Promise<{ buffer: Buffer; size: number }> {
  const release = await renders.acquire(
    options.maxWaitMs ?? MAX_RENDER_WAIT_MS,
    options.signal,
  );
  try {
    const result = await runChild(svg, options);
    switch (result.kind) {
      case "png":
        return { buffer: result.png, size: result.png.length };
      case "too-big":
        throw new PayloadTooLargeException(
          "This SVG is too detailed: its picture is over 8 MB.",
        );
      case "deadline":
      case "too-many-pixels":
        throw new UnsupportedMediaTypeException(TOO_COMPLEX);
      case "no-size":
      case "unreadable":
        throw new UnsupportedMediaTypeException(UNREADABLE);
      case "aborted":
        throw new RetryLaterException(
          "The upload was cancelled before its picture was made.",
        );
      case "crashed":
        logger.error(
          `SVG render process failed: exit code ${result.code ?? "none"}, signal ${result.signal ?? "none"}, stderr ${JSON.stringify(result.stderr)}`,
        );
        throw new RetryLaterException(RENDERER_FAILED);
      case "spawn-failed":
        logger.error(
          `SVG render process could not start: ${result.error.message}`,
        );
        throw new RetryLaterException(RENDERER_FAILED);
    }
  } finally {
    release();
  }
}

type ChildResult =
  | { kind: "png"; png: Buffer }
  | {
      kind:
        | "too-big"
        | "deadline"
        | "too-many-pixels"
        | "no-size"
        | "unreadable"
        | "aborted";
    }
  | {
      kind: "crashed";
      code: number | null;
      signal: NodeJS.Signals | null;
      stderr: string;
    }
  | { kind: "spawn-failed"; error: Error };

// What the render script reports on stderr for a picture it refuses.
const CHILD_CODES = new Set(["no-size", "unreadable", "too-many-pixels"]);

/**
 * The command that starts the render script. On Linux a shell sets the
 * address-space limit first; the script text is constant and every value is
 * a positional argument, so nothing is interpolated into it. If the limit
 * cannot be set, the shell stops instead of rendering without it. Other
 * platforms (development on Windows or macOS) run without an OS limit.
 */
export function renderCommand(
  platform: NodeJS.Platform,
  script = RENDER_CHILD,
): [string, string[]] {
  const node = [
    process.execPath,
    "--max-old-space-size=256",
    script,
    JSON.stringify({ size: SVG_RENDER_SIZE, maxPixels: MAX_IMAGE_PIXELS }),
  ];
  if (platform !== "linux") return [node[0]!, node.slice(1)];
  const [execPath, ...nodeArgs] = node;
  return [
    "/bin/sh",
    [
      "-c",
      'ulimit -v "$1" && shift && exec "$@"',
      "sh",
      String(RENDER_ADDRESS_SPACE_KB),
      execPath!,
      // V8 reserves about 10 GiB of address space for each WebAssembly
      // memory so it can skip bounds checks, which the limit above forbids.
      // Without this flag any WebAssembly in the process fails to start,
      // including Node's own TypeScript stripping when tests run the script
      // from source. With it, V8 checks bounds in code instead.
      "--disable-wasm-trap-handler",
      // Even then, V8 reserves address space for a WebAssembly memory's
      // whole maximum, 4 GiB, and when the limit refuses that it settles for
      // 2 GiB. Type stripping in tests then leaves the render about 1 GiB,
      // barely what it needs, and a render that needs a little more, such as
      // one with a blur, fails now and then. Type stripping uses a few MiB,
      // and the render itself runs no WebAssembly, so 256 MiB is ample.
      `--wasm-max-mem-pages=${WASM_MAX_MEMORY_PAGES}`,
      ...nodeArgs,
    ],
  ];
}

/**
 * The render process's environment: only what it needs to run, so database
 * URLs, storage keys, and other secrets in the API's environment never reach
 * it. Windows needs SystemRoot and a temporary directory to start a process.
 * MALLOC_ARENA_MAX keeps glibc from reserving an arena per thread, which on a
 * many-core host could use up the address-space limit before rendering.
 */
export function renderEnv(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
): NodeJS.ProcessEnv {
  const keep =
    platform === "win32" ? ["PATH", "SystemRoot", "TEMP", "TMP"] : ["PATH"];
  return {
    ...Object.fromEntries(
      keep.flatMap((name) => (env[name] ? [[name, env[name]]] : [])),
    ),
    MALLOC_ARENA_MAX: "2",
  };
}

function runChild(svg: Buffer, options: RenderOptions): Promise<ChildResult> {
  return new Promise((resolve) => {
    if (options.signal?.aborted) return resolve({ kind: "aborted" });
    const [command, args] = renderCommand(process.platform, options.script);
    const child = spawn(command, args, {
      stdio: ["pipe", "pipe", "pipe"],
      env: renderEnv(process.env, process.platform),
    });
    let settled = false;
    const finish = (result: ChildResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
      if (child.exitCode === null && child.signalCode === null) {
        child.kill("SIGKILL");
      }
      resolve(result);
    };
    const timer = setTimeout(
      () => finish({ kind: "deadline" }),
      options.deadlineMs ?? RENDER_DEADLINE_MS,
    );
    const onAbort = () => finish({ kind: "aborted" });
    options.signal?.addEventListener("abort", onAbort);

    const output: Buffer[] = [];
    let outputBytes = 0;
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      outputBytes += chunk.length;
      if (outputBytes > MAX_IMAGE_BYTES) finish({ kind: "too-big" });
      else output.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString("utf8")).slice(-2000);
    });
    child.on("error", (error) => finish({ kind: "spawn-failed", error }));
    child.on("close", (code, signal) => {
      // The script's code is its last line; Node may print warnings first.
      const reported = stderr.trim().split("\n").at(-1)?.trim() ?? "";
      if (code === 0 && outputBytes > 0) {
        finish({ kind: "png", png: Buffer.concat(output) });
      } else if (code === 1 && CHILD_CODES.has(reported)) {
        finish({
          kind: reported as "no-size" | "unreadable" | "too-many-pixels",
        });
      } else {
        finish({ kind: "crashed", code, signal, stderr: stderr.trim() });
      }
    });
    // The child may die before reading everything; its exit is reported
    // through "close" above.
    child.stdin.on("error", () => undefined);
    child.stdin.end(svg);
  });
}

/**
 * Admits MAX_PARALLEL_RENDERS renders at once and queues up to
 * MAX_WAITING_RENDERS more. A queued render leaves the queue when its wait
 * runs out or its client goes away.
 */
class RenderQueue {
  private running = 0;
  private readonly waiting: { admit: () => void }[] = [];

  constructor(
    private readonly parallel: number,
    private readonly maxWaiting: number,
  ) {}

  /** Resolves with a release function once the render may run. */
  acquire(maxWaitMs: number, signal?: AbortSignal): Promise<() => void> {
    const release = () => {
      const next = this.waiting.shift();
      if (next) next.admit();
      else this.running -= 1;
    };
    if (this.running < this.parallel) {
      this.running += 1;
      return Promise.resolve(release);
    }
    if (this.waiting.length >= this.maxWaiting) {
      return Promise.reject(new RetryLaterException(BUSY));
    }
    return new Promise((resolve, reject) => {
      const leave = (error: Error) => {
        const index = this.waiting.indexOf(entry);
        if (index !== -1) this.waiting.splice(index, 1);
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        reject(error);
      };
      const onAbort = () =>
        leave(
          new RetryLaterException(
            "The upload was cancelled before its picture was made.",
          ),
        );
      const timer = setTimeout(
        () => leave(new RetryLaterException(BUSY)),
        maxWaitMs,
      );
      const entry = {
        admit: () => {
          clearTimeout(timer);
          signal?.removeEventListener("abort", onAbort);
          resolve(release);
        },
      };
      this.waiting.push(entry);
      signal?.addEventListener("abort", onAbort);
    });
  }
}

const renders = new RenderQueue(MAX_PARALLEL_RENDERS, MAX_WAITING_RENDERS);
