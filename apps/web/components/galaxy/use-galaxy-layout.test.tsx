import {
  act,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { Component, type ReactNode } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runLayoutRequest } from "@/lib/galaxy/force-layout";
import {
  layoutSignature,
  type LayoutRequest,
  type LayoutResponse,
  type Vec3,
} from "@/lib/galaxy/layout";
import { buildGalaxyModel } from "@/lib/galaxy/model";
import { galaxyFixture } from "@/lib/galaxy/test-fixtures";
import { useGalaxyLayout } from "./use-galaxy-layout";

vi.mock("@/lib/galaxy/force-layout", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/galaxy/force-layout")>();
  return { ...actual, runLayoutRequest: vi.fn(actual.runLayoutRequest) };
});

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

const WORKSPACE = { audience: "workspace", worldSlug: "star-wars" } as const;
const STORAGE_KEY = "loreum:galaxy-layout:v1:ws:star-wars";
const NOW = 1_700_000_000_000;
const base = galaxyFixture();
const model = buildGalaxyModel(base);
const grown = buildGalaxyModel(
  galaxyFixture({
    entities: [...base.entities, { ...base.entities[0]!, id: "yoda" }],
  }),
);
// Padmé and Tatooine become connected: a new pair, with no new entity.
const newPair = buildGalaxyModel(
  galaxyFixture({
    relationships: [
      ...base.relationships,
      {
        ...base.relationships[0]!,
        id: "r8",
        sourceEntityId: "padme",
        targetEntityId: "tatooine",
      },
    ],
  }),
);
const signature = layoutSignature(model);
const ids = ["anakin", "luke", "leia", "padme", "rebels", "tatooine"];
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

function storeLayout(entries: [string, Vec3][], storedSignature = signature) {
  window.localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({ signature: storedSignature, positions: entries, at: 1 }),
  );
}

function storedLayout(): unknown {
  return JSON.parse(window.localStorage.getItem(STORAGE_KEY)!);
}

function expectFiniteLayoutOf(layout: Map<string, Vec3> | null) {
  expect(layout).not.toBeNull();
  expect([...layout!.keys()]).toEqual(ids);
  for (const position of layout!.values()) {
    expect(position.every(Number.isFinite)).toBe(true);
  }
}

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

function LayoutStatus() {
  const layout = useGalaxyLayout(model, WORKSPACE);
  return <p>{layout ? `Placed ${layout.size}` : "Laying out"}</p>;
}

beforeEach(() => {
  FakeWorker.instances = [];
  vi.stubGlobal("Worker", FakeWorker);
  vi.spyOn(Date, "now").mockReturnValue(NOW);
  window.localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.mocked(runLayoutRequest).mockClear();
});

