import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PublicWorldListItem, PublicWorldPage } from "@loreum/types";
import { api } from "@/lib/api";
import { WorldDirectory } from "./world-directory";

const replace = vi.fn();
let search = "";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, push: vi.fn() }),
  usePathname: () => "/worlds",
  useSearchParams: () => new URLSearchParams(search),
}));

// The empty directory shows a create-a-world button, which reads who is
// signed in; here nobody is.
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ user: null, loading: false }),
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const DAY_MS = 24 * 60 * 60 * 1000;

function world(
  name: string,
  overrides: Partial<PublicWorldListItem> = {},
): PublicWorldListItem {
  const slug = name.toLowerCase().replace(/\s+/g, "-");
  return {
    id: slug,
    name,
    slug,
    description: null,
    credit: null,
    recordCount: 0,
    updatedAt: new Date(Date.now() - 2 * DAY_MS).toISOString(),
    ...overrides,
  };
}

function respond(pages: Record<string, PublicWorldPage>) {
  vi.mocked(api).mockImplementation(async (path: string) => {
    const page = pages[path];
    if (!page) throw new Error(`unexpected request ${path}`);
    return page;
  });
}

describe("WorldDirectory", () => {
  beforeEach(() => {
    vi.mocked(api).mockReset();
    replace.mockReset();
    search = "";
    window.history.replaceState(null, "", "/worlds");
  });

  it("requests the sort in the URL and shows each world's description as plain text, record count, and last update", async () => {
    search = "sort=active";
    respond({
      "/worlds?sort=active&offset=0": {
        worlds: [
          world("The Electric One", {
            description: "# Xtreme\n\nThe **Erynden** hero.",
            recordCount: 42,
          }),
        ],
        nextOffset: null,
      },
    });

    render(<WorldDirectory />);

    const card = (
      await screen.findByRole("link", { name: "The Electric One" })
    ).closest("li")!;
    expect(card).toHaveTextContent("Xtreme The Erynden hero.");
    expect(card).toHaveTextContent("42 records · updated 2 days ago");
    expect(
      screen.queryByRole("button", { name: "Load more worlds" }),
    ).not.toBeInTheDocument();
  });

  it("adds the next page of worlds when asked, until the last page", async () => {
    respond({
      "/worlds?sort=updated&offset=0": {
        worlds: [world("Anvil"), world("Brook")],
        nextOffset: 2,
      },
      "/worlds?sort=updated&offset=2": {
        worlds: [world("Cairn", { recordCount: 1 })],
        nextOffset: null,
      },
    });

    render(<WorldDirectory />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Load more worlds" }),
    );

    const cairn = await screen.findByRole("link", { name: "Cairn" });
    expect(cairn.closest("li")).toHaveTextContent("1 record · updated");
    expect(screen.getAllByRole("link").map((link) => link.textContent)).toEqual(
      ["Anvil", "Brook", "Cairn"],
    );
    expect(
      screen.queryByRole("button", { name: "Load more worlds" }),
    ).not.toBeInTheDocument();
  });

  it("saves a typed search in the URL, keeping the chosen sort", async () => {
    search = "sort=name";
    window.history.replaceState(null, "", "/worlds?sort=name");
    respond({
      "/worlds?sort=name&offset=0": { worlds: [], nextOffset: null },
    });

    render(<WorldDirectory />);
    fireEvent.change(screen.getByRole("searchbox", { name: "Search worlds" }), {
      target: { value: "  harbor " },
    });

    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith("/worlds?sort=name&q=harbor", {
        scroll: false,
      }),
    );
    expect(replace).toHaveBeenCalledTimes(1);
  });
});
