import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { loadPictures } from "./world-bible";

/*
 * Pictures here load as a server with a limit would answer: `answer` says
 * whether the request that is made now succeeds.
 */

let requests: { src: string; at: number }[];
let answer: (src: string) => boolean;

function page(count: number): HTMLElement {
  const root = document.createElement("div");
  for (let index = 0; index < count; index += 1) {
    const image = document.createElement("img");
    let state: "waiting" | "loaded" | "failed" = "waiting";
    const src = `https://api.test/images/${index}`;
    const request = () => {
      requests.push({ src, at: Date.now() });
      state = answer(src) ? "loaded" : "failed";
      queueMicrotask(() =>
        image.dispatchEvent(new Event(state === "loaded" ? "load" : "error")),
      );
    };
    Object.defineProperties(image, {
      src: { get: () => src },
      complete: { get: () => state !== "waiting" },
      naturalWidth: { get: () => (state === "loaded" ? 640 : 0) },
      // A picture that was left for later is requested once it is eager.
      loading: { set: () => state === "waiting" && request() },
    });
    image.setAttribute = (name) => {
      if (name === "src") request();
    };
    root.append(image);
  }
  return root;
}

beforeEach(() => {
  vi.useFakeTimers();
  requests = [];
  answer = () => true;
});
afterEach(() => {
  vi.useRealTimers();
});

const load = async (
  root: HTMLElement,
  signal = new AbortController().signal,
) => {
  const onProgress = vi.fn();
  const failed = loadPictures(root, { onProgress, signal });
  await vi.runAllTimersAsync();
  return { failed: await failed, onProgress };
};

it("loads every picture and never asks for more than 20 in a second", async () => {
  const { failed, onProgress } = await load(page(250));

  expect(failed).toBe(0);
  expect(new Set(requests.map(({ src }) => src)).size).toBe(250);
  expect(requests).toHaveLength(250);
  const waits = requests
    .slice(20)
    .map(({ at }, index) => at - requests[index]!.at);
  expect(Math.min(...waits)).toBeGreaterThanOrEqual(1000);
  expect(onProgress).toHaveBeenLastCalledWith(240, 250);
});

it("asks again for a picture that was refused", async () => {
  let refusals = 2;
  answer = (src) => !src.endsWith("/3") || refusals-- <= 0;

  const { failed } = await load(page(5));

  expect(failed).toBe(0);
  expect(requests.filter(({ src }) => src.endsWith("/3"))).toHaveLength(3);
});

it("counts the pictures that still fail after every retry", async () => {
  answer = (src) => !src.endsWith("/3") && !src.endsWith("/4");

  expect((await load(page(5))).failed).toBe(2);
});

it("asks for nothing more once it is stopped", async () => {
  const stop = new AbortController();
  answer = () => {
    stop.abort();
    return true;
  };

  await load(page(60), stop.signal);

  expect(requests).toHaveLength(20);
});
