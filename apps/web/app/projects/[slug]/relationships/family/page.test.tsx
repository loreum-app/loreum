import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FamilyTreePayload } from "@loreum/types";
import { api, ApiError } from "@/lib/api";
import { familyOf } from "@/lib/family-tree/test-family";
import FamilyTreePage from "./page";

const readOnly = vi.hoisted(() => ({ value: false }));

vi.mock("@/lib/api", async (importOriginal) => {
  const mocked = vi.fn();
  return {
    ...(await importOriginal<typeof import("@/lib/api")>()),
    api: mocked,
    apiWithHistoryEntry: async (...args: unknown[]) => ({
      data: await mocked(...args),
      historyEntryId: "entry-1",
    }),
  };
});
vi.mock("next/navigation", () => ({
  useParams: () => ({ slug: "reach" }),
  usePathname: () => "/projects/reach/relationships/family",
}));
vi.mock("@/lib/project-context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/project-context")>()),
  useWorldReadOnly: () => readOnly.value,
  useProject: () => ({ project: { id: "project-1", slug: "reach" } }),
}));

const CLEO = {
  id: "cleo",
  slug: "cleo",
  name: "Cleo",
  type: "CHARACTER",
  imageUrl: null,
  imageCrop: null,
  character: { gender: "Female" },
};
const ADA = { ...CLEO, id: "ada", slug: "ada", name: "Ada" };

let family: FamilyTreePayload;
let requests: { path: string; method: string; body: unknown }[];

beforeEach(() => {
  readOnly.value = false;
  requests = [];
  family = familyOf([]);
  localStorage.clear();
  window.history.replaceState(
    null,
    "",
    "/projects/reach/relationships/family?view=list",
  );
  window.matchMedia = () =>
    ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }) as unknown as MediaQueryList;
  vi.mocked(api).mockImplementation((async (
    path: string,
    init?: RequestInit,
  ) => {
    if (init?.method) {
      requests.push({
        path,
        method: init.method,
        body: init.body ? JSON.parse(String(init.body)) : undefined,
      });
      if (path.endsWith("/undo")) {
        family = familyOf([]);
        return undefined;
      }
      family = familyOf(["Ada parent Cleo"]);
      return { id: "rel-1", sourceEntity: ADA, targetEntity: CLEO };
    }
    if (path.endsWith("/family-tree")) return family;
    if (path.endsWith("/entities")) return [ADA, CLEO];
    if (path.endsWith("/entities/cleo")) return CLEO;
    if (path.endsWith("/timeline-config")) return { timelineMode: "standard" };
    if (path.endsWith("/timeline")) return [];
    throw new ApiError(404, {}, `Not found: ${path}`);
  }) as typeof api);
});

async function open(query = "") {
  window.history.replaceState(null, "", `?view=list${query}`);
  await act(async () => {
    render(<FamilyTreePage />);
  });
}

describe("the workspace's family tree", () => {
  it("starts a family for a character without one, and undoes it", async () => {
    await open("&person=cleo");
    expect(
      await screen.findByRole("heading", { name: "Family of Cleo", level: 1 }),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "Open the family of Cleo" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Add a parent of Cleo" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Add a parent of Cleo",
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Parent" }));
    });
    await act(async () => {
      fireEvent.click(await screen.findByRole("button", { name: "Ada" }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Create" }));
    });

    expect(requests).toEqual([
      {
        path: "/projects/reach/relationships",
        method: "POST",
        body: {
          sourceEntitySlug: "ada",
          targetEntitySlug: "cleo",
          label: "Mother of",
          targetLabel: "Daughter of",
          kind: "general",
          family: null,
          description: null,
          start: null,
          end: null,
          secret: false,
        },
      },
    ]);
    expect(
      screen.getByText("Added Ada to the family of Cleo."),
    ).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    });

    expect(requests.at(-1)).toEqual({
      path: "/projects/reach/history/entry-1/undo",
      method: "POST",
      body: undefined,
    });
    expect(
      screen.queryByText("Added Ada to the family of Cleo."),
    ).not.toBeInTheDocument();
  });

  it("offers nothing to change in a world the reader can't edit", async () => {
    readOnly.value = true;
    family = familyOf(["Ada parent Cleo"]);
    await open();
    fireEvent.click(
      await screen.findByRole("button", { name: "Open the family of Cleo" }),
    );

    const panel = screen.getByRole("complementary", { name: "Family of Cleo" });
    expect(
      within(panel)
        .getAllByRole("button")
        .map(
          (button) => button.getAttribute("aria-label") ?? button.textContent,
        ),
    ).toEqual(["Close", "Center the tree here", "Ada"]);
    expect(
      screen.queryByRole("button", { name: "Your own labels" }),
    ).not.toBeInTheDocument();
  });

  it("offers to try again when the tree can't load", async () => {
    vi.mocked(api).mockRejectedValueOnce(new ApiError(500, {}, "Try later."));
    await open();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The family tree couldn't load. Try later.",
    );
  });
});
