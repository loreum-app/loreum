import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Project } from "@loreum/types";
import { api, ApiError, apiWithHistoryEntry } from "@/lib/api";
import { ProjectProvider } from "@/lib/project-context";
import { ALDERMARK_CORNERS, region, shape } from "@/lib/maps/region-fixtures";
import { mapFixture } from "@/lib/maps/test-fixtures";
import { layOutMap } from "@/components/maps/test-helpers";
import { joinedRooms, tellChanged } from "@/lib/testing/live-connection";
import MapPage from "./page";

vi.mock(
  "@/lib/live/live-connection",
  () => import("@/lib/testing/live-connection"),
);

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

function project(readOnlySince: string | null, liveUpdates = false): Project {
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
    ...(liveUpdates && { liveUpdates }),
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

async function renderMap(readOnlySince: string | null, liveUpdates = false) {
  render(
    <ProjectProvider
      value={{
        project: project(readOnlySince, liveUpdates),
        setProject: () => {},
      }}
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

  it("shows what another author saved on it, without a reload", async () => {
    await renderMap(null, true);
    await waitFor(() => expect(joinedRooms()).toHaveLength(1));
    const changed = mapFixture();
    changed.map.name = "The Drowned Galaxy";
    vi.mocked(api).mockImplementation(async (path: string) =>
      path === "/projects/reach/maps/the-galaxy" ? changed : [],
    );

    await act(async () => tellChanged());

    expect(
      await screen.findByRole("heading", { name: "The Drowned Galaxy" }),
    ).toBeInTheDocument();
  });

  it("says that another author deleted it", async () => {
    await renderMap(null, true);
    await waitFor(() => expect(joinedRooms()).toHaveLength(1));
    vi.mocked(api).mockImplementation(async (path: string) => {
      if (path.includes("/maps/")) throw new ApiError(404, null, "Not found");
      return [];
    });

    await act(async () => tellChanged());

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Someone deleted this while you had it open.",
    );
    expect(
      screen.getByRole("heading", { name: "The Galaxy" }),
    ).toBeInTheDocument();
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

  it("keeps a place changed meanwhile when the map's name is saved over another name", async () => {
    await renderMap(null);
    fireEvent.click(screen.getByRole("button", { name: "Edit map" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Name"), {
      target: { value: "My Galaxy" },
    });
    const theirs = mapFixture();
    theirs.map.name = "Their Galaxy";
    theirs.map.location = { id: "core", name: "The Core", slug: "the-core" };
    const sent: unknown[] = [];
    vi.mocked(api).mockImplementation(async (path, init) => {
      if (init?.method === "PATCH") {
        sent.push(JSON.parse(String(init.body)));
        if (sent.length === 1)
          throw new ApiError(
            409,
            { error: "changed_meanwhile" },
            "Someone else changed this.",
          );
        return { ...theirs.map, name: "My Galaxy" };
      }
      return path === "/projects/reach/maps/the-galaxy" ? theirs : [];
    });

    const save = within(dialog).getByRole("button", { name: "Save" });
    fireEvent.click(save);
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Someone else changed this since you opened it, so nothing was saved. Check your changes and save again.",
    );
    expect(within(dialog).getByLabelText("Name")).toHaveValue("My Galaxy");
    fireEvent.click(save);

    await waitFor(() =>
      expect(sent).toEqual([
        { name: "My Galaxy", expected: { name: "The Galaxy" } },
        { name: "My Galaxy", expected: { name: "Their Galaxy" } },
      ]),
    );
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