describe("useGalaxyLayout", () => {
  it("lays out a world with no cached layout in a worker and caches the result", () => {
    const { result } = renderHook(() => useGalaxyLayout(model, WORKSPACE));
    expect(result.current).toBeNull();
    const worker = startedWorker();
    expect(worker.posted).toEqual([{ ids, links, seed: 7, warmStart: null }]);

    act(() => worker.reply(positions));

    expect(result.current).toEqual(new Map(positions));
    expect(storedLayout()).toEqual({ signature, positions, at: NOW });
    expect(worker.terminated).toBe(true);
    expect(FakeWorker.instances).toHaveLength(1);
  });

  it("returns cached positions on the first client render without starting a worker", () => {
    storeLayout(positions);
    const { result } = renderHook(() => useGalaxyLayout(model, WORKSPACE));
    expect(result.current).toEqual(new Map(positions));
    expect(FakeWorker.instances).toEqual([]);
  });

  it("renders no layout on the server, then shows the cached one after hydrating", async () => {
    storeLayout(positions);
    const html = renderToString(<LayoutStatus />);
    expect(html).toBe("<p>Laying out</p>");

    const container = document.createElement("div");
    container.innerHTML = html;
    document.body.appendChild(container);
    const recoverable = vi.fn();
    const root = await act(async () =>
      hydrateRoot(container, <LayoutStatus />, {
        onRecoverableError: recoverable,
      }),
    );

    expect(container.textContent).toBe("Placed 6");
    expect(recoverable).not.toHaveBeenCalled();
    expect(FakeWorker.instances).toEqual([]);
    act(() => root.unmount());
    container.remove();
  });

  it("does not share a layout between the workspace and the wiki", () => {
    storeLayout(positions);
    const { result } = renderHook(() =>
      useGalaxyLayout(model, { audience: "wiki", worldSlug: "star-wars" }),
    );
    expect(result.current).toBeNull();
    expect(startedWorker().posted).toEqual([
      { ids, links, seed: 7, warmStart: null },
    ]);
  });

  it("lays the world out again from the cached positions after an entity is added", () => {
    storeLayout(positions);
    const { result } = renderHook(() => useGalaxyLayout(grown, WORKSPACE));
    expect(result.current).toBeNull();
    const worker = startedWorker();
    expect(worker.posted).toEqual([
      { ids: [...ids, "yoda"], links, seed: 7, warmStart: positions },
    ]);

    const relaid: [string, Vec3][] = [...positions, ["yoda", [0, -40, 300]]];
    act(() => worker.reply(relaid));

    expect(result.current).toEqual(new Map(relaid));
    expect(storedLayout()).toEqual({
      signature: layoutSignature(grown),
      positions: relaid,
      at: NOW,
    });
  });

  it("keeps returning the shown positions while a newly connected pair is laid out, then the new layout", () => {
    const { result, rerender } = renderHook(
      ({ world }) => useGalaxyLayout(world, WORKSPACE),
      { initialProps: { world: model } },
    );
    act(() => startedWorker().reply(positions));
    expect(result.current).toEqual(new Map(positions));

    rerender({ world: newPair });

    expect(result.current).toEqual(new Map(positions));
    expect(FakeWorker.instances).toHaveLength(2);
    const second = FakeWorker.instances[1]!;
    expect(second.posted).toEqual([
      {
        ids,
        links: [...links, ["padme", "tatooine"]],
        seed: 7,
        warmStart: positions,
      },
    ]);
    const relaid: [string, Vec3][] = [
      ["anakin", [1, 2, 3]],
      ["luke", [4, 5, 6]],
      ["leia", [7, 8, 9]],
      ["padme", [10, 11, 12]],
      ["rebels", [13, 14, 15]],
      ["tatooine", [12, 13, 14]],
    ];
    act(() => second.reply(relaid));
    expect(result.current).toEqual(new Map(relaid));
  });

  it("starts a new entity beside its connection while the grown world is laid out", () => {
    const withYoda = buildGalaxyModel(
      galaxyFixture({
        entities: [...base.entities, { ...base.entities[0]!, id: "yoda" }],
        relationships: [
          ...base.relationships,
          {
            ...base.relationships[0]!,
            id: "r8",
            sourceEntityId: "yoda",
            targetEntityId: "tatooine",
          },
        ],
      }),
    );
    const { result, rerender } = renderHook(
      ({ world }) => useGalaxyLayout(world, WORKSPACE),
      { initialProps: { world: model } },
    );
    act(() =>
      startedWorker().reply([
        ["anakin", [1, 2, 3]],
        ["luke", [4, 5, 6]],
        ["leia", [7, 8, 9]],
        ["padme", [10, 11, 12]],
        ["rebels", [13, 14, 15]],
        ["tatooine", [0, 0, 200]],
      ]),
    );

    rerender({ world: withYoda });

    // One link length (95) outward from Tatooine, its only connection.
    expect(result.current).toEqual(
      new Map<string, Vec3>([
        ["anakin", [1, 2, 3]],
        ["luke", [4, 5, 6]],
        ["leia", [7, 8, 9]],
        ["padme", [10, 11, 12]],
        ["rebels", [13, 14, 15]],
        ["tatooine", [0, 0, 200]],
        ["yoda", [0, 0, 295]],
      ]),
    );
  });

  it("returns no layout for another world until that world is laid out", () => {
    const { result, rerender } = renderHook(
      ({ worldSlug }) =>
        useGalaxyLayout(model, { audience: "workspace", worldSlug }),
      { initialProps: { worldSlug: "star-wars" } },
    );
    act(() => startedWorker().reply(positions));

    rerender({ worldSlug: "dune" });

    expect(result.current).toBeNull();
    const second = FakeWorker.instances[1]!;
    expect(second.posted).toEqual([{ ids, links, seed: 7, warmStart: null }]);
  });

  it("keeps the running worker when a refetch leaves the entities and connections unchanged", () => {
    const { rerender } = renderHook(
      ({ world }) => useGalaxyLayout(world, WORKSPACE),
      { initialProps: { world: model } },
    );
    rerender({ world: buildGalaxyModel(galaxyFixture()) });
    const worker = startedWorker();
    expect(worker.terminated).toBe(false);
    expect(worker.posted).toHaveLength(1);
  });

  it("ignores a cached entry that is not a layout", () => {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ signature, positions: [["luke", [1, "2", 3]]] }),
    );
    const { result } = renderHook(() => useGalaxyLayout(model, WORKSPACE));
    expect(result.current).toBeNull();
    expect(startedWorker().posted).toEqual([
      { ids, links, seed: 7, warmStart: null },
    ]);
  });

  it("still returns the layout when storage refuses to save it", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    const { result } = renderHook(() => useGalaxyLayout(model, WORKSPACE));
    act(() => startedWorker().reply(positions));
    expect(result.current).toEqual(new Map(positions));
  });

  it("stops the worker when the component unmounts", () => {
    const { unmount } = renderHook(() => useGalaxyLayout(model, WORKSPACE));
    unmount();
    expect(startedWorker().terminated).toBe(true);
  });

  it("lays the world out on the page when the worker fails", async () => {
    const { result } = renderHook(() => useGalaxyLayout(model, WORKSPACE));
    act(() => startedWorker().fail("out of memory"));
    await waitFor(() => expectFiniteLayoutOf(result.current));
    expect(startedWorker().terminated).toBe(true);
    expect(storedLayout()).toEqual({
      signature,
      positions: [...result.current!],
      at: NOW,
    });
  });

  it("lays the world out on the page when no worker can start", async () => {
    vi.stubGlobal(
      "Worker",
      class {
        constructor() {
          throw new Error("Workers are blocked");
        }
      },
    );
    const { result } = renderHook(() => useGalaxyLayout(model, WORKSPACE));
    await waitFor(() => expectFiniteLayoutOf(result.current));
  });

  it("reports the failure to the nearest error boundary when the page cannot lay the world out either", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(runLayoutRequest).mockImplementationOnce(() => {
      throw new Error("out of memory");
    });
    render(
      <Boundary>
        <LayoutStatus />
      </Boundary>,
    );
    act(() => startedWorker().fail("out of memory"));
    expect(
      await screen.findByText("The galaxy layout failed"),
    ).toBeInTheDocument();
  });
});
