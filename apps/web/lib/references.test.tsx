import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { API_URL, api } from "./api";
import {
  appHrefForSource,
  appHrefForTarget,
  REFERENCE_CACHE_LIFETIME_MS,
  resetReferenceCaches,
  useReferenceResolutions,
} from "./references";

const RESOLVE = `${API_URL}/projects/star-wars/references/resolve`;

/** A resolution of "Han Solo" to an entity with the given name. */
const han = (name: string) => ({
  "Han Solo": {
    status: "resolved",
    target: {
      model: "Entity",
      id: "e1",
      name,
      slug: "han-solo",
      kind: "character",
    },
  },
});

it("links to an event so that the timeline opens it", () => {
  const opened = "/projects/saltmere/timeline?event=ev1";

  expect(
    appHrefForTarget("saltmere", {
      model: "TimelineEvent",
      id: "ev1",
      name: "The storm",
      slug: null,
      kind: "EVENT",
      itemTypeId: null,
      itemTypeSlug: null,
      itemTypeName: null,
      summary: null,
      imageUrl: null,
      imageCrop: null,
    }),
  ).toBe(opened);
  expect(
    appHrefForSource("saltmere", {
      model: "TimelineEvent",
      id: "ev1",
      title: "The storm",
      slug: null,
      entityType: null,
      itemTypeSlug: null,
      parent: null,
    }),
  ).toBe(opened);
});

let answers: Record<string, unknown>[];
let fetchMock: ReturnType<typeof vi.fn>;

/** Fetch that answers resolve calls from `answers` in turn and writes with {}. */
async function answer(url: string, init?: RequestInit): Promise<Response> {
  if (String(url).startsWith(RESOLVE)) {
    return Response.json(answers.shift() ?? {});
  }
  if (init?.method === "PATCH" && String(url).includes("/fails")) {
    return new Response("nope", { status: 400 });
  }
  return Response.json({});
}

function stubFetch() {
  fetchMock = vi.fn(answer);
  vi.stubGlobal("fetch", fetchMock);
}

const resolveCalls = () =>
  fetchMock.mock.calls.filter(([url]) => String(url).startsWith(RESOLVE))
    .length;

function renderHan() {
  return renderHook(() => useReferenceResolutions("star-wars", ["Han Solo"]));
}

const nameOf = (result: { current: unknown }) =>
  (
    result.current as Record<string, { target?: { name: string } }> | undefined
  )?.["Han Solo"]?.target?.name;

beforeEach(() => {
  resetReferenceCaches();
  answers = [han("Han Solo"), han("Han Solo the Elder")];
  stubFetch();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("useReferenceResolutions", () => {
  it("resolves again after a successful write to the same world", async () => {
    const { result } = renderHan();
    await waitFor(() => expect(nameOf(result)).toBe("Han Solo"));

    await act(() =>
      api("/projects/star-wars/entities/han-solo", {
        method: "PATCH",
        body: "{}",
      }),
    );

    await waitFor(() => expect(nameOf(result)).toBe("Han Solo the Elder"));
    expect(resolveCalls()).toBe(2);
  });

  it("keeps its resolutions after a read, a failed write, or a write to another world", async () => {
    const { result } = renderHan();
    await waitFor(() => expect(nameOf(result)).toBe("Han Solo"));

    await act(async () => {
      await api("/projects/star-wars/entities");
      await api("/projects/star-wars/fails", { method: "PATCH" }).catch(
        () => undefined,
      );
      await api("/projects/dune/entities/paul", { method: "PATCH" });
    });

    expect(resolveCalls()).toBe(1);
    expect(nameOf(result)).toBe("Han Solo");
  });

  it("resolves again when the tab becomes visible", async () => {
    const { result } = renderHan();
    await waitFor(() => expect(nameOf(result)).toBe("Han Solo"));

    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });

    await waitFor(() => expect(nameOf(result)).toBe("Han Solo the Elder"));
  });

  it("resolves again when the window regains focus", async () => {
    const { result } = renderHan();
    await waitFor(() => expect(nameOf(result)).toBe("Han Solo"));

    act(() => {
      window.dispatchEvent(new Event("focus"));
    });

    await waitFor(() => expect(nameOf(result)).toBe("Han Solo the Elder"));
  });

  it("fetches once when the tab becomes visible and the window then regains focus", async () => {
    const { result } = renderHan();
    await waitFor(() => expect(nameOf(result)).toBe("Han Solo"));

    // Browsers fire the two events of one return in separate tasks.
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await waitFor(() => expect(resolveCalls()).toBe(2));
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });

    await waitFor(() => expect(nameOf(result)).toBe("Han Solo the Elder"));
    await new Promise((r) => setTimeout(r, 50));
    expect(resolveCalls()).toBe(2);
  });

  it("ignores a late answer to an older request once a newer one has arrived", async () => {
    // The first request answers last.
    let answerFirst!: () => void;
    const firstHeld = new Promise<void>((r) => (answerFirst = r));
    let calls = 0;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (String(url).startsWith(RESOLVE) && calls++ === 0) {
        await firstHeld;
        return Response.json(han("Han Solo"));
      }
      return answer(url, init);
    });
    answers = [han("Han Solo the Elder")];
    const { result } = renderHan();
    await waitFor(() => expect(calls).toBe(1));

    await act(() =>
      api("/projects/star-wars/entities/han-solo", {
        method: "PATCH",
        body: "{}",
      }),
    );
    await waitFor(() => expect(nameOf(result)).toBe("Han Solo the Elder"));
    answerFirst();
    await new Promise((r) => setTimeout(r, 50));

    expect(nameOf(result)).toBe("Han Solo the Elder");
  });

  it("resolves again once its resolutions outlive their lifetime, keeping the old ones meanwhile", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { result } = renderHan();
    await waitFor(() => expect(nameOf(result)).toBe("Han Solo"));

    act(() => {
      vi.advanceTimersByTime(REFERENCE_CACHE_LIFETIME_MS - 1_000);
    });
    expect(resolveCalls()).toBe(1);
    expect(nameOf(result)).toBe("Han Solo");

    act(() => {
      vi.advanceTimersByTime(2_000);
    });

    await waitFor(() => expect(nameOf(result)).toBe("Han Solo the Elder"));
    expect(resolveCalls()).toBe(2);
  });
});
