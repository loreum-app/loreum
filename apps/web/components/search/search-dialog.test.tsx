import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SearchResponse, SearchResult } from "@loreum/types";
import { api, ApiError } from "@/lib/api";
import { SearchDialog } from "./search-dialog";

const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/lib/project-context", () => ({
  useProject: () => ({ project: { id: "p1", slug: "reach", kind: "STORY" } }),
}));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const mara: SearchResult = {
  kind: "entity",
  id: "e1",
  slug: "mara",
  name: "Mara",
  detail: "CHARACTER",
  itemType: null,
  excerpt: "Keeps the ferry",
  marks: { name: [[0, 3]] },
};
const ferry: SearchResult = {
  kind: "scene",
  id: "s1",
  name: "The ferry",
  detail: "Tide › One",
  parentSlug: "tide",
  excerpt: null,
};

const answer = (...results: SearchResult[]): SearchResponse => ({
  query: "",
  results,
  total: results.length,
  counts: {},
});

/** Requests the dialog made, each answered when the test says so. */
let requests: {
  query: string;
  resolve: (response: SearchResponse) => Promise<void>;
  reject: (error: Error) => Promise<void>;
}[];

const onVisit = vi.fn();
const onOpenChange = vi.fn();

function open(
  recentPlaces: { href: string; name: string; kind: string }[] = [],
) {
  render(
    <SearchDialog
      projectSlug="reach"
      open
      onOpenChange={onOpenChange}
      recentPlaces={recentPlaces}
      onVisit={onVisit}
    />,
  );
  return screen.getByRole("combobox", { name: "Search this world" });
}

async function type(input: HTMLElement, value: string) {
  fireEvent.change(input, { target: { value } });
  await act(() => vi.advanceTimersByTimeAsync(200));
}

const options = () =>
  screen.queryAllByRole("option").map((option) => option.textContent);

beforeEach(() => {
  vi.useFakeTimers();
  Element.prototype.scrollIntoView = vi.fn();
  router.push.mockClear();
  onVisit.mockClear();
  onOpenChange.mockClear();
  requests = [];
  vi.mocked(api).mockImplementation(((path: string) => {
    const query = new URLSearchParams(path.split("?")[1]).get("q") ?? "";
    return new Promise<SearchResponse>((resolve, reject) => {
      requests.push({
        query,
        resolve: (response) => act(async () => resolve(response)),
        reject: (error) => act(async () => reject(error)),
      });
    });
  }) as typeof api);
  return () => vi.useRealTimers();
});

describe("the search dialog", () => {
  it("opens the result chosen with the arrow keys", async () => {
    const input = open();
    await type(input, "mar");
    await requests[0]!.resolve(answer(mara, ferry));

    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(router.push.mock.calls).toEqual([
      ["/projects/reach/storyboard/works/tide/scenes/s1"],
    ]);
    expect(onOpenChange.mock.calls).toEqual([[false]]);
    expect(onVisit.mock.calls).toEqual([
      [
        {
          href: "/projects/reach/storyboard/works/tide/scenes/s1",
          name: "The ferry",
          kind: "Scene",
        },
      ],
    ]);
  });

  it("marks the part of a name that matches", async () => {
    await type(open(), "mar");
    await requests[0]!.resolve(answer(mara));

    expect(
      [...document.querySelectorAll("mark")].map((mark) => mark.textContent),
    ).toEqual(["Mar"]);
  });

  it("keeps the answer to the latest text when an earlier one comes later", async () => {
    const input = open();
    await type(input, "mar");
    await type(input, "ferry");
    await requests[1]!.resolve(answer(ferry));
    await requests[0]!.resolve(answer(mara));

    expect(requests.map(({ query }) => query)).toEqual(["mar", "ferry"]);
    expect(options()[0]).toContain("The ferry");
    expect(options()).toHaveLength(2);
  });

  it("waits for the answer when Enter is pressed before it arrives", async () => {
    const input = open();
    await type(input, "mar");
    await requests[0]!.resolve(answer(mara));
    fireEvent.change(input, { target: { value: "ferry" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(router.push).not.toHaveBeenCalled();

    await act(() => vi.advanceTimersByTimeAsync(200));
    await requests[1]!.resolve(answer(ferry));

    expect(router.push.mock.calls).toEqual([
      ["/projects/reach/storyboard/works/tide/scenes/s1"],
    ]);
  });

  it("chooses the first result when a shorter list replaces the one being chosen from", async () => {
    const input = open();
    await type(input, "mar");
    await requests[0]!.resolve(answer(mara, ferry));
    await type(input, "mara");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" });

    await requests[1]!.resolve(answer(mara));
    expect(screen.getByRole("option", { selected: true })).toHaveTextContent(
      "Mara",
    );
    fireEvent.keyDown(input, { key: "Enter" });

    expect(router.push.mock.calls).toEqual([
      ["/projects/reach/entities/characters/mara"],
    ]);
  });

  it("leaves Enter to an input method that is composing a word", async () => {
    const input = open();
    await type(input, "mar");
    await requests[0]!.resolve(answer(mara));

    fireEvent.keyDown(input, { key: "Enter", isComposing: true });

    expect(router.push).not.toHaveBeenCalled();
  });

  it("says when a search is slow, and searches again after a failure", async () => {
    const input = open();
    await type(input, "mar");
    expect(screen.getByRole("status")).toHaveTextContent("Searching...");
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(screen.getByRole("status")).toHaveTextContent(
      "This search is taking longer than usual...",
    );

    await requests[0]!.reject(new TypeError("Failed to fetch"));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The search didn't work. Check your connection, then try again.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await act(() => vi.advanceTimersByTimeAsync(200));
    await requests[1]!.resolve(answer(mara));

    expect(screen.queryByRole("alert")).toBeNull();
    expect(options()[0]).toContain("Mara");
  });

  it("asks someone who searched too often to wait", async () => {
    await type(open(), "mar");
    await requests[0]!.reject(new ApiError(429, "", "ThrottlerException"));

    expect(screen.getByRole("alert")).toHaveTextContent(
      "You searched many times in a short while. Wait a moment, then try again.",
    );
  });

  it("offers recent places before anything is typed", () => {
    const input = open([
      { href: "/projects/reach/lore/tides", name: "Tides", kind: "Lore" },
    ]);
    expect(options()).toEqual(["TidesLore"]);

    fireEvent.keyDown(input, { key: "Enter" });

    expect(router.push.mock.calls).toEqual([["/projects/reach/lore/tides"]]);
    expect(requests).toEqual([]);
  });

  it("leads to the search page with the same words", async () => {
    const input = open();
    await type(input, "the ferry");
    await requests[0]!.resolve(answer(ferry));

    fireEvent.keyDown(input, { key: "ArrowUp" });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(router.push.mock.calls).toEqual([
      ["/projects/reach/search?q=the+ferry"],
    ]);
  });
});
