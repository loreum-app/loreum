import { afterEach, describe, expect, it, vi } from "vitest";
import { detectWebGL, resetWebGLDetection } from "./webgl";

/** Stubs canvas creation so getContext answers per context name. */
function stubCanvas(getContext: (name: string) => unknown) {
  const requested: string[] = [];
  const realCreateElement = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation(
    (tagName: string, options?: ElementCreationOptions) => {
      if (tagName !== "canvas") return realCreateElement(tagName, options);
      const canvas = realCreateElement("canvas");
      Object.defineProperty(canvas, "getContext", {
        value: (name: string) => {
          requested.push(name);
          return getContext(name);
        },
      });
      return canvas;
    },
  );
  return requested;
}

function fakeContext() {
  const loseContext = vi.fn();
  return {
    context: {
      getExtension: (name: string) =>
        name === "WEBGL_lose_context" ? { loseContext } : null,
    },
    loseContext,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  resetWebGLDetection();
});

describe("detectWebGL", () => {
  it("reports WebGL when a WebGL 2 context is available, and releases it", () => {
    const { context, loseContext } = fakeContext();
    const requested = stubCanvas((name) =>
      name === "webgl2" ? context : null,
    );
    expect(detectWebGL()).toBe(true);
    expect(requested).toEqual(["webgl2"]);
    expect(loseContext).toHaveBeenCalledTimes(1);
  });

  it("falls back to WebGL 1 when WebGL 2 is unavailable", () => {
    const { context, loseContext } = fakeContext();
    const requested = stubCanvas((name) => (name === "webgl" ? context : null));
    expect(detectWebGL()).toBe(true);
    expect(requested).toEqual(["webgl2", "webgl"]);
    expect(loseContext).toHaveBeenCalledTimes(1);
  });

  it("reports no WebGL when neither context can be created", () => {
    const requested = stubCanvas(() => null);
    expect(detectWebGL()).toBe(false);
    expect(requested).toEqual(["webgl2", "webgl"]);
  });

  it("reports no WebGL when context creation throws", () => {
    stubCanvas(() => {
      throw new Error("GPU process unavailable");
    });
    expect(detectWebGL()).toBe(false);
  });

  it("remembers the answer so later mounts create no more contexts", () => {
    const { context } = fakeContext();
    const requested = stubCanvas((name) =>
      name === "webgl2" ? context : null,
    );
    expect([detectWebGL(), detectWebGL(), detectWebGL()]).toEqual([
      true,
      true,
      true,
    ]);
    expect(requested).toEqual(["webgl2"]);
  });
});
