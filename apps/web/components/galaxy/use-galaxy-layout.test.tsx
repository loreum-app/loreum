import { act, render, renderHook, screen } from "@testing-library/react";
import { Component, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  layoutSignature,
  type LayoutRequest,
  type LayoutResponse,
  type Vec3,
} from "@/lib/galaxy/layout";
import { buildGalaxyModel } from "@/lib/galaxy/model";
import { galaxyFixture } from "@/lib/galaxy/test-fixtures";
import { useGalaxyLayout } from "./use-galaxy-layout";

// The worker is the boundary: the fake records what the hook posts, and each
// test answers with positions of its own.
class FakeWorker {
  static instances: FakeWorker[] = [];
  onmessage: ((event: MessageEvent<LayoutResponse>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  posted: LayoutRequest[] = [];
  terminated = false;
  constructor() {
    FakeWorker.instances.push(this);
  }
  postMessage(request: LayoutRequest) {
    this.posted.push(request);
  }
  terminate() {
    this.terminated = true;
  }
  reply(positions: [string, Vec3][]) {
    this.onmessage?.(new MessageEvent("message", { data: { positions } }));
  }
  fail(message: string) {
    this.onerror?.(new ErrorEvent("error", { message }));
  }
}

/** The one worker the hook started. */
function startedWorker(): FakeWorker {
  expect(FakeWorker.instances).toHaveLength(1);
  return FakeWorker.instances[0]!;
}

const KEY = "loreum:galaxy-layout:v1:star-wars";
const model = buildGalaxyModel(galaxyFixture());
const signature = layoutSignature(model);
const positions: [string, Vec3][] = [
  ["anakin", [1, 2, 3]],
  ["luke", [4, 5, 6]],
  ["leia", [7, 8, 9]],
  ["padme", [10, 11, 12]],
  ["rebels", [13, 14, 15]],
  ["tatooine", [16, 17, 18]],
];
const links: [string, string][] = [
  ["anakin", "luke"],
  ["anakin", "leia"],
  ["luke", "leia"],
  ["leia", "rebels"],
  ["anakin", "padme"],
  ["luke", "tatooine"],
];

beforeEach(() => {
  FakeWorker.instances = [];
  vi.stubGlobal("Worker", FakeWorker);
  window.localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("useGalaxyLayout", () => {
  it("lays out a world with no cached layout in a worker and caches the result", () => {
    const { result } = renderHook(() => useGalaxyLayout(model, "star-wars"));
    expect(result.current).toBeNull();
    const worker = startedWorker();
    expect(worker.posted).toEqual([
      {
        ids: ["anakin", "luke", "leia", "padme", "rebels", "tatooine"],
        links,
        seed: 7,
        warmStart: null,
      },
    ]);

    act(() => worker.reply(positions));

    expect(result.current).toEqual(new Map(positions));
    expect(JSON.parse(window.localStorage.getItem(KEY)!)).toEqual({
      signature,
      positions,
    });
    expect(worker.terminated).toBe(true);
    expect(FakeWorker.instances).toHaveLength(1);
  });

  it("returns cached positions on the first render without starting a worker", () => {
    window.localStorage.setItem(KEY, JSON.stringify({ signature, positions }));
    const { result } = renderHook(() => useGalaxyLayout(model, "star-wars"));
    expect(result.current).toEqual(new Map(positions));
    expect(FakeWorker.instances).toEqual([]);
  });

  it("lays the world out again from the cached positions after an entity is added", () => {
    window.localStorage.setItem(KEY, JSON.stringify({ signature, positions }));
    const base = galaxyFixture();
    const grown = buildGalaxyModel(
      galaxyFixture({
        entities: [...base.entities, { ...base.entities[0]!, id: "yoda" }],
      }),
    );
    const { result } = renderHook(() => useGalaxyLayout(grown, "star-wars"));
    expect(result.current).toBeNull();
    const worker = startedWorker();
    expect(worker.posted).toEqual([
      {
        ids: ["anakin", "luke", "leia", "padme", "rebels", "tatooine", "yoda"],
        links,
        seed: 7,
        warmStart: positions,
      },
    ]);

    const relaid: [string, Vec3][] = [...positions, ["yoda", [0, -40, 300]]];
    act(() => worker.reply(relaid));

    expect(result.current).toEqual(new Map(relaid));
    expect(JSON.parse(window.localStorage.getItem(KEY)!)).toEqual({
      signature: layoutSignature(grown),
      positions: relaid,
    });
  });

  it("ignores a cached entry that is not a layout", () => {
    window.localStorage.setItem(
      KEY,
      JSON.stringify({ signature, positions: [["luke", [1, "2", 3]]] }),
    );
    const { result } = renderHook(() => useGalaxyLayout(model, "star-wars"));
    expect(result.current).toBeNull();
    expect(startedWorker().posted).toEqual([
      expect.objectContaining({ warmStart: null }),
    ]);
  });

  it("still returns the layout when storage refuses to save it", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    const { result } = renderHook(() => useGalaxyLayout(model, "star-wars"));
    act(() => startedWorker().reply(positions));
    expect(result.current).toEqual(new Map(positions));
  });

  it("stops the worker when the component unmounts", () => {
    const { unmount } = renderHook(() => useGalaxyLayout(model, "star-wars"));
    unmount();
    expect(startedWorker().terminated).toBe(true);
  });

  it("reports a worker failure to the nearest error boundary", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    class Boundary extends Component<
      { children: ReactNode },
      { error: Error | null }
    > {
      state = { error: null as Error | null };
      static getDerivedStateFromError(error: Error) {
        return { error };
      }
      render() {
        return this.state.error ? (
          <p>{this.state.error.message}</p>
        ) : (
          this.props.children
        );
      }
    }
    function Galaxy() {
      useGalaxyLayout(model, "star-wars");
      return null;
    }
    render(
      <Boundary>
        <Galaxy />
      </Boundary>,
    );
    act(() => startedWorker().fail("out of memory"));
    expect(
      screen.getByText("The galaxy layout failed: out of memory"),
    ).toBeInTheDocument();
  });
});
