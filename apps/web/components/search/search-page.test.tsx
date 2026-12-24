import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SearchResponse, SearchResult } from "@loreum/types";
import { api } from "@/lib/api";
import { SearchPage } from "./search-page";

const nav = vi.hoisted(() => ({
  address: "",
  router: { push: vi.fn(), replace: vi.fn() },
}));
vi.mock("next/navigation", () => ({
  useRouter: () => nav.router,
  useSearchParams: () => new URLSearchParams(nav.address),
}));
vi.mock("@/lib/project-context", () => ({
  useProject: () => ({ project: { id: "p1", slug: "reach", kind: "STORY" } }),
}));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const lore = (n: number): SearchResult => ({
  kind: "lore",
  id: `l${n}`,
  slug: `tide-${n}`,
  name: `Tide ${n}`,
  detail: null,
  excerpt: null,
});

let all: SearchResult[];
const asked = () =>
  vi
    .mocked(api)
    .mock.calls.map(([path]) => path.replace("/projects/reach/search?", ""));

const settle = () => act(() => vi.advanceTimersByTimeAsync(500));

beforeEach(() => {
  vi.useFakeTimers();
  nav.address = "";
  nav.router.push.mockClear();
  nav.router.replace.mockClear();
  all = [lore(1), lore(2)];
  vi.mocked(api).mockReset();
  vi.mocked(api).mockImplementation((async (path: string) => {
    const params = new URLSearchParams(path.split("?")[1]);
    const from = Number(params.get("offset") ?? 0);
    const response: SearchResponse = {
      query: params.get("q") ?? "",
      results: all.slice(from, from + Number(params.get("limit"))),
      total: all.length,
      counts: { lore: all.length, character: 3 },
    };
    return response;
  }) as typeof api);
  return () => vi.useRealTimers();
});

describe("the search page", () => {
  it("searches for the words and the kind in its address", async () => {
    nav.address = "q=tide&kind=character";
    render(<SearchPage />);
    await settle();

    expect(screen.getByRole("searchbox")).toHaveValue("tide");
    expect(asked()).toEqual([
      "q=tide&types=entity&entityType=CHARACTER&limit=30",
    ]);
    expect(
      screen.getByRole("button", { name: /Characters/, pressed: true }),
    ).toBeInTheDocument();
  });

  it("puts typed words in the address, and a filter as a step to go back from", async () => {
    render(<SearchPage />);
    fireEvent.change(screen.getByRole("searchbox"), {
      target: { value: "tide" },
    });
    await settle();
    fireEvent.click(screen.getByRole("button", { name: /Lore/ }));

    expect(nav.router.replace.mock.calls).toEqual([
      ["/projects/reach/search?q=tide", { scroll: false }],
    ]);
    expect(nav.router.push.mock.calls).toEqual([
      ["/projects/reach/search?q=tide&kind=lore", { scroll: false }],
    ]);
  });

  /** Types in the box, and lets the typing pause end. */
  const typeAndPause = async (value: string) => {
    fireEvent.change(screen.getByRole("searchbox"), { target: { value } });
    await settle();
  };

  it("keeps the letters typed while the address takes earlier ones", async () => {
    const { rerender } = render(<SearchPage />);
    await typeAndPause("tide");
    fireEvent.change(screen.getByRole("searchbox"), {
      target: { value: "tide so" },
    });

    nav.address = "q=tide";
    rerender(<SearchPage />);

    expect(screen.getByRole("searchbox")).toHaveValue("tide so");
    await settle();
    expect(nav.router.replace.mock.calls.map(([href]) => href)).toEqual([
      "/projects/reach/search?q=tide",
      "/projects/reach/search?q=tide+so",
    ]);
  });

  it("shows the earlier words when the Back button returns to them", async () => {
    nav.address = "q=tide";
    const { rerender } = render(<SearchPage />);
    await typeAndPause("song");
    nav.address = "q=song";
    rerender(<SearchPage />);
    fireEvent.change(screen.getByRole("searchbox"), {
      target: { value: "songs of" },
    });

    nav.address = "q=tide";
    rerender(<SearchPage />);

    expect(screen.getByRole("searchbox")).toHaveValue("tide");
    await settle();
    expect(nav.router.replace).toHaveBeenCalledTimes(1);
  });

  it("links each result and loads the rest on request", async () => {
    all = Array.from({ length: 32 }, (_, i) => lore(i + 1));
    nav.address = "q=tide";
    render(<SearchPage />);
    await settle();
    expect(screen.getByRole("status")).toHaveTextContent("32 results");
    expect(screen.getAllByRole("link")).toHaveLength(30);

    fireEvent.click(screen.getByRole("button", { name: "Show more results" }));
    await settle();

    expect(
      screen.getAllByRole("link").map((link) => link.getAttribute("href")),
    ).toEqual(all.map(({ slug }) => `/projects/reach/lore/${slug}`));
    expect(
      screen.queryByRole("button", { name: "Show more results" }),
    ).toBeNull();
  });
});
