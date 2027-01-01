import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { PlotStructure } from "@loreum/types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { StoryboardNoticesProvider } from "@/components/storyboard/storyboard-notices";
import { api, apiWithHistoryEntry, ApiError } from "@/lib/api";
import NewPlotlinePage from "./page";

const router = { push: vi.fn(), replace: vi.fn() };
let query = "";

vi.mock("next/navigation", () => ({
  useParams: () => ({ slug: "reach" }),
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(query),
  usePathname: () => "/projects/reach/storyboard/new-plotline",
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

const heist: PlotStructure = {
  id: "structure-1",
  projectId: "project-1",
  name: "Heist",
  description: "A crew takes something back.",
  beats: [
    {
      name: "The Job",
      guidance: "Say what is worth stealing.",
      targetPosition: 0.1,
    },
    { name: "The Crew", guidance: null, targetPosition: null },
  ],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

/** Serves the world's own structures. */
const serveOwn = (own: PlotStructure[]) =>
  vi
    .mocked(api)
    .mockImplementation(((url: string) =>
      Promise.resolve(
        url.endsWith("/structures") ? { builtIn: [], own } : {},
      )) as typeof api);

async function renderPage() {
  await act(async () => {
    render(
      <StoryboardNoticesProvider projectSlug="reach">
        <NewPlotlinePage />
      </StoryboardNoticesProvider>,
    );
  });
}

async function createNamed(name: string) {
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: name } });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Create plotline" }));
  });
}

/** The bodies of the plotlines the page asked for. */
const created = () =>
  vi
    .mocked(apiWithHistoryEntry)
    .mock.calls.map(([url, init]) => [
      url,
      init?.method,
      JSON.parse(String(init?.body)),
    ]);

const PLOTLINES = "/projects/reach/storyboard/plotlines";
const preview = () =>
  screen.getByRole("region", { name: "What it starts with" });

beforeEach(() => {
  query = "";
  router.push.mockReset();
  serveOwn([heist]);
  vi.mocked(apiWithHistoryEntry).mockReset();
  vi.mocked(apiWithHistoryEntry).mockResolvedValue({
    data: { name: "The Missing Bell", slug: "the-missing-bell" },
    historyEntryId: "entry-1",
  });
});

describe("New plotline", () => {
  it("starts blank unless a structure is chosen, and offers no undo then", async () => {
    await renderPage();
    expect(screen.getByRole("radio", { name: /Blank/ })).toBeChecked();
    expect(preview()).toHaveTextContent("The plotline starts empty.");

    await createNamed("  The Missing Bell ");

    expect(created()).toEqual([
      [PLOTLINES, "POST", { name: "The Missing Bell" }],
    ]);
    expect(router.push.mock.calls).toEqual([[`${PLOTLINES}/the-missing-bell`]]);
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("shows a built-in structure's plot points before creating anything", async () => {
    await renderPage();

    fireEvent.click(screen.getByRole("radio", { name: /Save the Cat/ }));

    expect(preview()).toHaveTextContent("Midpoint");
    expect(preview()).toHaveTextContent("around 50%");
    expect(created()).toEqual([]);
    await createNamed("The Missing Bell");
    expect(created()).toEqual([
      [
        PLOTLINES,
        "POST",
        { name: "The Missing Bell", builtInStructure: "SAVE_THE_CAT" },
      ],
    ]);
  });

  it("starts from the world's own structure named in the address", async () => {
    query = "structure=structure-1";
    await renderPage();

    expect(screen.getByRole("radio", { name: /Heist/ })).toBeChecked();
    expect(preview()).toHaveTextContent("A crew takes something back.");
    expect(
      within(preview())
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["1The Jobaround 10%Say what is worth stealing.", "2The Crew"]);
    await createNamed("The Missing Bell");
    expect(created()).toEqual([
      [
        PLOTLINES,
        "POST",
        { name: "The Missing Bell", structureId: "structure-1" },
      ],
    ]);
  });

  it("undoes a plotline created from a structure and returns to New plotline", async () => {
    query = "structure=structure-1";
    await renderPage();
    await createNamed("The Missing Bell");
    expect(screen.getByRole("status")).toHaveTextContent(
      "Created The Missing Bell with 2 plot points.",
    );
    router.push.mockReset();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    });

    expect(vi.mocked(api).mock.calls).toContainEqual([
      "/projects/reach/history/entry-1/undo",
      expect.objectContaining({ method: "POST" }),
    ]);
    expect(router.push.mock.calls).toEqual([
      ["/projects/reach/storyboard/new-plotline"],
    ]);
    expect(screen.getByRole("status")).toHaveTextContent("Undone.");
  });

  it("stays on the page and says why when the undo is refused", async () => {
    query = "structure=structure-1";
    await renderPage();
    await createNamed("The Missing Bell");
    router.push.mockReset();
    vi.mocked(api).mockRejectedValue(
      new ApiError(409, {}, "The plotline changed since."),
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    });

    expect(screen.getByRole("alert")).toHaveTextContent(
      "The plotline changed since.",
    );
    expect(router.push).not.toHaveBeenCalled();
  });

  it("keeps the name and the choice when creating fails", async () => {
    await renderPage();
    fireEvent.click(screen.getByRole("radio", { name: /Heist/ }));
    vi.mocked(apiWithHistoryEntry).mockRejectedValue(
      new ApiError(404, null, "Structure not found"),
    );

    await createNamed("The Missing Bell");

    expect(screen.getByRole("alert")).toHaveTextContent("Structure not found");
    expect(screen.getByLabelText("Name")).toHaveValue("The Missing Bell");
    expect(screen.getByRole("radio", { name: /Heist/ })).toBeChecked();
    expect(router.push).not.toHaveBeenCalled();
  });

  it("offers the built-in structures and a retry when the world's own don't load", async () => {
    vi.mocked(api).mockRejectedValue(new ApiError(500, null, "Server error"));
    await renderPage();

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Couldn't load your own structures. Server error",
    );
    expect(screen.getByRole("radio", { name: /Save the Cat/ })).toBeEnabled();

    serveOwn([heist]);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    });
    expect(screen.getByRole("radio", { name: /Heist/ })).toBeInTheDocument();
  });
});
