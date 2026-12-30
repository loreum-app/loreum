import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { PlotStructure } from "@loreum/types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { StoryboardNoticesProvider } from "@/components/storyboard/storyboard-notices";
import { api, apiWithHistoryEntry, ApiError } from "@/lib/api";
import PlotStructuresPage from "./page";

vi.mock("next/navigation", () => ({
  useParams: () => ({ slug: "reach" }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/projects/reach/storyboard/structures",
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

const structure = (id: string, name: string): PlotStructure => ({
  id,
  projectId: "project-1",
  name,
  description: null,
  beats: [
    {
      name: "The Job",
      guidance: "Say what is worth stealing.",
      targetPosition: 0.123456,
    },
    { name: "The Crew", guidance: null, targetPosition: null },
  ],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
});

const STRUCTURES = "/projects/reach/storyboard/structures";
/** The structures stored on the server. */
let stored: PlotStructure[];

const patches = () =>
  vi
    .mocked(api)
    .mock.calls.filter(([, init]) => init?.method === "PATCH")
    .map(([url, init]) => [url, JSON.parse(String(init?.body))]);
const names = () =>
  screen
    .queryAllByRole("heading", { level: 2 })
    .map((heading) => heading.textContent);
const press = (name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });

beforeEach(async () => {
  stored = [structure("s-1", "Heist"), structure("s-2", "Voyage")];
  vi.mocked(api).mockReset();
  vi.mocked(api).mockImplementation(((url: string, init?: RequestInit) =>
    Promise.resolve(
      init?.method === "PATCH"
        ? { ...stored[0], ...JSON.parse(String(init.body)) }
        : url === STRUCTURES
          ? { builtIn: [], own: stored }
          : {},
    )) as typeof api);
  vi.mocked(apiWithHistoryEntry).mockReset();
  vi.mocked(apiWithHistoryEntry).mockResolvedValue({
    data: undefined,
    historyEntryId: "entry-1",
  });
  await act(async () => {
    render(
      <StoryboardNoticesProvider projectSlug="reach">
        <PlotStructuresPage />
      </StoryboardNoticesProvider>,
    );
  });
});

describe("Your plot structures", () => {
  it("saves a structure's name and beats, and lists it by its new name", async () => {
    await press("Edit Heist");
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: " Wake " },
    });
    fireEvent.change(
      screen.getByLabelText("Usual position of plot point 2, in percent"),
      { target: { value: "25" } },
    );
    await press("Save structure");

    expect(patches()).toEqual([
      [
        `${STRUCTURES}/s-1`,
        {
          name: "Wake",
          description: null,
          beats: [
            {
              name: "The Job",
              guidance: "Say what is worth stealing.",
              targetPosition: 0.123456,
            },
            { name: "The Crew", guidance: null, targetPosition: 0.25 },
          ],
        },
      ],
    ]);
    expect(names()).toEqual(["Voyage", "Wake"]);
  });

  it("keeps the edits and says why when the name is taken", async () => {
    await press("Edit Heist");
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Voyage" },
    });
    vi.mocked(api).mockRejectedValue(
      new ApiError(409, null, "A structure is already named Voyage."),
    );
    await press("Save structure");

    expect(screen.getByRole("alert")).toHaveTextContent(
      "A structure is already named Voyage.",
    );
    expect(screen.getByLabelText("Name")).toHaveValue("Voyage");
  });

  it("doesn't save a plot point without a name or with an impossible position", async () => {
    await press("Edit Heist");
    const position = screen.getByLabelText(
      "Usual position of plot point 1, in percent",
    );
    fireEvent.change(position, { target: { value: "120" } });
    await press("Save structure");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "A usual position is a percentage from 0 to 100.",
    );

    fireEvent.change(position, { target: { value: "12" } });
    await press("Add plot point");
    await press("Save structure");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Give every plot point a name.",
    );
    expect(patches()).toEqual([]);
  });

  it("asks before deleting, says plotlines keep their points, and can undo it", async () => {
    await press("Delete Heist");
    const dialog = screen.getByRole("dialog", { name: "Delete Heist?" });
    expect(dialog).toHaveTextContent(
      "Plotlines you already started from it keep their plot points.",
    );
    expect(vi.mocked(apiWithHistoryEntry)).not.toHaveBeenCalled();

    stored = [stored[1]!];
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Delete structure" }),
      );
    });
    expect(vi.mocked(apiWithHistoryEntry).mock.calls).toEqual([
      [`${STRUCTURES}/s-1`, { method: "DELETE" }],
    ]);
    expect(names()).toEqual(["Voyage"]);

    stored = [structure("s-1", "Heist"), ...stored];
    await press("Undo");
    expect(vi.mocked(api).mock.calls).toContainEqual([
      "/projects/reach/history/entry-1/undo",
      expect.objectContaining({ method: "POST" }),
    ]);
    expect(names()).toEqual(["Heist", "Voyage"]);
  });
});
