import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Project } from "@loreum/types";
import { api, apiWithHistoryEntry } from "@/lib/api";
import { ProjectProvider } from "@/lib/project-context";
import { ALDERMARK_CORNERS, region, shape } from "@/lib/maps/region-fixtures";
import { mapFixture } from "@/lib/maps/test-fixtures";
import { layOutMap } from "@/components/maps/test-helpers";
import MapPage from "./page";

vi.mock("next/navigation", () => ({
  useParams: () => ({ slug: "reach", mapSlug: "the-galaxy" }),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => "/projects/reach/maps/the-galaxy",
}));

vi.mock("@/lib/api", async (importOriginal) => {
  const request = vi.fn();
  return {
    ...(await importOriginal<typeof import("@/lib/api")>()),
    api: request,
    send: request,
    apiWithHistoryEntry: vi.fn(),
  };
});

function project(readOnlySince: string | null): Project {
  return {
    id: "project-1",
    name: "Reach",
    slug: "reach",
    description: null,
    visibility: "PRIVATE",
    ownerId: "user-1",
    usePronouns: false,
    kind: "STORY",
    playersSeePartySheets: true,
    playersSeeNpcSheets: false,
    playersSeeStoryboard: false,
    theme: "loreum",
    creditKind: "NONE",
    creditName: null,
    creditUrl: null,
    grandfathered: false,
    readOnlySince,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

async function renderMap(readOnlySince: string | null) {
  render(
    <ProjectProvider
      value={{ project: project(readOnlySince), setProject: () => {} }}
    >
      <MapPage />
    </ProjectProvider>,
  );
  await screen.findByRole("heading", { name: "The Galaxy" });
}

beforeEach(() => {
  vi.mocked(api).mockImplementation(async (path: string) =>
    path === "/projects/reach/maps/the-galaxy" ? mapFixture() : [],
  );
});

describe("a map in the workspace", () => {
  it("offers its editing controls in a world that accepts changes", async () => {
    await renderMap(null);

    for (const name of ["Edit pins", "Edit map", "Delete map", "Undo"]) {
      expect(screen.getByRole("button", { name })).toBeTruthy();
    }
    expect(
      screen.getByRole("button", { name: "Record a journey" }),
    ).toBeTruthy();
  });

  it("shows the map with nothing to edit in a read-only world", async () => {
    await renderMap("2026-12-01T00:00:00.000Z");

    for (const name of [
      "Edit pins",
      "Edit map",
      "Delete map",
      "Undo",
      "Record a journey",
      "Draw route",
      "Set scale",
    ]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
  });

  it("saves changed regions as one change that Undo takes back", async () => {
    layOutMap();
    const view = mapFixture();
    view.regions = [
      region("aldermark", "Aldermark", [shape("a1", ALDERMARK_CORNERS)]),
    ];
    vi.mocked(api).mockImplementation(async (path: string) =>
      path === "/projects/reach/maps/the-galaxy" ? view : [],
    );
    vi.mocked(apiWithHistoryEntry).mockResolvedValue({
      data: [],
      historyEntryId: "entry-1",
    });
    await renderMap(null);

    fireEvent.keyDown(
      screen.getByRole("button", { name: "Region Aldermark" }),
      { key: "Enter" },
    );
    fireEvent.click(screen.getByRole("button", { name: "Teal" }));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled(),
    );
    expect(apiWithHistoryEntry).toHaveBeenCalledWith(
      "/projects/reach/maps/the-galaxy/regions",
      {
        method: "PATCH",
        body: JSON.stringify({ regions: [{ id: "aldermark", color: "teal" }] }),
      },
    );
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Region" })).toBeNull(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(api).toHaveBeenCalledWith("/projects/reach/history/entry-1/undo", {
      method: "POST",
    });
  });
});
